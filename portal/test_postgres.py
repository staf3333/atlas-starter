from contextlib import contextmanager
from copy import deepcopy
from decimal import Decimal
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from portal.database import Database
from portal.postgres import (
    CheckpointBusyError,
    ConnectionDelta,
    DELTA_COPY_THRESHOLD,
    FINANCE_SCHEMA_STATEMENTS,
    FINANCE_WRITE_LOCK,
    PostgresCheckpoint,
    PostgresDatabase,
    PostgresPool,
    PostgresPublication,
    SCHEMA_LOCK,
    connection_config,
    diff_connection_delta,
    ensure_schema,
    is_postgres_enabled,
    migrate_blob_to_postgres,
    migrate_sqlite_to_postgres,
    read_postgres_connection,
)
from portal.worker import link_reporter, lookup_connection, main, synchronize


def sample_state():
    return {
        "version": 1,
        "environment": "production",
        "items": {
            "a" * 24: {
                "institution": "Chase",
                "products": ["transactions"],
                "connected_at": "2026-09-01T10:00:00+00:00",
                "last_success": "2026-10-01T00:00:00+00:00",
                "last_attempt": "2026-10-01T00:00:00+00:00",
                "error": None,
                "cursor": "cursor-1",
                "accounts": [
                    {
                        "account_id": "acct-1",
                        "name": "Sapphire",
                        "official_name": "Chase Sapphire Reserve",
                        "type": "credit",
                        "subtype": "credit card",
                        "mask": "1234",
                        "balances": {"current": 420.5, "available": 10000, "iso_currency_code": "USD"},
                    }
                ],
                "transactions": {
                    "tx-1": {
                        "transaction_id": "tx-1",
                        "account_id": "acct-1",
                        "date": "2026-10-01",
                        "amount": 18.75,
                        "name": "Coffee Shop",
                        "merchant_name": "Blue Bottle",
                        "pending": False,
                        "iso_currency_code": "USD",
                    }
                },
            }
        },
        "pending": None,
    }


class FakeResult:
    def __init__(self, rows):
        self._rows = list(rows)

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class FakeCopy:
    def __init__(self, conn, table_name: str):
        self.conn = conn
        self.table_name = table_name
        self.rows: list[tuple] = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.conn.store.copy_batches.append((self.table_name, len(self.rows)))
        self.conn._temp_tables[self.table_name].extend(self.rows)

    def write_row(self, row):
        self.rows.append(tuple(row))


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params=()):
        return self.conn.execute(sql, params)

    def executemany(self, sql, params_seq):
        self.conn.store.executemany_calls += 1
        for params in params_seq:
            self.conn.execute(sql, params)

    def copy(self, sql: str):
        normalized = " ".join(sql.split())
        self.conn.store.statements.append(normalized)
        if normalized.startswith("COPY tmp_finance_accounts ("):
            return FakeCopy(self.conn, "tmp_finance_accounts")
        if normalized.startswith("COPY tmp_finance_transactions ("):
            return FakeCopy(self.conn, "tmp_finance_transactions")
        raise AssertionError(f"Unexpected COPY SQL: {normalized}")


class FakePostgresStore:
    """In-memory backing state shared across FakePostgresConnection instances."""

    def __init__(self):
        self.tables: dict[str, dict] = {
            "finance_metadata": {},
            "finance_connections": {},
            "finance_accounts": {},
            "finance_transactions": {},
            "finance_publications": {},
        }
        self.locked = False
        self.statements: list[str] = []
        self.copy_batches: list[tuple[str, int]] = []
        self.executemany_calls = 0
        self.writes = {"connections": 0, "accounts": 0, "transactions": 0}


