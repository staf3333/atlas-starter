from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest

from portal.database import Database
from portal.storage import LocalPublication, azure_url
from portal.worker import synchronize


def state():
    return {"version": 1, "environment": "production", "items": {
        "example": {"institution": "Synthetic", "products": ["transactions"],
                    "accounts": [{"account_id": "account", "name": "Checking",
                                  "type": "depository", "subtype": "checking",
                                  "balances": {"current": 10, "iso_currency_code": "USD"}}],
                    "cursor": "original",
                    "transactions": {"one": {"transaction_id": "one", "account_id": "account",
                                              "date": "2026-10-01", "pending": False, "amount": 1,
                                              "name": "Synthetic", "iso_currency_code": "USD"}},
                    "last_success": "2026-10-01T00:00:00+00:00"}}}


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = Database(self.root / "finance.sqlite")

    def test_review_catalog_keeps_unused_categories_and_saved_subcategories(self):
        from portal.finance import review_data
        edits = {"version": 1, "records": {"old": {"category": "Food / Coffee", "type": "spending"}},
                 "merchants": {}}
        review = review_data([], edits)
        self.assertIn("Education", review["categories"])
        self.assertIn("Food / Coffee", review["categories"])
        food = next(g for g in review["category_groups"] if g["name"] == "Food")
        self.assertIn("Food / Coffee", food["categories"])

    def test_structured_state_roundtrip_and_no_token_metadata(self):
        original = state()
        self.db.save(original)
        self.assertEqual(self.db.state()["items"], original["items"])
        self.assertEqual(self.db.path.stat().st_mode & 0o777, 0o600)
        self.db.put_inputs({"baseline": {"test": 1}})
        self.assertEqual(self.db.inputs()["baseline"]["test"], 1)
        with self.db.connect() as sql:
            self.assertEqual(sql.execute("SELECT date,pending FROM transactions").fetchone(), ("2026-10-01", 0))

    def test_atomic_cursor_and_records_on_failed_write(self):
        original = state()
        self.db.save(original)
        bad = deepcopy(original)
        bad["items"]["example"]["cursor"] = "new"
        del bad["items"]["example"]["transactions"]["one"]["account_id"]
        with self.assertRaises(KeyError):
            self.db.save(bad)
        self.assertEqual(self.db.state()["items"], original["items"])

    def test_modifications_and_removals_are_not_accumulated(self):
        original = state()
        self.db.save(original)
        original["items"]["example"]["transactions"] = {}
        original["items"]["example"]["cursor"] = "next"
        self.db.save(original)
        self.assertEqual(self.db.state()["items"]["example"]["transactions"], {})
        self.assertEqual(self.db.state()["items"]["example"]["cursor"], "next")

    def test_owner_activity_survives_replacement_and_database_reopen(self):
        from activity import empty
        activity = empty()
        activity["manuals"]["manual-a"] = {"description": "Synthetic purchase", "amount_cents": 290}
        activity["claims"]["claim-a"] = {"transaction": "manual-a", "amount_cents": 100, "payments": {"receipt": 50}}
        activity["receipts"] = ["request-a"]
        activity["failures"] = [{"request_id": "request-b", "error": "Invalid portion"}]
        self.db.put_activity(activity)
        self.db.save(state())
        replaced = state()
        replaced["items"]["example"]["transactions"] = {}
        self.db.save(replaced)
        self.assertEqual(Database(self.db.path).activity(), activity)

    def test_sandbox_and_missing_baseline_rejected(self):
        with self.assertRaises(ValueError):
            self.db.save({**state(), "environment": "sandbox"})
        with self.assertRaises(ValueError):
            self.db.inputs()

    def test_publication_is_private_and_replaceable(self):
        pub = LocalPublication(self.root / "published")
        self.assertIsNone(pub.read())
        pub.write({"version": 1})
        pub.write({"version": 2})
        self.assertEqual(pub.read(), {"version": 2})
        self.assertEqual((self.root / "published/finance.json").stat().st_mode & 0o777, 0o600)

    def test_worker_preserves_previous_data_and_marks_failure(self):
        from portal.finance import FINANCE
        from plaid_sync import PlaidError
        original = state()
        self.db.save(original)
        class Secrets:
            def get_secret(self, name):
                class Secret:
                    value = "synthetic-secret"
                return Secret()
        class Client:
            def call(self, *args, **kwargs):
                raise PlaidError("ITEM_LOGIN_REQUIRED")
        self.assertFalse(synchronize(self.db, Client(), Secrets()))
        item = self.db.state()["items"]["example"]
        self.assertEqual(item["cursor"], "original")
        self.assertEqual(item["transactions"], original["items"]["example"]["transactions"])
        self.assertEqual(item["error"], "ITEM_LOGIN_REQUIRED")
        self.assertEqual(item["last_success"], original["items"]["example"]["last_success"])

    def test_worker_success_updates_cursor_records_and_timestamp(self):
        self.db.save(state())
        class Secrets:
            def get_secret(self, name):
                class Secret:
                    value = "synthetic-secret"
                return Secret()
        class Client:
            def call(self, endpoint, **kwargs):
                if endpoint == "/accounts/get":
                    return {"accounts": state()["items"]["example"]["accounts"]}
                return {"added": [], "modified": [], "removed": [{"transaction_id": "one"}],
                        "next_cursor": "new", "has_more": False}
        self.assertTrue(synchronize(self.db, Client(), Secrets()))
        item = self.db.state()["items"]["example"]
        self.assertEqual(item["cursor"], "new")
        self.assertEqual(item["transactions"], {})
        self.assertIsNone(item["error"])
        self.assertGreater(datetime.fromisoformat(item["last_success"]), datetime(2026, 10, 1, tzinfo=timezone.utc))

    def test_worker_synchronizes_connections_in_parallel_and_isolates_failures(self):
        import threading
        from plaid_sync import PlaidError

        multi = {"version": 1, "environment": "production", "items": {}}
        for idx, key in enumerate(("bank_a", "bank_b", "bank_c", "bank_missing_secret")):
            multi["items"][key] = {
                "institution": f"Bank {idx}",
                "products": ["transactions"],
                "accounts": [{"account_id": f"acct-{key}", "name": "Checking",
                              "type": "depository", "subtype": "checking",
                              "balances": {"current": 100 + idx, "iso_currency_code": "USD"}}],
                "cursor": f"orig-{key}",
                "transactions": {f"tx-{key}": {"transaction_id": f"tx-{key}", "account_id": f"acct-{key}",
                                               "date": "2026-10-01", "pending": False, "amount": 5,
                                               "name": "Initial", "iso_currency_code": "USD"}},
                "last_success": "2026-10-01T00:00:00+00:00",
            }
        self.db.save(multi)

        # Barrier requires all 3 connections with tokens to enter client.call concurrently.
        barrier = threading.Barrier(3, timeout=5.0)

        class Secrets:
            def get_secret(self, name):
                if name.endswith("bank_missing_secret"):
                    class Empty:
                        value = ""
                    return Empty()
                key = name.removeprefix("plaid-production-item-")
                class Secret:
                    value = f"token-{key}"
                return Secret()

        class ParallelClient:
            def call(self, endpoint, **kwargs):
                token = kwargs["access_token"]
                key = token.removeprefix("token-")
                if endpoint == "/accounts/get":
                    barrier.wait()
                    if key == "bank_b":
                        raise PlaidError("ITEM_LOGIN_REQUIRED")
                    return {"accounts": multi["items"][key]["accounts"]}
                return {"added": [], "modified": [], "removed": [],
                        "next_cursor": f"next-{key}", "has_more": False}

        with self.assertLogs(level="ERROR"):
            self.assertFalse(synchronize(self.db, ParallelClient(), Secrets()))

        saved = self.db.state()["items"]
        self.assertEqual(saved["bank_a"]["cursor"], "next-bank_a")
        self.assertIsNone(saved["bank_a"]["error"])
        self.assertEqual(saved["bank_c"]["cursor"], "next-bank_c")
        self.assertIsNone(saved["bank_c"]["error"])
        self.assertEqual(saved["bank_b"]["cursor"], "orig-bank_b")
        self.assertEqual(saved["bank_b"]["error"], "ITEM_LOGIN_REQUIRED")
        self.assertIn("last_attempt", saved["bank_b"])
        self.assertEqual(saved["bank_missing_secret"]["cursor"], "orig-bank_missing_secret")
        self.assertIn("Missing access token", saved["bank_missing_secret"]["error"])


