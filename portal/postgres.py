"""Postgres finance store, advisory-lock checkpoint, and publication backend."""

from copy import deepcopy
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
import hashlib
import json
import math
import os
from pathlib import Path
import queue
import ssl
import tempfile
import threading
import time
from typing import Any, Callable
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from portal.database import Database, encoded

try:
    from psycopg import Error as PostgresError
except ImportError:
    class PostgresError(Exception):
        pass


SCHEMA_LOCK = 72_010
FINANCE_WRITE_LOCK = 72_013

LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", ""})

FINANCE_SCHEMA_STATEMENTS: tuple[str, ...] = (
    """CREATE TABLE IF NOT EXISTS finance_metadata (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)""",
    """CREATE TABLE IF NOT EXISTS finance_connections (
  id TEXT PRIMARY KEY,
  institution TEXT NOT NULL,
  products JSONB NOT NULL,
  connected_at TIMESTAMPTZ,
  last_success TIMESTAMPTZ,
  last_attempt TIMESTAMPTZ,
  error TEXT,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)""",
    """CREATE TABLE IF NOT EXISTS finance_accounts (
  connection_id TEXT NOT NULL REFERENCES finance_connections(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  official_name TEXT,
  type TEXT,
  subtype TEXT,
  mask TEXT,
  current_balance NUMERIC(14, 2),
  available_balance NUMERIC(14, 2),
  iso_currency_code TEXT,
  payload JSONB NOT NULL,
  PRIMARY KEY (connection_id, id)
)""",
    """CREATE TABLE IF NOT EXISTS finance_transactions (
  connection_id TEXT NOT NULL REFERENCES finance_connections(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  date DATE NOT NULL,
  amount NUMERIC(14, 2),
  name TEXT NOT NULL DEFAULT '',
  merchant_name TEXT,
  pending BOOLEAN NOT NULL DEFAULT false,
  payload JSONB NOT NULL,
  PRIMARY KEY (connection_id, id)
)""",
    "CREATE INDEX IF NOT EXISTS finance_transactions_date_idx ON finance_transactions (date DESC, connection_id)",
    """CREATE TABLE IF NOT EXISTS finance_publications (
  name TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)""",
)


class CheckpointBusyError(Exception):
    """Raised when another writer holds the Postgres finance advisory lock."""


def is_postgres_enabled(env: dict[str, str] | os._Environ[str] | None = None) -> bool:
    source = os.environ if env is None else env
    return bool((source.get("DATABASE_URL") or "").strip())


def _default_ca_file() -> str:
    candidates: list[str | None] = [
        os.environ.get("SSL_CERT_FILE"),
        ssl.get_default_verify_paths().cafile,
        "/etc/ssl/certs/ca-certificates.crt",
        "/etc/pki/tls/certs/ca-bundle.crt",
    ]
    try:
        import certifi
        candidates.append(certifi.where())
    except ImportError:
        pass
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return "system"


def connection_config(database_url: str) -> dict[str, Any]:
    """Validate DATABASE_URL and enforce verified TLS for remote hosts without leaking credentials."""
    raw = database_url.strip() if isinstance(database_url, str) else ""
    if not raw:
        raise ValueError("DATABASE_URL is not set")
    try:
        parsed = urlsplit(raw)
    except ValueError as error:
        raise ValueError("DATABASE_URL is not a valid URL") from error
    if parsed.scheme not in ("postgres", "postgresql"):
        raise ValueError("DATABASE_URL must start with postgres:// or postgresql://")
    host = (parsed.hostname or "").lower()
    if not host and not parsed.path.lstrip("/"):
        raise ValueError("DATABASE_URL is missing a host or database name")

    params = parse_qsl(parsed.query, keep_blank_values=True)
    mode: str | None = None
    has_rootcert = False
    has_app_name = False
    filtered: list[tuple[str, str]] = []
    for key, value in params:
        lowered = key.lower()
        if lowered == "sslmode":
            mode = value.lower()
            continue
        if lowered == "sslrootcert":
            has_rootcert = True
        if lowered == "application_name":
            has_app_name = True
        filtered.append((key, value))

    plaintext = mode == "disable" or (mode is None and host in LOCAL_HOSTS)
    cleaned_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(filtered), ""))

    config: dict[str, Any] = {
        "conninfo": cleaned_url,
        "sslmode": "disable" if plaintext else "verify-full",
        "connect_timeout": 10,
    }
    if not plaintext and not has_rootcert:
        config["sslrootcert"] = _default_ca_file()
    if not has_app_name:
        config["application_name"] = "atlas-worker"
    return config