class FakePostgresConnection:
    """Minimal psycopg3-compatible connection with transaction/savepoint rollback and advisory lock semantics."""

    def __init__(self, store: FakePostgresStore):
        self.store = store
        self.closed = False
        self._tx_snapshot: dict | None = None
        self._temp_tables: dict[str, list[tuple]] = {}
        self._holds_lock = False

    def _begin_if_needed(self):
        if self._tx_snapshot is None:
            self._tx_snapshot = deepcopy(self.store.tables)

    def cursor(self):
        return FakeCursor(self)

    @contextmanager
    def transaction(self):
        outer = self._tx_snapshot is None
        if outer:
            self._begin_if_needed()
        savepoint = deepcopy(self.store.tables)
        temp_savepoint = deepcopy(self._temp_tables)
        try:
            yield
            if outer:
                self.commit()
        except BaseException:
            self.store.tables = savepoint
            self._temp_tables = temp_savepoint
            if outer:
                self._release_lock()
                self._tx_snapshot = None
                self._temp_tables.clear()
            raise

    def commit(self):
        self._release_lock()
        self._tx_snapshot = None
        self._temp_tables.clear()

    def rollback(self):
        if self._tx_snapshot is not None:
            self.store.tables = self._tx_snapshot
            self._tx_snapshot = None
        self._temp_tables.clear()
        self._release_lock()

    def _release_lock(self):
        if self._holds_lock:
            self.store.locked = False
            self._holds_lock = False

    def close(self):
        if not self.closed:
            self.rollback()
            self.closed = True

    def execute(self, sql: str, params=()):
        normalized = " ".join(sql.split())
        self.store.statements.append(normalized)
        self._begin_if_needed()

        if normalized == "SELECT 1":
            return FakeResult([(1,)])
        if normalized.startswith("CREATE TABLE IF NOT EXISTS") or normalized.startswith("CREATE INDEX IF NOT EXISTS"):
            return FakeResult([])
        if normalized.startswith("SELECT pg_advisory_xact_lock"):
            return FakeResult([(None,)])
        if normalized.startswith("SELECT pg_try_advisory_xact_lock"):
            if self.store.locked and not self._holds_lock:
                return FakeResult([(False,)])
            self.store.locked = True
            self._holds_lock = True
            return FakeResult([(True,)])

        if normalized == "SELECT value FROM finance_metadata WHERE key = 'schema_version'":
            val = self.store.tables["finance_metadata"].get("schema_version")
            return FakeResult([] if val is None else [(val,)])
        if normalized.startswith("INSERT INTO finance_metadata (key, value) VALUES ('schema_version'"):
            self.store.tables["finance_metadata"].setdefault("schema_version", 1)
            return FakeResult([])
        if normalized == "SELECT 1 FROM finance_metadata WHERE key = 'inputs'":
            return FakeResult([(1,)] if "inputs" in self.store.tables["finance_metadata"] else [])
        if normalized == "SELECT value FROM finance_metadata WHERE key = %s":
            val = self.store.tables["finance_metadata"].get(params[0])
            return FakeResult([] if val is None else [(deepcopy(val),)])
        if normalized.startswith("INSERT INTO finance_metadata (key, value, updated_at)"):
            self.store.tables["finance_metadata"][params[0]] = json.loads(params[1])
            return FakeResult([])

        if normalized == "DELETE FROM finance_connections":
            self.store.tables["finance_connections"].clear()
            self.store.tables["finance_accounts"].clear()
            self.store.tables["finance_transactions"].clear()
            return FakeResult([])
        if normalized == "DELETE FROM finance_connections WHERE NOT (id = ANY(%s))":
            keep = set(params[0])
            removed = [k for k in list(self.store.tables["finance_connections"]) if k not in keep]
            for k in removed:
                self.store.tables["finance_connections"].pop(k, None)
            for tbl in ("finance_accounts", "finance_transactions"):
                for pk in [pk for pk in list(self.store.tables[tbl]) if pk[0] not in keep]:
                    self.store.tables[tbl].pop(pk, None)
            return FakeResult([])
        if normalized.startswith("INSERT INTO finance_connections"):
            key, institution, products, connected_at, last_success, last_attempt, error, payload = params
            decoded_payload = json.loads(payload)
            existing = self.store.tables["finance_connections"].get(key)
            if existing is None or existing["payload"] != decoded_payload:
                self.store.tables["finance_connections"][key] = {
                    "id": key,
                    "institution": institution,
                    "products": json.loads(products),
                    "connected_at": connected_at,
                    "last_success": last_success,
                    "last_attempt": last_attempt,
                    "error": error,
                    "payload": decoded_payload,
                }
                self.store.writes["connections"] += 1
            return FakeResult([])
        if normalized == "DROP TABLE IF EXISTS pg_temp.tmp_finance_accounts":
            self._temp_tables.pop("tmp_finance_accounts", None)
            return FakeResult([])
        if normalized.startswith("CREATE TEMP TABLE tmp_finance_accounts"):
            if "tmp_finance_accounts" in self._temp_tables:
                raise RuntimeError('relation "tmp_finance_accounts" already exists')
            self._temp_tables["tmp_finance_accounts"] = []
            return FakeResult([])
        if normalized.startswith("INSERT INTO finance_accounts") and "VALUES (%s" in normalized:
            (conn_id, acct_id, name, official_name, acct_type, subtype, mask,
             current_balance, available_balance, currency, payload) = params
            decoded_payload = json.loads(payload)
            existing = self.store.tables["finance_accounts"].get((conn_id, acct_id))
            if existing is None or existing["payload"] != decoded_payload:
                self.store.tables["finance_accounts"][(conn_id, acct_id)] = {
                    "connection_id": conn_id,
                    "id": acct_id,
                    "name": name,
                    "official_name": official_name,
                    "type": acct_type,
                    "subtype": subtype,
                    "mask": mask,
                    "current_balance": current_balance,
                    "available_balance": available_balance,
                    "iso_currency_code": currency,
                    "payload": decoded_payload,
                }
                self.store.writes["accounts"] += 1
            return FakeResult([])
        if normalized == "DELETE FROM finance_accounts WHERE connection_id = %s AND NOT (id = ANY(%s))":
            conn_id, keep = params[0], set(params[1])
            for pk in [pk for pk in list(self.store.tables["finance_accounts"]) if pk[0] == conn_id and pk[1] not in keep]:
                self.store.tables["finance_accounts"].pop(pk, None)
            return FakeResult([])
        if normalized == "DELETE FROM finance_accounts WHERE connection_id = %s":
            conn_id = params[0]
            for pk in [pk for pk in list(self.store.tables["finance_accounts"]) if pk[0] == conn_id]:
                self.store.tables["finance_accounts"].pop(pk, None)
            return FakeResult([])
        if normalized.startswith("INSERT INTO finance_accounts") and "FROM tmp_finance_accounts" in normalized:
            for row in self._temp_tables.get("tmp_finance_accounts", []):
                (conn_id, acct_id, name, official_name, acct_type, subtype, mask,
                 current_balance, available_balance, currency, payload) = row
                decoded_payload = json.loads(payload)
                existing = self.store.tables["finance_accounts"].get((conn_id, acct_id))
                if existing is None or existing["payload"] != decoded_payload:
                    self.store.tables["finance_accounts"][(conn_id, acct_id)] = {
                        "connection_id": conn_id,
                        "id": acct_id,
                        "name": name,
                        "official_name": official_name,
                        "type": acct_type,
                        "subtype": subtype,
                        "mask": mask,
                        "current_balance": current_balance,
                        "available_balance": available_balance,
                        "iso_currency_code": currency,
                        "payload": decoded_payload,
                    }
                    self.store.writes["accounts"] += 1
            return FakeResult([])
        if normalized.startswith("DELETE FROM finance_accounts target WHERE NOT EXISTS"):
            keep = {(row[0], row[1]) for row in self._temp_tables.get("tmp_finance_accounts", [])}
            for pk in [pk for pk in list(self.store.tables["finance_accounts"]) if pk not in keep]:
                self.store.tables["finance_accounts"].pop(pk, None)
            return FakeResult([])
        if normalized == "DELETE FROM finance_accounts":
            self.store.tables["finance_accounts"].clear()
            return FakeResult([])
        if normalized == "DROP TABLE IF EXISTS pg_temp.tmp_finance_transactions":
            self._temp_tables.pop("tmp_finance_transactions", None)
            return FakeResult([])
        if normalized.startswith("CREATE TEMP TABLE tmp_finance_transactions"):
            if "tmp_finance_transactions" in self._temp_tables:
                raise RuntimeError('relation "tmp_finance_transactions" already exists')
            self._temp_tables["tmp_finance_transactions"] = []
            return FakeResult([])
        if normalized.startswith("INSERT INTO finance_transactions") and "VALUES (%s" in normalized:
            conn_id, tx_id, acct_id, tx_date, amount, name, merchant_name, pending, payload = params
            decoded_payload = json.loads(payload)
            existing = self.store.tables["finance_transactions"].get((conn_id, tx_id))
            if existing is None or existing["payload"] != decoded_payload:
                self.store.tables["finance_transactions"][(conn_id, tx_id)] = {
                    "connection_id": conn_id,
                    "id": tx_id,
                    "account_id": acct_id,
                    "date": tx_date,
                    "amount": amount,
                    "name": name,
                    "merchant_name": merchant_name,
                    "pending": pending,
                    "payload": decoded_payload,
                }
                self.store.writes["transactions"] += 1
            return FakeResult([])
        if normalized == "DELETE FROM finance_transactions WHERE connection_id = %s AND id = ANY(%s)":
            conn_id, removed = params[0], set(params[1])
            for pk in [pk for pk in list(self.store.tables["finance_transactions"]) if pk[0] == conn_id and pk[1] in removed]:
                self.store.tables["finance_transactions"].pop(pk, None)
            return FakeResult([])
        if normalized.startswith("INSERT INTO finance_transactions") and "FROM tmp_finance_transactions" in normalized:
            for row in self._temp_tables.get("tmp_finance_transactions", []):
                conn_id, tx_id, acct_id, tx_date, amount, name, merchant_name, pending, payload = row
                decoded_payload = json.loads(payload)
                existing = self.store.tables["finance_transactions"].get((conn_id, tx_id))
                if existing is None or existing["payload"] != decoded_payload:
                    self.store.tables["finance_transactions"][(conn_id, tx_id)] = {
                        "connection_id": conn_id,
                        "id": tx_id,
                        "account_id": acct_id,
                        "date": tx_date,
                        "amount": amount,
                        "name": name,
                        "merchant_name": merchant_name,
                        "pending": pending,
                        "payload": decoded_payload,
                    }
                    self.store.writes["transactions"] += 1
            return FakeResult([])
        if normalized.startswith("DELETE FROM finance_transactions target WHERE NOT EXISTS"):
            keep = {(row[0], row[1]) for row in self._temp_tables.get("tmp_finance_transactions", [])}
            for pk in [pk for pk in list(self.store.tables["finance_transactions"]) if pk not in keep]:
                self.store.tables["finance_transactions"].pop(pk, None)
            return FakeResult([])
        if normalized == "DELETE FROM finance_transactions":
            self.store.tables["finance_transactions"].clear()
            return FakeResult([])
        if normalized == "SELECT payload FROM finance_connections WHERE id = %s":
            row = self.store.tables["finance_connections"].get(params[0])
            return FakeResult([] if row is None else [(deepcopy(row["payload"]),)])
        if normalized == "SELECT id, payload FROM finance_connections ORDER BY id":
            rows = [(k, deepcopy(v["payload"])) for k, v in sorted(self.store.tables["finance_connections"].items())]
            return FakeResult(rows)
        if normalized == "SELECT connection_id, payload FROM finance_accounts ORDER BY connection_id, id":
            rows = [(k[0], deepcopy(v["payload"])) for k, v in sorted(self.store.tables["finance_accounts"].items())]
            return FakeResult(rows)
        if normalized == "SELECT connection_id, id, payload FROM finance_transactions ORDER BY connection_id, id":
            rows = [(k[0], k[1], deepcopy(v["payload"])) for k, v in sorted(self.store.tables["finance_transactions"].items())]
            return FakeResult(rows)

        if normalized == "SELECT payload FROM finance_publications WHERE name = %s":
            row = self.store.tables["finance_publications"].get(params[0])
            return FakeResult([] if row is None else [(deepcopy(row["payload"]),)])
        if normalized.startswith("INSERT INTO finance_publications"):
            name, version, payload = params
            self.store.tables["finance_publications"][name] = {
                "name": name,
                "version": version,
                "payload": json.loads(payload),
            }
            return FakeResult([])

        raise AssertionError(f"Unexpected SQL: {normalized}")