class WorkerActivityTests(unittest.TestCase):
    def test_publication_is_structured_and_embeds_the_same_review_snapshot(self):
        from unittest.mock import patch
        from portal.finance import publish
        from balance_sheet import snapshot_data
        from profile_inputs import profile_data
        from test_dashboard import SNAPSHOT, PROFILE
        snapshot = snapshot_data(SNAPSHOT, "2026-10-01")
        spending = {"as_of": "2026-10-01", "monthly": []}
        inputs = {"baseline": {"snapshot": snapshot, "spending": spending, "transactions": [],
                              "profile": profile_data(PROFILE), "stock": None, "payroll": None, "history": []},
                  "control_text": "", "mapping": {"accounts": []}, "manifest": {}}
        live = {"coverage": [], "manual_count": 1, "estimated_history": None}
        with patch("portal.finance.integrate_state", return_value=(snapshot, spending, [], live)):
            key = "a" * 24
            report = publish(inputs, {"items": {key: {**state()["items"]["example"], "item_id": "raw-plaid-item"}}})
        self.assertEqual(report["data"]["plaid"][0]["id"], key)
        self.assertNotIn("raw-plaid-item", json.dumps(report))
        self.assertEqual(report["version"], 2)
        self.assertNotIn("html", report)
        self.assertIs(report["data"]["review"], report["review"])
        self.assertEqual(report["data"]["snapshot"]["net_worth_cents"], snapshot["net_worth_cents"])
        self.assertIsNone(report["data"]["payroll"])
        self.assertEqual(report["data"]["generated_at"], report["generated_at"])

    def test_publish_builds_live_ytd_period_with_canonical_categories_and_reimbursements(self):
        from unittest.mock import patch
        from portal.finance import publish
        from balance_sheet import snapshot_data
        from profile_inputs import profile_data
        from flow_history import period as build_period
        from analyze import Transaction
        from datetime import date
        from test_dashboard import SNAPSHOT, PROFILE
        snapshot = snapshot_data(SNAPSHOT, "2026-10-15")
        base_tx = [
            Transaction(id="sep-pay", provider="SoFi", account="Checking", date=date(2026, 9, 15),
                        transaction_date=date(2026, 9, 15), posted_date=date(2026, 9, 15),
                        amount_cents=100000, description="EXAMPLE CORP PAYROLL", source="sofi.csv", source_row=1,
                        kind="income", category="Payroll take-home"),
            Transaction(id="sep-home", provider="Chase", account="Card", date=date(2026, 9, 20),
                        transaction_date=date(2026, 9, 20), posted_date=date(2026, 9, 20),
                        amount_cents=-20000, description="Home Depot", source="chase.csv", source_row=1,
                        kind="expense", category="Home"),
        ]
        matched = build_period(base_tx, 2026, 9)
        matched["sofi_invest"] = {"rows": [], "note": "Verified"}
        matched["fidelity"] = {"rows": [], "note": "Verified", "matched_bank_payouts": [], "unmatched_bank_payouts": []}
        matched["payroll_investments"] = None
        matched["loan_bill_match"] = None
        spending = {"as_of": "2026-10-15", "monthly": [
            {"month": "2026-09", "partial": False, "spending_cents": 20000},
            {"month": "2026-10", "partial": True, "spending_cents": 15000},
        ]}
        live_tx = [
            {"id": "oct-pay", "provider": "SoFi", "account": "Checking", "date": "2026-10-10",
             "transaction_date": "2026-10-10", "posted_date": "2026-10-10", "amount_cents": 80000,
             "description": "EXAMPLE CORP PAYROLL", "source": "Plaid Production", "source_row": 0,
             "date_basis": "Plaid posting date", "status": "posted", "source_type": "INCOME_WAGES",
             "source_category": "INCOME", "kind": "income", "category": "Payroll take-home",
             "confidence": "provider", "review_reason": "", "duplicate_of": None, "matched_to": None,
             "principal_cents": None, "interest_cents": None},
            {"id": "oct-home", "provider": "Chase", "account": "Card", "date": "2026-10-12",
             "transaction_date": "2026-10-12", "posted_date": "2026-10-12", "amount_cents": -15000,
             "description": "Hardware store", "source": "Plaid Production", "source_row": 0,
             "date_basis": "Plaid posting date", "status": "posted", "source_type": "HOME",
             "source_category": "HOME_IMPROVEMENT", "kind": "expense", "category": "Home",
             "confidence": "provider", "review_reason": "", "duplicate_of": None, "matched_to": None,
             "principal_cents": None, "interest_cents": None},
        ]
        inputs = {"baseline": {"snapshot": snapshot, "spending": spending, "transactions": [],
                              "profile": profile_data(PROFILE), "stock": None, "payroll": None, "history": [],
                              "history_flows": {"as_of": "2026-09-30", "periods": {"2026_matched": matched}, "coverage": []}},
                  "control_text": "", "mapping": {"accounts": []}, "manifest": {"canonical_source_files": []}}
        live = {"coverage": [], "manual_count": 0, "estimated_history": None}
        with patch("portal.finance.integrate_state", return_value=(snapshot, spending, live_tx, live)):
            report = publish(inputs, {"items": {}})
        periods = report["data"]["history_flows"]["periods"]
        self.assertIn("2026_ytd", periods)
        ytd = periods["2026_ytd"]
        self.assertEqual(ytd["end"], "2026-10-15")
        self.assertEqual(ytd["totals_cents"]["spending"], 35000)
        self.assertEqual(ytd["totals_cents"]["payroll_cash"], 180000)
        self.assertEqual(ytd["live"]["post_cutoff_payroll_cash_cents"], 80000)
        self.assertEqual(ytd["categories"], [{"name": "Housing", "value_cents": 35000}])

    def test_category_request_is_forwarded_to_worker(self):
        from unittest.mock import patch
        from portal.worker import main
        from base64 import urlsafe_b64encode
        changes = [{"id": "bank", "scope": "one",
                    "type": "spending", "category": "Food"}]
        payload = urlsafe_b64encode(json.dumps(changes).encode()).decode()
        with patch("portal.worker.run", return_value=0) as run:
            self.assertEqual(main(["classify", payload, "request-a"]), 0)
        run.assert_called_once_with(changes, request_id="request-a")

    def test_inbox_uses_editable_rows_and_actionable_activity(self):
        from portal.finance import review_inbox
        rows = [
            {"editable": True, "kind": "unknown_outflow", "category": "Other"},
            {"editable": True, "kind": "expense", "category": "Unclassified purchase"},
            {"editable": False, "kind": "unknown_outflow", "category": "Unclassified"},
            {"editable": True, "kind": "expense", "category": "Food"},
        ]
        activity = {"manuals": [{"matched": None, "candidates": []},
                               {"matched": "bank", "missing": True},
                               {"matched": None, "candidates": ["bank"]}],
                    "claims": [{"needs_review": True}, {"needs_review": False}]}
        self.assertEqual(review_inbox(rows, activity, 1),
                         {"categories": 2, "matches": 2, "claims": 1, "connections": 1, "total": 6})

    def test_only_fully_linked_valid_receipts_leave_the_category_inbox(self):
        from portal.finance import mark_repaid_receipts
        rows = [{"id": ident, "editable": True, "kind": "unknown_inflow",
                 "category": "Possible reimbursements", "amount_cents": 15400}
                for ident in ("full", "partial", "missing")]
        activity = {"claims": [{"transaction": "purchase-a", "needs_review": False, "payments": [
            {"id": "full", "amount_cents": 5400, "missing": False},
            {"id": "partial", "amount_cents": 10000, "missing": False},
            {"id": "missing", "amount_cents": 15400, "missing": True}]},
            {"transaction": "purchase-b", "needs_review": False, "payments": [{"id": "full", "amount_cents": 10000, "missing": False}]}]}
        mark_repaid_receipts(rows, activity)
        self.assertEqual(rows[0]["category"], "Reimbursements")
        self.assertFalse(rows[0]["editable"])
        self.assertEqual(rows[0]["amount_cents"], 15400)
        self.assertTrue(all(r["editable"] and r["category"] == "Possible reimbursements" for r in rows[1:]))
        self.assertEqual(rows[1]["unallocated_cents"], 5400)
        self.assertEqual(rows[1]["reimbursement_cents"], 10000)

    def test_systemic_failure_is_visible_to_the_request_without_claiming_it_was_not_saved(self):
        from portal.worker import mark_failed
        with tempfile.TemporaryDirectory() as folder:
            pub = LocalPublication(Path(folder))
            pub.write({"version": 1, "review": {"transactions": [{"id": "bank"}], "activity": {"receipts": []}}})
            mark_failed(pub, OSError("Synthetic failure"), {"request_id": "request-a"})
            review = pub.read_review()
            failure = review["activity"]["failures"][0]
            self.assertEqual(failure["request_id"], "request-a")
            self.assertIn("Could not confirm", failure["error"])
            self.assertEqual(review["transactions"], [{"id": "bank"}])

    def test_worker_persists_success_or_failure_before_publishing(self):
        from unittest.mock import patch
        from portal.worker import run
        from test_activity import row
        for amount, category, expected in ((15400, None, 0), (20000, None, 1),
                                          (None, "Food", 0), (None, "", 1), (None, "retry", 0)):
            with self.subTest(amount=amount, category=category), tempfile.TemporaryDirectory() as folder:
                db = Database(Path(folder) / "finance.sqlite")
                db.save(state())
                db.put_inputs({"baseline": {"snapshot": {}, "spending": {}, "transactions": []},
                    "mapping": {"accounts": [{"provider": "Chase", "ledger_account": "Card"}]}, "manifest": {}})
                if category == "retry":
                    db.put_activity({"version": 1, "receipts": ["request-a"], "failures": []})
                    db.put_edits({"version": 1, "records": {"bank": {"category": "Already saved"}},
                                  "merchants": {}})
                events = []
                class Publication:
                    def write(self, report):
                        events.append("publish")
                class Checkpoint:
                    def __init__(self, *args, **kwargs):
                        pass
                    def __enter__(self):
                        return db
                    def commit(self):
                        events.append("checkpoint")
                    def __exit__(self, *args):
                        pass
                class Blobs:
                    def get_blob_client(self, *args):
                        return None
                def publish(*args):
                    return {"net_worth_history": {}}
                action = {"op": "claim", "id": "bank", "person": "Synthetic friend",
                    "amount_cents": amount, "request_id": "request-a"}
                changes = [{"id": "bank", "scope": "one", "type": "spending", "category": category}]
                with patch("portal.worker.services", return_value=(Blobs(), None, Publication())), \
                        patch("portal.worker.Checkpoint", Checkpoint), \
                        patch("portal.worker.plaid_client", return_value=None), \
                        patch("portal.worker.synchronize", side_effect=AssertionError("Owner edits must not call Plaid")), \
                        patch("portal.worker.integrate_state", return_value=({}, {}, [row()], {})), \
                        patch("portal.worker.publish", side_effect=publish):
                    self.assertEqual(run(action=action) if category is None else
                                     run(changes=changes, request_id="request-a"), expected)
                self.assertEqual(events, ["checkpoint", "publish"])
                activity = db.activity()
                if expected == 0:
                    if category is None:
                        self.assertEqual(activity["claims"]["bank"]["amount_cents"], amount)
                    else:
                        self.assertEqual(db.edits()["records"]["bank"]["category"],
                                         "Already saved" if category == "retry" else category)
                    self.assertIn("request-a", activity["receipts"])
                else:
                    self.assertFalse(activity["claims"])
                    if category is not None:
                        self.assertFalse(db.edits())
                    self.assertEqual(activity["failures"][0]["request_id"], "request-a")