def connect_postgres(database_url: str):
    import psycopg
    return psycopg.connect(**connection_config(database_url))


class _PooledConnection:
    """Proxy around a psycopg3 connection that returns healthy idle connections to PostgresPool on close()."""

    def __init__(self, pool: "PostgresPool", conn: Any):
        self._pool = pool
        self._conn = conn
        self._released = False
        self._broken = False

    def __getattr__(self, name: str) -> Any:
        return getattr(self._conn, name)

    def execute(self, *args, **kwargs):
        try:
            return self._conn.execute(*args, **kwargs)
        except BaseException:
            self._broken = True
            raise

    def cursor(self, *args, **kwargs):
        return self._conn.cursor(*args, **kwargs)

    def transaction(self, *args, **kwargs):
        return self._conn.transaction(*args, **kwargs)

    def commit(self) -> None:
        try:
            self._conn.commit()
        except BaseException:
            self._broken = True
            raise

    def rollback(self) -> None:
        try:
            self._conn.rollback()
        except BaseException:
            self._broken = True
            raise

    def close(self) -> None:
        if self._released:
            return
        self._released = True
        self._pool._release(self._conn, broken=self._broken)


class PostgresPool:
    """Lightweight thread-safe connection pool for the warm worker process (zero extra dependencies)."""

    def __init__(
        self,
        database_url: str,
        max_size: int = 4,
        max_idle_seconds: float = 240.0,
        ping_after_seconds: float = 30.0,
        connect: Callable[[str], Any] | None = None,
    ):
        self.database_url = database_url
        self.max_size = max(1, max_size)
        self.max_idle_seconds = max_idle_seconds
        self.ping_after_seconds = ping_after_seconds
        self._connect = connect or connect_postgres
        self._idle: queue.LifoQueue[tuple[float, Any]] = queue.LifoQueue(maxsize=self.max_size)
        self._closed = False
        self._lock = threading.Lock()

    def _is_healthy(self, conn: Any, idle_seconds: float) -> bool:
        if getattr(conn, "closed", False) or getattr(conn, "broken", False):
            return False
        if idle_seconds > self.max_idle_seconds:
            return False
        if idle_seconds > self.ping_after_seconds:
            try:
                conn.execute("SELECT 1").fetchone()
                conn.rollback()
            except Exception:
                return False
        return True

    def connect(self, _database_url: str | None = None) -> _PooledConnection:
        now_ts = time.monotonic()
        while True:
            try:
                returned_at, conn = self._idle.get_nowait()
            except queue.Empty:
                break
            if self._is_healthy(conn, now_ts - returned_at):
                return _PooledConnection(self, conn)
            try:
                conn.close()
            except Exception:
                pass
        return _PooledConnection(self, self._connect(self.database_url))

    def _release(self, conn: Any, broken: bool = False) -> None:
        with self._lock:
            closed_pool = self._closed
        if closed_pool or broken or getattr(conn, "closed", False) or getattr(conn, "broken", False):
            try:
                conn.close()
            except Exception:
                pass
            return
        try:
            conn.rollback()
        except Exception:
            try:
                conn.close()
            except Exception:
                pass
            return
        try:
            self._idle.put_nowait((time.monotonic(), conn))
        except queue.Full:
            try:
                conn.close()
            except Exception:
                pass

    def close_all(self) -> None:
        with self._lock:
            self._closed = True
        while True:
            try:
                _, conn = self._idle.get_nowait()
            except queue.Empty:
                break
            try:
                conn.close()
            except Exception:
                pass


def _decode_json(value: Any) -> Any:
    if isinstance(value, (str, bytes, bytearray)):
        return json.loads(value)
    return deepcopy(value)