class PostgresConfigAndSchemaTests(unittest.TestCase):
    def test_tls_enforcement_and_secret_redaction(self):
        neon = connection_config(
            "postgresql://user:p%40ss@ep-cool-pooler.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
        )
        self.assertEqual(neon["sslmode"], "verify-full")
        self.assertIn("sslrootcert", neon)
        self.assertNotIn("sslmode", neon["conninfo"])
        self.assertIn("channel_binding=require", neon["conninfo"])
        self.assertEqual(neon["application_name"], "atlas-worker")

        remote_no_mode = connection_config("postgres://user@db.example.com/atlas")
        self.assertEqual(remote_no_mode["sslmode"], "verify-full")

        for local_url in (
            "postgres://user@localhost:5432/atlas",
            "postgres://user@127.0.0.1:5432/atlas",
            "postgres://user@[::1]:5432/atlas",
            "postgres://user@db.example.com/atlas?sslmode=disable",
        ):
            cfg = connection_config(local_url)
            self.assertEqual(cfg["sslmode"], "disable")
            self.assertNotIn("sslrootcert", cfg)

        for bad in ("", "mysql://u:supersecret@host/db", "u:supersecret@host"):
            with self.assertRaises(ValueError) as ctx:
                connection_config(bad)
            self.assertNotIn("supersecret", str(ctx.exception))

    def test_is_postgres_enabled(self):
        self.assertTrue(is_postgres_enabled({"DATABASE_URL": "postgres://localhost/atlas"}))
        for empty in ({}, {"DATABASE_URL": ""}, {"DATABASE_URL": "   "}):
            self.assertFalse(is_postgres_enabled(empty))

    def test_ensure_schema_is_idempotent_under_advisory_lock_and_checks_version(self):
        store = FakePostgresStore()
        conn = FakePostgresConnection(store)
        ensure_schema(conn)
        self.assertEqual(store.statements[0], "SELECT pg_advisory_xact_lock(%s)")
        for ddl in FINANCE_SCHEMA_STATEMENTS:
            self.assertRegex(ddl, r"^CREATE (TABLE|INDEX) IF NOT EXISTS ")
        self.assertEqual(store.tables["finance_metadata"]["schema_version"], 1)

        # Running a second time is safe; an unsupported version is rejected.
        ensure_schema(conn)
        store.tables["finance_metadata"]["schema_version"] = 2
        with self.assertRaisesRegex(ValueError, "Unsupported Atlas database version"):
            ensure_schema(conn)