class LinkTests(unittest.TestCase):
    def client(self, sessions):
        calls = []
        class Client:
            def call(self, endpoint, **kwargs):
                calls.append((endpoint, kwargs))
                if endpoint == "/link/token/create":
                    return {"hosted_link_url": "https://secure.plaid.com/hl/synthetic",
                            "link_token": "link-synthetic", "expiration": "2026-10-01T23:00:00Z"}
                if endpoint == "/link/token/get":
                    return {"link_sessions": sessions.pop(0) if sessions else []}
                if endpoint == "/item/public_token/exchange":
                    return {"item_id": "item-synthetic", "access_token": "access-synthetic"}
                raise AssertionError(endpoint)
        return Client(), calls

    def test_link_publishes_url_then_stores_only_exchanged_token(self):
        from portal.worker import add_connection
        added = [{"results": {"item_add_results": [
            {"public_token": "public-synthetic", "institution": {"name": "Synthetic Bank"}}]}}]
        client, calls = self.client([[], added])
        statuses, stored = [], {}
        class Secrets:
            def set_secret(self, name, value):
                stored[name] = value
        key, item = add_connection(client, Secrets(), ["transactions"], lambda **f: statuses.append(f),
                                   sleep=lambda _: None)
        self.assertEqual(statuses[0]["url"], "https://secure.plaid.com/hl/synthetic")
        self.assertEqual(statuses[-1], {"status": "saving", "url": None})
        self.assertEqual(stored, {"plaid-production-item-" + key: "access-synthetic"})
        self.assertEqual((item["institution"], item["products"], item["accounts"]),
                         ("Synthetic Bank", ["transactions"], []))
        self.assertEqual(calls[0][1]["transactions"], {"days_requested": 730})

    def test_link_sends_plaid_back_only_to_atlas_connections(self):
        from portal.worker import await_link, return_url
        added = [{"results": {"item_add_results": [{"public_token": "p", "institution": {"name": "B"}}]}}]
        client, calls = self.client([added])
        back = "https://atlas.example/finance/connections"
        await_link(client, ["transactions"], lambda **_: None, sleep=lambda _: None, returns_to=back)
        self.assertEqual(calls[0][1]["hosted_link"], {"completion_redirect_uri": back})
        for bad in ("http://atlas.example/finance/connections", "https://atlas.example/elsewhere",
                    "https://atlas.example/finance/connections?x=1", "javascript:alert(1)"):
            with self.assertRaises(ValueError):
                return_url(bad)
        self.assertIsNone(return_url(None))

    def test_link_rejects_cancelled_sessions_and_unexpected_hosts(self):
        from portal.worker import await_link
        from analyze import DataError
        client, _ = self.client([[{"finished_at": "2026-10-01T20:00:00Z", "results": {}}]])
        with self.assertRaisesRegex(DataError, "closed"):
            await_link(client, ["investments"], lambda **_: None, sleep=lambda _: None)
        class Evil:
            def call(self, endpoint, **kwargs):
                return {"hosted_link_url": "https://evil.example/hl", "link_token": "x"}
        with self.assertRaisesRegex(DataError, "unexpected"):
            await_link(Evil(), ["transactions"], lambda **_: None, sleep=lambda _: None)

    def test_reconnect_outcome_reads_update_mode_sessions(self):
        from portal.worker import reconnect_outcome
        done = "2026-12-01T20:00:00Z"
        for session, expected in (
                ({"link_session_id": "s"}, None),
                ({"events": [{"event_name": "OPEN"}]}, None),
                ({"finished_at": done}, "completed"),
                ({"finished_at": done, "exit": None, "results": {"item_add_results": []},
                  "events": [{"event_name": "HANDOFF"}]}, "completed"),
                ({"finished_at": done, "results": {"item_add_results": [{"public_token": "p"}]}}, "completed"),
                ({"finished_at": done, "exit": {"error": None, "metadata": {"status": "requires_credentials"}}}, "exited"),
                ({"finished_at": done, "events": [{"event_name": "EXIT"}]}, "exited")):
            with self.subTest(session=session):
                self.assertEqual(reconnect_outcome(session), expected)

    KEY = "a" * 24
    OTHER = "b" * 24

    def run_reconnect(self, sessions, key=KEY, sync_error=None):
        """Drive reconnect() against a real SQLite checkpoint and in-memory Azure/Plaid fakes."""
        from types import SimpleNamespace
        from unittest.mock import patch
        from portal.worker import main
        client, calls = self.client(sessions)
        item = state()["items"]["example"]
        saved = {"version": 1, "environment": "production", "items": {
            self.KEY: {**deepcopy(item), "institution": "Discover", "error": "ITEM_LOGIN_REQUIRED"},
            self.OTHER: {**deepcopy(item), "institution": "Other Bank", "error": "KEEP_ME"}}}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "finance.sqlite"
            db = Database(path)
            db.save(saved)
            db.put_inputs({})
            before = path.read_bytes()
            blobs = {"finance.sqlite": before}
            statuses, written, synced, tokens = [], [], [], []
            class Blob:
                def __init__(self, name):
                    self.name = name
                def acquire_lease(self, **_):
                    return SimpleNamespace(release=lambda: None)
                def download_blob(self, **_):
                    return SimpleNamespace(readinto=lambda handle: handle.write(blobs[self.name]))
                def upload_blob(self, value, **_):
                    if self.name == "link.json":
                        statuses.append(json.loads(value))
                    else:
                        blobs[self.name] = value.read()
            def secret(name):
                tokens.append(name)
                return SimpleNamespace(value="access-existing")
            def sync(_, token, current):
                synced.append((token, current["institution"]))
                if sync_error:
                    raise sync_error
                return {**deepcopy(current), "error": None, "last_success": "2026-12-23T00:00:00+00:00"}
            with patch("portal.worker.services", return_value=(
                        SimpleNamespace(get_blob_client=lambda _, name: Blob(name)),
                        SimpleNamespace(get_secret=secret), SimpleNamespace(write=written.append))), \
                    patch("portal.worker.plaid_client", return_value=client), \
                    patch("portal.worker.sync_item", side_effect=sync), \
                    patch("portal.worker.publish", side_effect=lambda _, current, *__: {
                        "net_worth_history": {}, "items": current["items"]}), \
                    patch("portal.worker.time.sleep"), \
                    patch("portal.worker.await_reconnect.__defaults__", (lambda _: None, 3, None)):
                code = main(["reconnect", key, "https://atlas.example/finance?tab=connections"])
            path.write_bytes(blobs["finance.sqlite"])
            return SimpleNamespace(code=code, calls=calls, statuses=statuses, written=written, synced=synced,
                                   tokens=tokens, before=saved, items=Database(path).state()["items"],
                                   unchanged=blobs["finance.sqlite"] == before)

    def test_reconnect_repairs_the_existing_connection_in_place(self):
        exited = {"finished_at": "2026-12-01T20:00:00Z", "exit": {"error": None, "metadata": {}}}
        result = self.run_reconnect([[], [exited, {"finished_at": "2026-12-01T20:01:00Z"}]])
        self.assertEqual(result.code, 0)
        endpoint, payload = result.calls[0]
        self.assertEqual(endpoint, "/link/token/create")
        self.assertEqual(payload["access_token"], "access-existing")
        self.assertNotIn("products", payload)
        self.assertNotIn("transactions", payload)
        self.assertEqual(payload["hosted_link"],
                         {"completion_redirect_uri": "https://atlas.example/finance?tab=connections"})
        self.assertNotIn("/item/public_token/exchange", [name for name, _ in result.calls])
        self.assertEqual(result.tokens, ["plaid-production-item-" + self.KEY])
        self.assertEqual(result.synced, [("access-existing", "Discover")])
        self.assertEqual(set(result.items), {self.KEY, self.OTHER})
        self.assertIsNone(result.items[self.KEY]["error"])
        self.assertEqual(result.items[self.OTHER], result.before["items"][self.OTHER])
        self.assertEqual(len(result.written), 1)
        self.assertEqual([s["status"] for s in result.statuses], ["starting", "starting", "ready", "syncing", "done"])
        self.assertEqual({s["kind"] for s in result.statuses}, {"reconnect"})
        self.assertEqual(result.statuses[-1]["institution"], "Discover")
        self.assertIsNone(result.statuses[-1]["url"])
        self.assertNotIn("access-existing", json.dumps(result.statuses))

    def test_failed_reconnect_reports_clearly_and_leaves_state_untouched(self):
        from plaid_sync import PlaidError
        finished = {"finished_at": "2026-12-01T20:00:00Z"}
        for sessions, options, message in (
                ([[{**finished, "exit": {"error": None, "metadata": {}}}]], {}, "closed before"),
                ([], {}, "timed out"),
                ([[finished]], {"sync_error": PlaidError("ITEM_LOGIN_REQUIRED")}, "Discover still needs a sign-in"),
                ([[finished]], {"sync_error": PlaidError("INSTITUTION_DOWN")}, "sync failed: INSTITUTION_DOWN"),
                ([[finished]], {"key": "c" * 24}, "no longer exists")):
            with self.subTest(message=message), self.assertLogs(level="ERROR"):
                result = self.run_reconnect(sessions, **options)
                self.assertEqual(result.code, 1)
                self.assertEqual(result.statuses[-1]["status"], "failed")
                self.assertIn(message, result.statuses[-1]["error"])
                self.assertTrue(result.unchanged)
                self.assertEqual(result.written, [])

    def test_reconnect_rejects_malformed_connection_keys_before_any_access(self):
        from unittest.mock import patch
        from portal.worker import reconnect
        with patch("portal.worker.services", side_effect=AssertionError("must validate first")):
            for bad in ("", "a" * 23, "A" * 24, "a" * 24 + "\n", "../" + "a" * 21):
                with self.assertRaisesRegex(ValueError, "Invalid connection"):
                    reconnect(bad)
            with self.assertRaisesRegex(ValueError, "return URL"):
                reconnect(self.KEY, "https://atlas.example/finance?tab=settings")

    def test_busy_checkpoint_waits_then_gives_up_without_downloading(self):
        from azure.core.exceptions import ResourceExistsError
        from portal.worker import Checkpoint
        attempts = []
        class Blob:
            def acquire_lease(self, **_):
                attempts.append(1)
                raise ResourceExistsError("leased")
            def download_blob(self, **_):
                raise AssertionError("must not download without a lease")
        with self.assertRaises(ResourceExistsError):
            Checkpoint(Blob(), wait_seconds=30, sleep=lambda _: None).__enter__()
        self.assertEqual(len(attempts), 3)