def _timestamp_or_none(value: Any) -> str | None:
    if isinstance(value, str):
        trimmed = value.strip()
        return trimmed or None
    return None


def _numeric_or_none(value: Any) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, Decimal):
        return value if value.is_finite() else None
    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            return None
        try:
            return Decimal(str(value))
        except InvalidOperation:
            return None
    return None


def ensure_schema(conn) -> None:
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(%s)", (SCHEMA_LOCK,))
        for statement in FINANCE_SCHEMA_STATEMENTS:
            conn.execute(statement)
        row = conn.execute("SELECT value FROM finance_metadata WHERE key = 'schema_version'").fetchone()
        if row is not None and _decode_json(row[0]) != 1:
            raise ValueError("Unsupported Atlas database version")
        conn.execute(
            "INSERT INTO finance_metadata (key, value) VALUES ('schema_version', '1'::jsonb) ON CONFLICT (key) DO NOTHING"
        )


DELTA_COPY_THRESHOLD = 100


@dataclass(frozen=True)
class ConnectionDelta:
    """Incremental change set for one Plaid connection in Postgres."""

    item: dict
    added_or_modified_txs: dict[str, dict] = field(default_factory=dict)
    removed_tx_ids: tuple[str, ...] = ()
    accounts_changed: bool = True


def diff_connection_delta(previous: dict | None, updated: dict) -> ConnectionDelta:
    """Compute the exact account and transaction delta between a prior and updated connection item."""
    if previous is None:
        return ConnectionDelta(
            item=updated,
            added_or_modified_txs=dict(updated.get("transactions") or {}),
            removed_tx_ids=(),
            accounts_changed=True,
        )
    old_txs = previous.get("transactions") or {}
    new_txs = updated.get("transactions") or {}
    added_or_modified = {
        tid: row for tid, row in new_txs.items() if tid not in old_txs or old_txs[tid] != row
    }
    removed = tuple(tid for tid in old_txs if tid not in new_txs)
    accounts_changed = (previous.get("accounts") or []) != (updated.get("accounts") or [])
    return ConnectionDelta(
        item=updated,
        added_or_modified_txs=added_or_modified,
        removed_tx_ids=removed,
        accounts_changed=accounts_changed,
    )


def _connection_row(key: str, original: dict) -> tuple[tuple[Any, ...], list[dict], dict[str, dict]]:
    item = deepcopy(original)
    accounts = item.pop("accounts")
    transactions = item.pop("transactions", {})
    row = (
        key,
        str(item.get("institution") or ""),
        encoded(item.get("products") if isinstance(item.get("products"), list) else []),
        _timestamp_or_none(item.get("connected_at")),
        _timestamp_or_none(item.get("last_success")),
        _timestamp_or_none(item.get("last_attempt")),
        None if item.get("error") is None else str(item["error"]),
        encoded(item),
    )
    return row, accounts, transactions


def _account_row(key: str, account: dict) -> tuple[Any, ...]:
    balances = account.get("balances") if isinstance(account.get("balances"), dict) else {}
    return (
        key,
        account["account_id"],
        str(account.get("name") or ""),
        account.get("official_name"),
        account.get("type"),
        account.get("subtype"),
        account.get("mask"),
        _numeric_or_none(balances.get("current")),
        _numeric_or_none(balances.get("available")),
        balances.get("iso_currency_code"),
        encoded(account),
    )


def _transaction_row(key: str, identity: str, row: dict) -> tuple[Any, ...]:
    return (
        key,
        identity,
        row["account_id"],
        row["date"],
        _numeric_or_none(row.get("amount")),
        str(row.get("name") or ""),
        row.get("merchant_name"),
        bool(row["pending"]),
        encoded(row),
    )


_UPSERT_CONNECTION_SQL = """INSERT INTO finance_connections (
    id, institution, products, connected_at, last_success, last_attempt, error, payload, updated_at
) VALUES (%s, %s, %s::jsonb, %s, %s, %s, %s, %s::jsonb, now())
ON CONFLICT (id) DO UPDATE SET
    institution = EXCLUDED.institution,
    products = EXCLUDED.products,
    connected_at = EXCLUDED.connected_at,
    last_success = EXCLUDED.last_success,
    last_attempt = EXCLUDED.last_attempt,
    error = EXCLUDED.error,
    payload = EXCLUDED.payload,
    updated_at = now()
WHERE finance_connections.payload IS DISTINCT FROM EXCLUDED.payload"""