class PostgresDatabaseAndCheckpointTests(unittest.TestCase):
    def setUp(self):
        self.store = FakePostgresStore()
        self.conn = FakePostgresConnection(self.store)
        ensure_schema(self.conn)
        self.db = PostgresDatabase(self.conn)

    def test_metadata_and_structured_state_roundtrip(self):
        with self.assertRaisesRegex(ValueError, "Finance baseline has not been imported"):
            self.db.inputs()
        self.assertFalse(self.db.has_inputs())

        self.db.put_inputs({"baseline": {"date": "2026-10-01"}})
        self.db.put_edits({"version": 1, "records": {"tx-1": {"category": "Food"}}, "merchants": {}})
        self.db.put_activity({"version": 1, "receipts": ["req-1"], "failures": []})
        self.db.put_manual_balances({"version": 1, "accounts": {}})
        self.db.put_net_worth_history({"version": 1, "points": []})
        self.db.put_net_worth_backfill({"version": 1, "points": [{"date": "2025-01-01", "net_worth_cents": 100}]})

        self.assertTrue(self.db.has_inputs())
        self.assertEqual(self.db.inputs()["baseline"]["date"], "2026-10-01")
        self.assertEqual(self.db.edits()["records"]["tx-1"]["category"], "Food")
        self.assertEqual(self.db.activity()["receipts"], ["req-1"])
        self.assertEqual(self.db.manual_balances(), {"version": 1, "accounts": {}})
        self.assertEqual(self.db.net_worth_history(), {"version": 1, "points": []})
        self.assertEqual(self.db.net_worth_backfill()["points"][0]["net_worth_cents"], 100)

        original = sample_state()
        self.db.save(original)
        self.assertEqual(self.db.state(), original)

        # Structured queryable columns are populated alongside lossless JSONB payloads.
        key = "a" * 24
        conn_row = self.store.tables["finance_connections"][key]
        self.assertEqual(conn_row["institution"], "Chase")
        self.assertEqual(conn_row["products"], ["transactions"])
        self.assertEqual(conn_row["last_success"], "2026-10-01T00:00:00+00:00")

        acct_row = self.store.tables["finance_accounts"][(key, "acct-1")]
        self.assertEqual(acct_row["current_balance"], Decimal("420.5"))
        self.assertEqual(acct_row["available_balance"], Decimal("10000"))
        self.assertEqual(acct_row["iso_currency_code"], "USD")
        self.assertEqual(acct_row["mask"], "1234")

        tx_row = self.store.tables["finance_transactions"][(key, "tx-1")]
        self.assertEqual(tx_row["date"], "2026-10-01")
        self.assertEqual(tx_row["amount"], Decimal("18.75"))
        self.assertEqual(tx_row["merchant_name"], "Blue Bottle")
        self.assertFalse(tx_row["pending"])

    def test_atomic_rollback_on_failed_save_and_sandbox_rejection(self):
        original = sample_state()
        self.db.save(original)

        with self.assertRaisesRegex(ValueError, "Production only"):
            self.db.save({**original, "environment": "sandbox"})

        bad = deepcopy(original)
        bad["items"]["a" * 24]["cursor"] = "corrupted"
        del bad["items"]["a" * 24]["transactions"]["tx-1"]["account_id"]
        with self.assertRaises(KeyError):
            self.db.save(bad)
        self.assertEqual(self.db.state(), original)

    def test_copy_bulk_upsert_skips_unchanged_rows_and_deletes_removed_items(self):
        first = sample_state()
        second_key = "b" * 24
        first["items"][second_key] = {
            "institution": "Amex",
            "products": ["transactions"],
            "connected_at": "2026-09-02T10:00:00+00:00",
            "last_success": "2026-10-01T00:00:00+00:00",
            "last_attempt": "2026-10-01T00:00:00+00:00",
            "error": None,
            "cursor": "cursor-amex-1",
            "accounts": [
                {
                    "account_id": "amex-1",
                    "name": "Gold",
                    "type": "credit",
                    "subtype": "credit card",
                    "mask": "5678",
                    "balances": {"current": 100.0, "available": None, "iso_currency_code": "USD"},
                }
            ],
            "transactions": {
                "amex-tx-1": {
                    "transaction_id": "amex-tx-1",
                    "account_id": "amex-1",
                    "date": "2026-10-02",
                    "amount": 42.0,
                    "name": "Grocery",
                    "merchant_name": "Trader Joe's",
                    "pending": False,
                    "iso_currency_code": "USD",
                },
                "amex-tx-2": {
                    "transaction_id": "amex-tx-2",
                    "account_id": "amex-1",
                    "date": "2026-10-03",
                    "amount": 9.5,
                    "name": "Transit",
                    "merchant_name": None,
                    "pending": True,
                    "iso_currency_code": "USD",
                },
            },
        }

        self.db.save(first)
        self.assertEqual(self.store.executemany_calls, 0)
        self.assertEqual(self.store.copy_batches, [("tmp_finance_accounts", 2), ("tmp_finance_transactions", 3)])
        self.assertEqual(self.store.writes, {"connections": 2, "accounts": 2, "transactions": 3})

        # Saving identical state uses COPY staging but performs zero row updates via IS DISTINCT FROM.
        self.db.save(deepcopy(first))
        self.assertEqual(self.store.writes, {"connections": 2, "accounts": 2, "transactions": 3})

        # Modify one transaction, add one transaction, delete one transaction, and remove the first connection.
        updated = deepcopy(first)
        del updated["items"]["a" * 24]
        updated["items"][second_key]["cursor"] = "cursor-amex-2"
        del updated["items"][second_key]["transactions"]["amex-tx-2"]
        updated["items"][second_key]["transactions"]["amex-tx-1"]["amount"] = 45.0
        updated["items"][second_key]["transactions"]["amex-tx-3"] = {
            "transaction_id": "amex-tx-3",
            "account_id": "amex-1",
            "date": "2026-10-04",
            "amount": 12.25,
            "name": "Bakery",
            "merchant_name": "Tartine",
            "pending": False,
            "iso_currency_code": "USD",
        }
        self.db.save(updated)
        self.assertEqual(self.db.state(), updated)
        self.assertNotIn("a" * 24, self.store.tables["finance_connections"])
        self.assertNotIn(("a" * 24, "acct-1"), self.store.tables["finance_accounts"])
        self.assertNotIn((second_key, "amex-tx-2"), self.store.tables["finance_transactions"])
        # Only 1 connection changed, 0 accounts changed, 2 transactions changed/inserted.
        self.assertEqual(self.store.writes, {"connections": 3, "accounts": 2, "transactions": 5})

        # Empty accounts/transactions and empty items state are handled cleanly.
        empty_children = deepcopy(updated)
        empty_children["items"][second_key]["accounts"] = []
        empty_children["items"][second_key]["transactions"] = {}
        self.db.save(empty_children)
        self.assertEqual(self.db.state(), empty_children)
        self.assertEqual(self.store.tables["finance_accounts"], {})
        self.assertEqual(self.store.tables["finance_transactions"], {})

        empty_all = {"version": 1, "environment": "production", "items": {}, "pending": None}
        self.db.save(empty_all)
        self.assertEqual(self.db.state(), empty_all)
        self.assertEqual(self.store.tables["finance_connections"], {})

    def test_multiple_saves_inside_single_outer_transaction_reset_temp_tables(self):
        store = FakePostgresStore()
        cp = PostgresCheckpoint("postgres://localhost/atlas", connect=lambda _url: FakePostgresConnection(store))
        with cp as db:
            db.save(sample_state())
            second = sample_state()
            second["items"]["a" * 24]["transactions"]["tx-1"]["amount"] = 99.0
            db.save(second)
            cp.commit()
        self.assertEqual(store.tables["finance_transactions"][("a" * 24, "tx-1")]["amount"], Decimal("99.0"))

    def test_incremental_delta_sync_avoids_copying_unchanged_transactions(self):
        first = sample_state()
        key_a = "a" * 24
        key_b = "b" * 24
        first["items"][key_b] = deepcopy(first["items"][key_a])
        first["items"][key_b]["institution"] = "Amex"
        first["items"][key_b]["accounts"][0]["account_id"] = "amex-1"
        first["items"][key_b]["transactions"] = {
            "amex-1": {
                "transaction_id": "amex-1",
                "account_id": "amex-1",
                "date": "2026-10-02",
                "amount": 50.0,
                "name": "Market",
                "merchant_name": "Market",
                "pending": False,
                "iso_currency_code": "USD",
            }
        }
        self.db.save(first)
        self.store.copy_batches.clear()
        self.store.writes = {"connections": 0, "accounts": 0, "transactions": 0}

        # No transaction or account changes: only finance_connections.last_success updates.
        unchanged = deepcopy(first["items"][key_a])
        unchanged["last_success"] = "2026-10-02T00:00:00+00:00"
        delta_noop = diff_connection_delta(first["items"][key_a], unchanged)
        self.assertEqual(delta_noop.added_or_modified_txs, {})
        self.assertEqual(delta_noop.removed_tx_ids, ())
        self.assertFalse(delta_noop.accounts_changed)
        self.db.save_deltas({key_a: delta_noop})
        self.assertEqual(self.store.copy_batches, [])
        self.assertEqual(self.store.writes, {"connections": 1, "accounts": 0, "transactions": 0})
        self.assertEqual(self.store.tables["finance_connections"][key_a]["last_success"], "2026-10-02T00:00:00+00:00")

        # Small transaction delta (modify tx-1, add tx-2, delete none) upserts only changed rows without COPY.
        updated_a = deepcopy(unchanged)
        updated_a["transactions"]["tx-1"]["amount"] = 21.0
        updated_a["transactions"]["tx-2"] = {
            "transaction_id": "tx-2",
            "account_id": "acct-1",
            "date": "2026-10-03",
            "amount": 9.99,
            "name": "Tea",
            "merchant_name": "Tea House",
            "pending": False,
            "iso_currency_code": "USD",
        }
        self.db.save_deltas({key_a: diff_connection_delta(unchanged, updated_a)})
        self.assertEqual(self.store.copy_batches, [])
        self.assertEqual(self.store.writes, {"connections": 1, "accounts": 0, "transactions": 2})
        self.assertIn((key_b, "amex-1"), self.store.tables["finance_transactions"])

        # Removing one transaction deletes only that ID while leaving others intact.
        removed_a = deepcopy(updated_a)
        del removed_a["transactions"]["tx-1"]
        self.db.save_delta(key_a, removed_a, added_or_modified_txs={}, removed_tx_ids=["tx-1"], accounts_changed=False)
        self.assertEqual(self.store.copy_batches, [])
        self.assertNotIn((key_a, "tx-1"), self.store.tables["finance_transactions"])
        self.assertIn((key_a, "tx-2"), self.store.tables["finance_transactions"])
        self.assertIn((key_b, "amex-1"), self.store.tables["finance_transactions"])

        # synchronize() against PostgresDatabase uses save_deltas (zero COPY batches on 0-row sync).
        class Secrets:
            def get_secret(self, name):
                return SimpleNamespace(value="tok")

        class Client:
            def call(self, endpoint, **kwargs):
                if endpoint == "/accounts/get":
                    return {"accounts": removed_a["accounts"]}
                return {"added": [], "modified": [], "removed": [], "next_cursor": "cursor-2", "has_more": False}

        self.store.copy_batches.clear()
        self.store.writes = {"connections": 0, "accounts": 0, "transactions": 0}
        self.assertTrue(synchronize(self.db, Client(), Secrets(), connection_keys={key_a}))
        self.assertEqual(self.store.copy_batches, [])
        self.assertEqual(self.store.writes["connections"], 1)
        self.assertEqual(self.store.writes["transactions"], 0)
        self.assertEqual(self.db.state()["items"][key_a]["cursor"], "cursor-2")

        # Large delta (> DELTA_COPY_THRESHOLD) uses COPY upsert without deleting other connections' rows.
        bulk_txs = {
            f"bulk-{i}": {
                "transaction_id": f"bulk-{i}",
                "account_id": "acct-1",
                "date": "2026-10-04",
                "amount": float(i),
                "name": f"Tx {i}",
                "merchant_name": None,
                "pending": False,
                "iso_currency_code": "USD",
            }
            for i in range(DELTA_COPY_THRESHOLD + 5)
        }
        self.db.save_delta(key_a, removed_a, added_or_modified_txs=bulk_txs, accounts_changed=False)
        self.assertEqual(self.store.copy_batches, [("tmp_finance_transactions", DELTA_COPY_THRESHOLD + 5)])
        self.assertIn((key_b, "amex-1"), self.store.tables["finance_transactions"])

    def test_postgres_pool_reuses_healthy_connections_and_discards_broken(self):
        store = FakePostgresStore()
        created: list[FakePostgresConnection] = []

        def factory(_url):
            conn = FakePostgresConnection(store)
            created.append(conn)
            return conn

        pool = PostgresPool("postgres://localhost/atlas", max_size=2, ping_after_seconds=0.0, connect=factory)
        c1 = pool.connect()
        c1.execute("SELECT 1")
        c1.close()
        self.assertEqual(len(created), 1)
        self.assertFalse(created[0].closed)

        # Second checkout reuses the same underlying connection and pings it.
        c2 = pool.connect()
        self.assertIs(c2._conn, created[0])
        c2.close()
        self.assertEqual(len(created), 1)

        # Broken connection is discarded instead of returned to pool.
        c3 = pool.connect()
        c3._broken = True
        c3.close()
        self.assertTrue(created[0].closed)

        c4 = pool.connect()
        self.assertEqual(len(created), 2)
        c4.close()
        pool.close_all()
        self.assertTrue(created[1].closed)

    def test_checkpoint_lock_retry_commit_and_rollback(self):
        store = FakePostgresStore()
        connect = lambda _url: FakePostgresConnection(store)

        # Busy lock waits and retries the same number of times as Checkpoint.
        store.locked = True
        slept: list[float] = []
        with self.assertRaises(CheckpointBusyError):
            PostgresCheckpoint("postgres://localhost/atlas", wait_seconds=30, sleep=slept.append, connect=connect).__enter__()
        self.assertEqual(slept, [15, 15])
        self.assertEqual(store.statements.count("SELECT pg_try_advisory_xact_lock(%s)"), 3)

        # Uncommitted changes roll back and release the advisory lock on error.
        store.locked = False
        cp = PostgresCheckpoint("postgres://localhost/atlas", connect=connect)
        with self.assertRaises(RuntimeError):
            with cp as db:
                self.assertTrue(store.locked)
                db.put_inputs({"baseline": {"date": "2026-10-01"}})
                raise RuntimeError("boom")
        self.assertFalse(store.locked)
        self.assertNotIn("inputs", store.tables["finance_metadata"])

        # Committed changes persist and release the advisory lock.
        cp2 = PostgresCheckpoint("postgres://localhost/atlas", connect=connect)
        with cp2 as db:
            db.put_inputs({"baseline": {"date": "2026-10-02"}})
            cp2.commit()
        self.assertFalse(store.locked)
        self.assertEqual(store.tables["finance_metadata"]["inputs"]["baseline"]["date"], "2026-10-02")

    def test_auto_migration_from_sqlite_blob_is_complete_and_idempotent(self):
        store = FakePostgresStore()
        connect = lambda _url: FakePostgresConnection(store)
        with tempfile.TemporaryDirectory() as folder:
            sqlite_path = Path(folder) / "finance.sqlite"
            sqlite_db = Database(sqlite_path)
            sqlite_db.put_inputs({"baseline": {"date": "2026-10-01"}})
            sqlite_db.put_edits({"version": 1, "records": {"tx-1": {"category": "Food"}}, "merchants": {}})
            sqlite_db.put_activity({"version": 1, "receipts": ["req-1"], "failures": []})
            sqlite_db.put_manual_balances({"version": 1, "accounts": {"m1": {"balance_cents": 500}}})
            sqlite_db.put_net_worth_history({"version": 1, "points": [{"date": "2026-10-01", "net_worth_cents": 1000}]})
            sqlite_db.put_net_worth_backfill({"version": 1, "points": [{"date": "2025-01-01", "net_worth_cents": 500}]})
            sqlite_db.save(sample_state())
            sqlite_bytes = sqlite_path.read_bytes()

        downloads = []

        class FakeBlob:
            def download_blob(self):
                downloads.append(1)
                return SimpleNamespace(readinto=lambda handle: handle.write(sqlite_bytes))

        blob = FakeBlob()
        cp = PostgresCheckpoint(
            "postgres://localhost/atlas",
            connect=connect,
            migrator=lambda pg_db: migrate_blob_to_postgres(blob, pg_db),
        )
        with cp as db:
            self.assertEqual(db.inputs()["baseline"]["date"], "2026-10-01")
            self.assertEqual(db.edits()["records"]["tx-1"]["category"], "Food")
            self.assertEqual(db.activity()["receipts"], ["req-1"])
            self.assertEqual(db.manual_balances()["accounts"]["m1"]["balance_cents"], 500)
            self.assertEqual(db.net_worth_history()["points"][0]["net_worth_cents"], 1000)
            self.assertEqual(db.net_worth_backfill()["points"][0]["net_worth_cents"], 500)
            self.assertEqual(db.state(), sample_state())
            cp.commit()
        self.assertEqual(len(downloads), 1)

        # Second checkpoint sees 'inputs' already present and does not download SQLite again.
        cp2 = PostgresCheckpoint(
            "postgres://localhost/atlas",
            connect=connect,
            migrator=lambda pg_db: migrate_blob_to_postgres(blob, pg_db),
        )
        with cp2 as db:
            self.assertEqual(db.inputs()["baseline"]["date"], "2026-10-01")
            cp2.commit()
        self.assertEqual(len(downloads), 1)

    def test_postgres_publication_splits_review_and_writes_link(self):
        store = FakePostgresStore()
        pub = PostgresPublication("postgres://localhost/atlas", connect=lambda _url: FakePostgresConnection(store))
        self.assertIsNone(pub.read())
        self.assertIsNone(pub.read_review())
        self.assertIsNone(pub.read_link())

        pub.write({"version": 2, "generated_at": "2026-10-01T00:00:00Z", "review": {"transactions": [{"id": "tx-1"}]}})
        self.assertEqual(pub.read(), {"version": 2, "generated_at": "2026-10-01T00:00:00Z"})
        self.assertEqual(pub.read_review(), {"transactions": [{"id": "tx-1"}]})
        first_version = store.tables["finance_publications"]["finance"]["version"]

        pub.write({"version": 2, "generated_at": "2026-10-01T01:00:00Z"})
        self.assertNotEqual(store.tables["finance_publications"]["finance"]["version"], first_version)

        report = link_reporter(None, "transactions", pub)
        report(status="ready", url="https://secure.plaid.com/hl/test")
        link_doc = pub.read_link()
        self.assertEqual(link_doc["status"], "ready")
        self.assertEqual(link_doc["kind"], "transactions")
        self.assertEqual(link_doc["url"], "https://secure.plaid.com/hl/test")

    def test_read_postgres_connection_skips_writer_lock_and_falls_back_before_seeding(self):
        store = FakePostgresStore()
        connect = lambda _url: FakePostgresConnection(store)
        key = "a" * 24

        # Unseeded Postgres reports seeded=False.
        seeded, item = read_postgres_connection("postgres://localhost/atlas", key, connect=connect)
        self.assertFalse(seeded)
        self.assertIsNone(item)

        # Once seeded, reads directly from finance_connections even while writer lock is held.
        conn = FakePostgresConnection(store)
        ensure_schema(conn)
        db = PostgresDatabase(conn)
        db.put_inputs({"baseline": {}})
        db.save(sample_state())
        store.locked = True

        seeded, item = read_postgres_connection("postgres://localhost/atlas", key, connect=connect)
        self.assertTrue(seeded)
        self.assertEqual(item["institution"], "Chase")

        # Missing connection in seeded Postgres does not fall back to Blob.
        with patch.dict(os.environ, {"DATABASE_URL": "postgres://localhost/atlas"}, clear=False), \
                patch("portal.worker.read_postgres_connection", return_value=(True, None)), \
                patch("portal.worker.saved_connection", side_effect=AssertionError("must not fall back once seeded")):
            from analyze import DataError
            with self.assertRaisesRegex(DataError, "no longer exists"):
                lookup_connection(SimpleNamespace(get_blob_client=lambda *_: None), "b" * 24)

    def test_migrate_finance_subcommand_migrates_and_publishes_without_plaid(self):
        store = FakePostgresStore()
        connect = lambda _url: FakePostgresConnection(store)

        with tempfile.TemporaryDirectory() as folder:
            sqlite_path = Path(folder) / "finance.sqlite"
            sqlite_db = Database(sqlite_path)
            sqlite_db.put_inputs({"baseline": {"date": "2026-10-01"}})
            sqlite_db.save(sample_state())
            sqlite_bytes = sqlite_path.read_bytes()

        class FakeBlob:
            def download_blob(self):
                return SimpleNamespace(readinto=lambda handle: handle.write(sqlite_bytes))

        class FakeBlobs:
            def get_blob_client(self, container, name):
                assert (container, name) == ("finance-state", "finance.sqlite")
                return FakeBlob()

        def fake_publish(inputs, state, *_):
            return {
                "version": 2,
                "generated_at": "2026-10-01T00:00:00Z",
                "net_worth_history": {"version": 1, "points": []},
                "review": {"transactions": [], "activity": {"receipts": []}},
                "item_count": len(state["items"]),
            }

        with patch.dict(os.environ, {
            "DATABASE_URL": "postgres://localhost/atlas",
            "ATLAS_STORAGE_URL": "https://example.blob.core.windows.net",
        }, clear=False), \
                patch("portal.worker.credential", return_value=None), \
                patch("portal.worker.BlobServiceClient", return_value=FakeBlobs()), \
                patch("portal.postgres.connect_postgres", side_effect=connect), \
                patch("portal.worker.plaid_client", side_effect=AssertionError("migrate-finance must not call Plaid")), \
                patch("portal.worker.publish", side_effect=fake_publish):
            self.assertEqual(main(["migrate-finance"]), 0)

        self.assertEqual(store.tables["finance_metadata"]["inputs"]["baseline"]["date"], "2026-10-01")
        self.assertEqual(store.tables["finance_publications"]["finance"]["payload"]["item_count"], 1)
        self.assertEqual(store.tables["finance_publications"]["review"]["payload"]["transactions"], [])
        self.assertNotIn("net_worth_history", store.tables["finance_publications"]["finance"]["payload"])

        # Without DATABASE_URL, migrate-finance fails cleanly.
        env = dict(os.environ)
        env.pop("DATABASE_URL", None)
        with patch.dict(os.environ, env, clear=True), self.assertLogs(level="ERROR"):
            self.assertEqual(main(["migrate-finance"]), 1)


if __name__ == "__main__":
    unittest.main()