class EndpointTests(unittest.TestCase):
    def test_only_expected_azure_service_endpoints(self):
        self.assertEqual(azure_url("https://example.blob.core.windows.net/", ".blob.core.windows.net"),
                         "https://example.blob.core.windows.net")
        for url in ("http://example.blob.core.windows.net", "https://example.org",
                    "https://token@example.blob.core.windows.net", "https://example.blob.core.windows.net?sig=secret",
                    "https://example.blob.core.windows.net/path"):
            with self.assertRaises(ValueError):
                azure_url(url, ".blob.core.windows.net")


if __name__ == "__main__":
    unittest.main()


class EditTests(unittest.TestCase):
    def test_classify_payload_roundtrip_and_rejections(self):
        import base64
        from portal.worker import decode_changes
        from analyze import DataError
        payload = base64.urlsafe_b64encode(json.dumps(
            [{"id": "a", "type": "spending", "category": "Café"}]).encode()).decode().rstrip("=")
        self.assertEqual(decode_changes(payload)[0]["category"], "Café")
        for bad in ("!!!", base64.urlsafe_b64encode(b"[]").decode(), "a" * 60001):
            with self.assertRaises(DataError):
                decode_changes(bad)

    def test_edits_persist_in_database_and_review_is_split(self):
        with tempfile.TemporaryDirectory() as folder:
            db = Database(Path(folder) / "f.sqlite")
            self.assertIsNone(db.edits())
            db.put_edits({"version": 1, "records": {}, "merchants": {}})
            self.assertEqual(db.edits()["version"], 1)
            pub = LocalPublication(Path(folder) / "published")
            pub.write({"version": 1, "review": {"version": 1, "transactions": []}})
            self.assertNotIn("review", pub.read())
            self.assertTrue((Path(folder) / "published/review.json").exists())