_UPSERT_ACCOUNT_SQL = """INSERT INTO finance_accounts (
    connection_id, id, name, official_name, type, subtype, mask,
    current_balance, available_balance, iso_currency_code, payload
) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
ON CONFLICT (connection_id, id) DO UPDATE SET
    name = EXCLUDED.name,
    official_name = EXCLUDED.official_name,
    type = EXCLUDED.type,
    subtype = EXCLUDED.subtype,
    mask = EXCLUDED.mask,
    current_balance = EXCLUDED.current_balance,
    available_balance = EXCLUDED.available_balance,
    iso_currency_code = EXCLUDED.iso_currency_code,
    payload = EXCLUDED.payload
WHERE finance_accounts.payload IS DISTINCT FROM EXCLUDED.payload"""

_UPSERT_TRANSACTION_SQL = """INSERT INTO finance_transactions (
    connection_id, id, account_id, date, amount, name, merchant_name, pending, payload
) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
ON CONFLICT (connection_id, id) DO UPDATE SET
    account_id = EXCLUDED.account_id,
    date = EXCLUDED.date,
    amount = EXCLUDED.amount,
    name = EXCLUDED.name,
    merchant_name = EXCLUDED.merchant_name,
    pending = EXCLUDED.pending,
    payload = EXCLUDED.payload
WHERE finance_transactions.payload IS DISTINCT FROM EXCLUDED.payload"""


