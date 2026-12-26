"""Single-writer SQLite finance store, checkpointed as a private Azure blob."""

from contextlib import closing
from copy import deepcopy
import json
import os
from pathlib import Path
import sqlite3


def encoded(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":"))


class Database:
    def __init__(self, path: Path):
        if path.is_symlink():
            raise ValueError("Database cannot be a symlink")
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if not path.exists():
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            os.close(fd)
        os.chmod(path, 0o600)
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS connections (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS accounts (
                    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
                    id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(connection_id,id));
                CREATE TABLE IF NOT EXISTS transactions (
                    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
                    id TEXT NOT NULL, account_id TEXT NOT NULL, date TEXT NOT NULL,
                    pending INTEGER NOT NULL CHECK(pending IN (0,1)), payload TEXT NOT NULL,
                    PRIMARY KEY(connection_id,id));
                CREATE INDEX IF NOT EXISTS transaction_dates ON transactions(date,connection_id);
            """)
            version = db.execute("SELECT value FROM metadata WHERE key='schema_version'").fetchone()
            if version is not None and json.loads(version[0]) != 1:
                raise ValueError("Unsupported Atlas database version")
            db.execute("INSERT OR IGNORE INTO metadata VALUES ('schema_version','1')")

    def connect(self):
        db = sqlite3.connect(self.path)
        db.execute("PRAGMA foreign_keys=ON")
        return db

    def put_inputs(self, inputs: dict) -> None:
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('inputs',?)", (encoded(inputs),))

    def inputs(self) -> dict:
        with closing(self.connect()) as db:
            row = db.execute("SELECT value FROM metadata WHERE key='inputs'").fetchone()
        if row is None:
            raise ValueError("Finance baseline has not been imported")
        return json.loads(row[0])

    def edits(self) -> dict | None:
        with closing(self.connect()) as db:
            row = db.execute("SELECT value FROM metadata WHERE key='category_edits'").fetchone()
        return None if row is None else json.loads(row[0])

    def put_edits(self, edits: dict) -> None:
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('category_edits',?)", (encoded(edits),))

    def activity(self) -> dict | None:
        with closing(self.connect()) as db:
            row = db.execute("SELECT value FROM metadata WHERE key='activity'").fetchone()
        return None if row is None else json.loads(row[0])

    def put_activity(self, activity: dict) -> None:
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('activity',?)", (encoded(activity),))

    def manual_balances(self) -> dict | None:
        with closing(self.connect()) as db:
            row = db.execute("SELECT value FROM metadata WHERE key='manual_balances'").fetchone()
        return None if row is None else json.loads(row[0])

    def put_manual_balances(self, balances: dict) -> None:
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('manual_balances',?)", (encoded(balances),))

    def net_worth_history(self) -> dict | None:
        with closing(self.connect()) as db:
            row = db.execute("SELECT value FROM metadata WHERE key='net_worth_history'").fetchone()
        return None if row is None else json.loads(row[0])

    def put_net_worth_history(self, history: dict) -> None:
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('net_worth_history',?)", (encoded(history),))

    def net_worth_backfill(self) -> dict | None:
        with closing(self.connect()) as db:
            row = db.execute("SELECT value FROM metadata WHERE key='net_worth_backfill'").fetchone()
        return None if row is None else json.loads(row[0])

    def put_net_worth_backfill(self, backfill: dict) -> None:
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('net_worth_backfill',?)", (encoded(backfill),))

    def save(self, state: dict) -> None:
        if state.get("environment") != "production":
            raise ValueError("Hosted finance accepts Production only")
        with closing(self.connect()) as db, db:
            # State, cursors, account records and transaction changes commit as one unit.
            db.execute("DELETE FROM connections")
            for key, original in state["items"].items():
                item = deepcopy(original)
                accounts = item.pop("accounts")
                transactions = item.pop("transactions", {})
                db.execute("INSERT INTO connections VALUES (?,?)", (key, encoded(item)))
                for account in accounts:
                    db.execute("INSERT INTO accounts VALUES (?,?,?)",
                               (key, account["account_id"], encoded(account)))
                for identity, row in transactions.items():
                    db.execute("INSERT INTO transactions VALUES (?,?,?,?,?,?)",
                               (key, identity, row["account_id"], row["date"], int(row["pending"]), encoded(row)))

    def state(self) -> dict:
        with closing(self.connect()) as db:
            items = {key: json.loads(payload) for key, payload in db.execute("SELECT id,payload FROM connections ORDER BY id")}
            for key, item in items.items():
                item["accounts"] = [json.loads(row[0]) for row in db.execute(
                    "SELECT payload FROM accounts WHERE connection_id=? ORDER BY id", (key,))]
                item["transactions"] = {identity: json.loads(payload) for identity, payload in db.execute(
                    "SELECT id,payload FROM transactions WHERE connection_id=?", (key,))}
        return {"version": 1, "environment": "production", "items": items, "pending": None}