class SecretCacheAndWebhookRegistrationTests(unittest.TestCase):
    def test_cached_secret_client_caches_expires_invalidates_and_evicts_on_error(self):
        from portal.worker import CachedSecretClient
        from types import SimpleNamespace

        now = [1000.0]
        calls = []
        values = {"secret-a": "val-1", "secret-b": "val-2"}
        fail_next = [False]

        class RawClient:
            def get_secret(self, name):
                calls.append(("get", name))
                if fail_next[0]:
                    fail_next[0] = False
                    raise RuntimeError("vault-error")
                return SimpleNamespace(value=values[name])

            def set_secret(self, name, value):
                calls.append(("set", name))
                values[name] = value
                return SimpleNamespace(value=value)

        cached = CachedSecretClient(RawClient(), ttl_seconds=600.0, clock=lambda: now[0])
        self.assertEqual(cached.get_secret("secret-a").value, "val-1")
        self.assertEqual(cached.get_secret("secret-a").value, "val-1")
        self.assertEqual(calls, [("get", "secret-a")])

        # TTL expiration refreshes from Key Vault.
        now[0] += 601.0
        values["secret-a"] = "val-1-rotated"
        self.assertEqual(cached.get_secret("secret-a").value, "val-1-rotated")
        self.assertEqual(calls, [("get", "secret-a"), ("get", "secret-a")])

        # set_secret invalidates cached entry.
        cached.set_secret("secret-a", "val-1-new")
        self.assertEqual(cached.get_secret("secret-a").value, "val-1-new")
        self.assertEqual(calls[-2:], [("set", "secret-a"), ("get", "secret-a")])

        # Explicit invalidate(name) and invalidate().
        cached.get_secret("secret-b")
        cached.invalidate("secret-a")
        cached.get_secret("secret-a")
        cached.get_secret("secret-b")
        self.assertEqual(calls.count(("get", "secret-b")), 1)
        cached.invalidate()
        cached.get_secret("secret-b")
        self.assertEqual(calls.count(("get", "secret-b")), 2)

        # Error during fetch evicts stale entry and propagates.
        now[0] += 601.0
        fail_next[0] = True
        with self.assertRaises(RuntimeError):
            cached.get_secret("secret-b")
        self.assertEqual(cached.get_secret("secret-b").value, "val-2")

    def test_webhook_url_validation_and_await_link_includes_webhook(self):
        from unittest.mock import patch
        from portal.worker import await_link, webhook_url

        self.assertEqual(
            webhook_url("https://atlas.example/finance/webhook"),
            "https://atlas.example/finance/webhook",
        )
        self.assertIsNone(webhook_url(""))
        self.assertIsNone(webhook_url("   "))
        for bad in (
            "http://atlas.example/finance/webhook",
            "https://atlas.example/other",
            "https://atlas.example/finance/webhook?x=1",
            "https://user:pass@atlas.example/finance/webhook",
        ):
            with self.assertRaises(ValueError):
                webhook_url(bad)

        calls = []

        class Client:
            def call(self, endpoint, **kwargs):
                calls.append((endpoint, kwargs))
                if endpoint == "/link/token/create":
                    return {"hosted_link_url": "https://secure.plaid.com/hl/x", "link_token": "lt"}
                return {"link_sessions": [{"results": {"item_add_results": [{"public_token": "pt"}]}}]}

        with patch.dict("os.environ", {"ATLAS_WEBHOOK_URL": "https://atlas.example/finance/webhook"}):
            await_link(Client(), ["transactions"], lambda **_: None, sleep=lambda _: None)
        self.assertEqual(calls[0][1]["webhook"], "https://atlas.example/finance/webhook")

        calls.clear()
        with patch.dict("os.environ", {"ATLAS_WEBHOOK_URL": ""}, clear=False):
            await_link(Client(), ["transactions"], lambda **_: None, sleep=lambda _: None)
        self.assertNotIn("webhook", calls[0][1])

    def test_register_webhooks_updates_all_saved_items_and_reports_partial_failure(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from portal.worker import main, register_webhooks

        with tempfile.TemporaryDirectory() as folder:
            db = Database(Path(folder) / "finance.sqlite")
            multi = state()
            multi["items"]["second"] = deepcopy(multi["items"]["example"])
            db.save(multi)

            webhook_calls = []

            class Client:
                def call(self, endpoint, **kwargs):
                    webhook_calls.append((endpoint, kwargs))
                    if kwargs["access_token"] == "tok-second":
                        from plaid_sync import PlaidError
                        raise PlaidError("ITEM_LOGIN_REQUIRED")
                    return {"item": {"webhook": kwargs["webhook"]}}

            class Secrets:
                def get_secret(self, name):
                    return SimpleNamespace(value="tok-" + name.removeprefix("plaid-production-item-"))

            class FakeCheckpoint:
                def __enter__(self):
                    return db

                def __exit__(self, *_):
                    pass

            with patch.dict("os.environ", {"ATLAS_WEBHOOK_URL": "https://atlas.example/finance/webhook"}), \
                    patch("portal.worker.services", return_value=(None, Secrets(), None)), \
                    patch("portal.worker.plaid_client", return_value=Client()), \
                    patch("portal.worker.finance_checkpoint", return_value=FakeCheckpoint()), \
                    self.assertLogs(level="ERROR") as logs:
                code = register_webhooks()
            self.assertEqual(code, 1)
            self.assertEqual(len(webhook_calls), 2)
            self.assertTrue(all(ep == "/item/webhook/update" for ep, _ in webhook_calls))
            self.assertTrue(all(kw["webhook"] == "https://atlas.example/finance/webhook" for _, kw in webhook_calls))
            self.assertFalse(any("tok-" in line for line in logs.output))

            with patch("portal.worker.register_webhooks", return_value=0) as reg:
                self.assertEqual(main(["register-webhooks"]), 0)
            reg.assert_called_once_with()

    def test_targeted_connection_sync_only_fetches_requested_connection(self):
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as folder:
            db = Database(Path(folder) / "finance.sqlite")
            multi = state()
            key_a = "a" * 24
            key_b = "b" * 24
            multi["items"] = {
                key_a: deepcopy(multi["items"]["example"]),
                key_b: deepcopy(multi["items"]["example"]),
            }
            db.save(multi)
            seen = []

            class Secrets:
                def get_secret(self, name):
                    seen.append(name)
                    return SimpleNamespace(value="tok-" + name)

            class Client:
                def call(self, endpoint, **kwargs):
                    if endpoint == "/accounts/get":
                        return {"accounts": multi["items"][key_a]["accounts"]}
                    return {"added": [], "modified": [], "removed": [], "next_cursor": "c2", "has_more": False}

            self.assertTrue(synchronize(db, Client(), Secrets(), connection_keys={key_a}))
            self.assertEqual(seen, ["plaid-production-item-" + key_a])
            saved = db.state()["items"]
            self.assertEqual(saved[key_a]["cursor"], "c2")
            self.assertEqual(saved[key_b]["cursor"], "original")

            # Unknown connection key exits cleanly without calling Plaid.
            seen.clear()
            with self.assertLogs(level="WARNING"):
                self.assertTrue(synchronize(db, Client(), Secrets(), connection_keys={"f" * 24}))
            self.assertEqual(seen, [])