class PostgresDatabase:
    """Lossless + normalized Postgres finance store matching portal.database.Database."""

    def __init__(self, conn):
        self.conn = conn

    def _get_meta(self, key: str) -> Any:
        row = self.conn.execute("SELECT value FROM finance_metadata WHERE key = %s", (key,)).fetchone()
        return None if row is None else _decode_json(row[0])

    def _put_meta(self, key: str, value: Any) -> None:
        with self.conn.transaction():
            self.conn.execute(
                """INSERT INTO finance_metadata (key, value, updated_at)
                VALUES (%s, %s::jsonb, now())
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
                (key, encoded(value)),
            )

    def has_inputs(self) -> bool:
        row = self.conn.execute("SELECT 1 FROM finance_metadata WHERE key = 'inputs'").fetchone()
        return row is not None

    def put_inputs(self, inputs: dict) -> None:
        self._put_meta("inputs", inputs)

    def inputs(self) -> dict:
        value = self._get_meta("inputs")
        if value is None:
            raise ValueError("Finance baseline has not been imported")
        return value

    def edits(self) -> dict | None:
        return self._get_meta("category_edits")

    def put_edits(self, edits: dict) -> None:
        self._put_meta("category_edits", edits)

    def activity(self) -> dict | None:
        return self._get_meta("activity")

    def put_activity(self, activity: dict) -> None:
        self._put_meta("activity", activity)

    def manual_balances(self) -> dict | None:
        return self._get_meta("manual_balances")

    def put_manual_balances(self, balances: dict) -> None:
        self._put_meta("manual_balances", balances)

    def net_worth_history(self) -> dict | None:
        return self._get_meta("net_worth_history")

    def put_net_worth_history(self, history: dict) -> None:
        self._put_meta("net_worth_history", history)

    def net_worth_backfill(self) -> dict | None:
        return self._get_meta("net_worth_backfill")

    def put_net_worth_backfill(self, backfill: dict) -> None:
        self._put_meta("net_worth_backfill", backfill)

    def connection(self, key: str) -> dict | None:
        row = self.conn.execute("SELECT payload FROM finance_connections WHERE id = %s", (key,)).fetchone()
        return None if row is None else _decode_json(row[0])

    def save_delta(
        self,
        connection_key: str,
        updated_item: dict,
        added_or_modified_txs: dict[str, dict] | list[dict] | None = None,
        removed_tx_ids: list[str] | set[str] | tuple[str, ...] | None = None,
        accounts_changed: bool = True,
    ) -> None:
        """Incrementally persist one connection's metadata, changed accounts, and transaction deltas."""
        tx_map: dict[str, dict]
        if added_or_modified_txs is None:
            tx_map = {}
        elif isinstance(added_or_modified_txs, dict):
            tx_map = added_or_modified_txs
        else:
            tx_map = {row["transaction_id"]: row for row in added_or_modified_txs}
        removed = tuple(removed_tx_ids) if removed_tx_ids else ()
        self.save_deltas({
            connection_key: ConnectionDelta(
                item=updated_item,
                added_or_modified_txs=tx_map,
                removed_tx_ids=removed,
                accounts_changed=accounts_changed,
            )
        })

    def save_deltas(self, deltas: dict[str, ConnectionDelta]) -> None:
        """Incrementally persist deltas for one or more connections in a single transaction."""
        if not deltas:
            return
        connection_rows: list[tuple[Any, ...]] = []
        account_upserts: list[tuple[Any, ...]] = []
        account_keep_by_conn: list[tuple[str, list[str]]] = []
        tx_upserts: list[tuple[Any, ...]] = []
        tx_deletes: list[tuple[str, list[str]]] = []

        for key, delta in deltas.items():
            conn_row, accounts, _ = _connection_row(key, delta.item)
            connection_rows.append(conn_row)
            if delta.accounts_changed:
                keep_ids: list[str] = []
                for account in accounts:
                    account_upserts.append(_account_row(key, account))
                    keep_ids.append(account["account_id"])
                account_keep_by_conn.append((key, keep_ids))
            for identity, row in delta.added_or_modified_txs.items():
                tx_upserts.append(_transaction_row(key, identity, row))
            if delta.removed_tx_ids:
                tx_deletes.append((key, list(delta.removed_tx_ids)))

        with self.conn.transaction():
            for conn_row in connection_rows:
                self.conn.execute(_UPSERT_CONNECTION_SQL, conn_row)

            with self.conn.cursor() as cur:
                if account_upserts:
                    cur.executemany(_UPSERT_ACCOUNT_SQL, account_upserts)
                for key, keep_ids in account_keep_by_conn:
                    if keep_ids:
                        cur.execute(
                            "DELETE FROM finance_accounts WHERE connection_id = %s AND NOT (id = ANY(%s))",
                            (key, keep_ids),
                        )
                    else:
                        cur.execute("DELETE FROM finance_accounts WHERE connection_id = %s", (key,))

                for key, removed_ids in tx_deletes:
                    cur.execute(
                        "DELETE FROM finance_transactions WHERE connection_id = %s AND id = ANY(%s)",
                        (key, removed_ids),
                    )

                if len(tx_upserts) > DELTA_COPY_THRESHOLD:
                    cur.execute("DROP TABLE IF EXISTS pg_temp.tmp_finance_transactions")
                    cur.execute(
                        """CREATE TEMP TABLE tmp_finance_transactions (
                            connection_id TEXT NOT NULL,
                            id TEXT NOT NULL,
                            account_id TEXT NOT NULL,
                            date DATE NOT NULL,
                            amount NUMERIC(14, 2),
                            name TEXT NOT NULL,
                            merchant_name TEXT,
                            pending BOOLEAN NOT NULL,
                            payload JSONB NOT NULL
                        ) ON COMMIT DROP"""
                    )
                    with cur.copy(
                        "COPY tmp_finance_transactions ("
                        "connection_id, id, account_id, date, amount, name, merchant_name, pending, payload"
                        ") FROM STDIN"
                    ) as copy:
                        for row in tx_upserts:
                            copy.write_row(row)
                    cur.execute(
                        """INSERT INTO finance_transactions (
                            connection_id, id, account_id, date, amount, name, merchant_name, pending, payload
                        )
                        SELECT connection_id, id, account_id, date, amount, name, merchant_name, pending, payload
                        FROM tmp_finance_transactions
                        ON CONFLICT (connection_id, id) DO UPDATE SET
                            account_id = EXCLUDED.account_id,
                            date = EXCLUDED.date,
                            amount = EXCLUDED.amount,
                            name = EXCLUDED.name,
                            merchant_name = EXCLUDED.merchant_name,
                            pending = EXCLUDED.pending,
                            payload = EXCLUDED.payload
                        WHERE finance_transactions.payload IS DISTINCT FROM EXCLUDED.payload"""
                    )
                elif tx_upserts:
                    cur.executemany(_UPSERT_TRANSACTION_SQL, tx_upserts)

    def save(self, state: dict) -> None:
        if state.get("environment") != "production":
            raise ValueError("Hosted finance accepts Production only")
        items = state["items"]
        connection_rows: list[tuple[Any, ...]] = []
        account_rows: list[tuple[Any, ...]] = []
        tx_rows: list[tuple[Any, ...]] = []
        active_ids: list[str] = []

        for key, original in items.items():
            active_ids.append(key)
            conn_row, accounts, transactions = _connection_row(key, original)
            connection_rows.append(conn_row)
            for account in accounts:
                account_rows.append(_account_row(key, account))
            for identity, row in transactions.items():
                tx_rows.append(_transaction_row(key, identity, row))

        with self.conn.transaction():
            if not active_ids:
                self.conn.execute("DELETE FROM finance_connections")
                return

            self.conn.execute("DELETE FROM finance_connections WHERE NOT (id = ANY(%s))", (active_ids,))
            for conn_row in connection_rows:
                self.conn.execute(_UPSERT_CONNECTION_SQL, conn_row)

            with self.conn.cursor() as cur:
                if account_rows:
                    cur.execute("DROP TABLE IF EXISTS pg_temp.tmp_finance_accounts")
                    cur.execute(
                        """CREATE TEMP TABLE tmp_finance_accounts (
                            connection_id TEXT NOT NULL,
                            id TEXT NOT NULL,
                            name TEXT NOT NULL,
                            official_name TEXT,
                            type TEXT,
                            subtype TEXT,
                            mask TEXT,
                            current_balance NUMERIC(14, 2),
                            available_balance NUMERIC(14, 2),
                            iso_currency_code TEXT,
                            payload JSONB NOT NULL
                        ) ON COMMIT DROP"""
                    )
                    with cur.copy(
                        "COPY tmp_finance_accounts ("
                        "connection_id, id, name, official_name, type, subtype, mask, "
                        "current_balance, available_balance, iso_currency_code, payload"
                        ") FROM STDIN"
                    ) as copy:
                        for row in account_rows:
                            copy.write_row(row)
                    cur.execute(
                        """INSERT INTO finance_accounts (
                            connection_id, id, name, official_name, type, subtype, mask,
                            current_balance, available_balance, iso_currency_code, payload
                        )
                        SELECT connection_id, id, name, official_name, type, subtype, mask,
                               current_balance, available_balance, iso_currency_code, payload
                        FROM tmp_finance_accounts
                        ON CONFLICT (connection_id, id) DO UPDATE SET
                            name = EXCLUDED.name,
                            official_name = EXCLUDED.official_name,
                            type = EXCLUDED.type,
                            subtype = EXCLUDED.subtype,
                            mask = EXCLUDED.mask,
                            current_balance = EXCLUDED.current_balance,
                            available_balance = EXCLUDED.available_balance,
                            iso_currency_code = EXCLUDED.iso_currency_code,
                            payload = EXCLUDED.payload
                        WHERE finance_accounts.payload IS DISTINCT FROM EXCLUDED.payload"""
                    )
                    cur.execute(
                        """DELETE FROM finance_accounts target
                        WHERE NOT EXISTS (
                            SELECT 1 FROM tmp_finance_accounts tmp
                            WHERE tmp.connection_id = target.connection_id AND tmp.id = target.id
                        )"""
                    )
                else:
                    cur.execute("DELETE FROM finance_accounts")

                if tx_rows:
                    cur.execute("DROP TABLE IF EXISTS pg_temp.tmp_finance_transactions")
                    cur.execute(
                        """CREATE TEMP TABLE tmp_finance_transactions (
                            connection_id TEXT NOT NULL,
                            id TEXT NOT NULL,
                            account_id TEXT NOT NULL,
                            date DATE NOT NULL,
                            amount NUMERIC(14, 2),
                            name TEXT NOT NULL,
                            merchant_name TEXT,
                            pending BOOLEAN NOT NULL,
                            payload JSONB NOT NULL
                        ) ON COMMIT DROP"""
                    )
                    with cur.copy(
                        "COPY tmp_finance_transactions ("
                        "connection_id, id, account_id, date, amount, name, merchant_name, pending, payload"
                        ") FROM STDIN"
                    ) as copy:
                        for row in tx_rows:
                            copy.write_row(row)
                    cur.execute(
                        """INSERT INTO finance_transactions (
                            connection_id, id, account_id, date, amount, name, merchant_name, pending, payload
                        )
                        SELECT connection_id, id, account_id, date, amount, name, merchant_name, pending, payload
                        FROM tmp_finance_transactions
                        ON CONFLICT (connection_id, id) DO UPDATE SET
                            account_id = EXCLUDED.account_id,
                            date = EXCLUDED.date,
                            amount = EXCLUDED.amount,
                            name = EXCLUDED.name,
                            merchant_name = EXCLUDED.merchant_name,
                            pending = EXCLUDED.pending,
                            payload = EXCLUDED.payload
                        WHERE finance_transactions.payload IS DISTINCT FROM EXCLUDED.payload"""
                    )
                    cur.execute(
                        """DELETE FROM finance_transactions target
                        WHERE NOT EXISTS (
                            SELECT 1 FROM tmp_finance_transactions tmp
                            WHERE tmp.connection_id = target.connection_id AND tmp.id = target.id
                        )"""
                    )
                else:
                    cur.execute("DELETE FROM finance_transactions")

    def state(self) -> dict:
        items = {
            key: _decode_json(payload)
            for key, payload in self.conn.execute("SELECT id, payload FROM finance_connections ORDER BY id").fetchall()
        }
        for item in items.values():
            item["accounts"] = []
            item["transactions"] = {}
        for connection_id, payload in self.conn.execute(
            "SELECT connection_id, payload FROM finance_accounts ORDER BY connection_id, id"
        ).fetchall():
            if connection_id in items:
                items[connection_id]["accounts"].append(_decode_json(payload))
        for connection_id, identity, payload in self.conn.execute(
            "SELECT connection_id, id, payload FROM finance_transactions ORDER BY connection_id, id"
        ).fetchall():
            if connection_id in items:
                items[connection_id]["transactions"][identity] = _decode_json(payload)
        return {"version": 1, "environment": "production", "items": items, "pending": None}


def migrate_sqlite_to_postgres(sqlite_db: Database, pg_db: PostgresDatabase) -> bool:
    """Idempotently copy all Finance metadata and state from SQLite into Postgres."""
    if pg_db.has_inputs():
        return False
    pg_db.put_inputs(sqlite_db.inputs())
    for getter, setter in (
        (sqlite_db.edits, pg_db.put_edits),
        (sqlite_db.activity, pg_db.put_activity),
        (sqlite_db.manual_balances, pg_db.put_manual_balances),
        (sqlite_db.net_worth_history, pg_db.put_net_worth_history),
        (sqlite_db.net_worth_backfill, pg_db.put_net_worth_backfill),
    ):
        value = getter()
        if value is not None:
            setter(value)
    pg_db.save(sqlite_db.state())
    return True


def migrate_blob_to_postgres(blob, pg_db: PostgresDatabase) -> bool:
    """Download finance-state/finance.sqlite (read-only) and copy it into Postgres if not yet seeded."""
    if pg_db.has_inputs():
        return False
    with tempfile.TemporaryDirectory(prefix="atlas-finance-migrate-") as folder:
        path = Path(folder) / "finance.sqlite"
        try:
            with path.open("xb") as handle:
                os.chmod(path, 0o600)
                blob.download_blob().readinto(handle)
        except Exception as error:
            if type(error).__name__ == "ResourceNotFoundError":
                return False
            raise
        return migrate_sqlite_to_postgres(Database(path), pg_db)


class PostgresCheckpoint:
    """Single-writer Postgres checkpoint using transaction-scoped advisory locks (safe with Neon pooling)."""

    def __init__(
        self,
        database_url: str,
        wait_seconds: int = 0,
        sleep: Callable[[float], None] = time.sleep,
        connect: Callable[[str], Any] | None = None,
        migrator: Callable[[PostgresDatabase], Any] | None = None,
    ):
        self.database_url = database_url
        self.wait = wait_seconds
        self.sleep = sleep
        self._connect = connect or connect_postgres
        self.migrator = migrator
        self.conn = None
        self._committed = False

    def __enter__(self) -> PostgresDatabase:
        self.conn = self._connect(self.database_url)
        self._committed = False
        try:
            ensure_schema(self.conn)
            attempts = max(1, self.wait // 15 + 1)
            for attempt in range(attempts):
                # Transaction-scoped lock works safely on Neon PgBouncer transaction pooling
                # and automatically releases if the worker commits, rolls back, or crashes.
                row = self.conn.execute(
                    "SELECT pg_try_advisory_xact_lock(%s)", (FINANCE_WRITE_LOCK,)
                ).fetchone()
                if row and row[0]:
                    break
                self.conn.rollback()
                if attempt >= self.wait // 15:
                    raise CheckpointBusyError("Finance checkpoint is busy")
                self.sleep(15)
            db = PostgresDatabase(self.conn)
            if self.migrator is not None and not db.has_inputs():
                self.migrator(db)
            return db
        except BaseException:
            self.__exit__()
            raise

    def commit(self) -> None:
        if self.conn is None:
            raise RuntimeError("Checkpoint is not open")
        self.conn.commit()
        self._committed = True

    def __exit__(self, *_) -> None:
        conn = self.conn
        self.conn = None
        if conn is None:
            return
        try:
            if not self._committed:
                try:
                    conn.rollback()
                except Exception:
                    pass
        finally:
            conn.close()


class PostgresPublication:
    """Published Finance/Review/Link snapshots stored in `finance_publications`."""

    def __init__(self, database_url: str, connect: Callable[[str], Any] | None = None):
        self.database_url = database_url
        self._connect = connect or connect_postgres
        self._schema_ready = False

    def _open(self):
        conn = self._connect(self.database_url)
        try:
            if not self._schema_ready:
                ensure_schema(conn)
                self._schema_ready = True
            return conn
        except BaseException:
            conn.close()
            raise

    def _read_doc(self, name: str) -> dict | None:
        conn = self._open()
        try:
            row = conn.execute("SELECT payload FROM finance_publications WHERE name = %s", (name,)).fetchone()
            return None if row is None else _decode_json(row[0])
        finally:
            conn.close()

    def _upsert(self, conn, name: str, value: dict) -> None:
        raw = encoded(value)
        version = hashlib.sha256(raw.encode("utf-8")).hexdigest()
        conn.execute(
            """INSERT INTO finance_publications (name, version, payload, updated_at)
            VALUES (%s, %s, %s::jsonb, now())
            ON CONFLICT (name) DO UPDATE
            SET version = EXCLUDED.version, payload = EXCLUDED.payload, updated_at = now()""",
            (name, version, raw),
        )

    def read(self) -> dict | None:
        return self._read_doc("finance")

    def write(self, report: dict) -> None:
        report = dict(report)
        review = report.pop("review", None)
        conn = self._open()
        try:
            with conn.transaction():
                if review is not None:
                    self._upsert(conn, "review", review)
                self._upsert(conn, "finance", report)
        finally:
            conn.close()

    def read_review(self) -> dict | None:
        return self._read_doc("review")

    def read_link(self) -> dict | None:
        return self._read_doc("link")

    def write_link(self, status: dict) -> None:
        conn = self._open()
        try:
            with conn.transaction():
                self._upsert(conn, "link", status)
        finally:
            conn.close()


def read_postgres_connection(
    database_url: str, key: str, connect: Callable[[str], Any] | None = None
) -> tuple[bool, dict | None]:
    """Read one connection directly from finance_connections without waiting on the writer lock.

    Returns (seeded, item) so callers fall back to SQLite only before Postgres is seeded.
    """
    conn = (connect or connect_postgres)(database_url)
    try:
        ensure_schema(conn)
        db = PostgresDatabase(conn)
        if not db.has_inputs():
            return False, None
        return True, db.connection(key)
    finally:
        conn.close()
