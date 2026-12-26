import base64
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from analyze import DataError
from balance_sheet import balance_sheet
from profile_inputs import profile_data
from test_dashboard import PROFILE
from portal.database import Database
from portal.finance import publish
from portal.manual_balances import merge, validate, validate_target
from portal.worker import main as worker_main


def sample_snapshot(snapshot_date="2026-09-30"):
    assets = [
        {"provider": "Chase", "account": "Checking", "value_cents": 1000000,
         "bucket": "Bank / payment-app cash", "note": "Baseline checking"},
        {"provider": "Venmo", "account": "Cash balance", "value_cents": 25000,
         "bucket": "Bank / payment-app cash", "note": "Baseline Venmo"},
    ]
    liabilities = [
        {"provider": "Loan Servicer", "account": "Federal student loans", "value_cents": 1503255,
         "kind": "Student loans", "note": "Baseline Loan Servicer"},
    ]
    return balance_sheet(assets, liabilities, [], snapshot_date)


def sample_state(plaid_time="2026-12-21T12:00:00+00:00", with_servicer_loan=False):
    items = {
        "chase-item": {
            "institution": "Chase",
            "products": ["transactions"],
            "accounts": [{
                "account_id": "chk-1",
                "name": "Checking",
                "type": "depository",
                "subtype": "checking",
                "balances": {"current": 10000.00, "iso_currency_code": "USD"},
            }],
            "transactions": {},
            "last_success": plaid_time,
        }
    }
    if with_servicer_loan:
        items["servicer-item"] = {
            "institution": "Example Loan Servicer",
            "products": ["liabilities"],
            "accounts": [{
                "account_id": "loan-1",
                "name": "Federal student loans",
                "type": "loan",
                "subtype": "student",
                "balances": {"current": 14000.00, "iso_currency_code": "USD"},
            }],
            "transactions": {},
            "last_success": plaid_time,
        }
    return {"version": 1, "environment": "production", "items": items}


def sample_mapping():
    return {
        "version": 1,
        "accounts": [{
            "item": "chase-item",
            "account_id": "chk-1",
            "side": "assets",
            "provider": "Chase",
            "account": "Checking",
            "type": "depository",
            "subtype": "checking",
        }],
        "ignored": [],
    }


def sample_inputs(snapshot_date="2026-09-30"):
    snapshot = sample_snapshot(snapshot_date)
    spending = {
        "as_of": snapshot_date,
        "monthly": [],
        "review_groups": [],
        "limitations": [],
        "source_row_count": 0,
        "excluded_activity_count": 0,
        "mirrored_record_count": 0,
        "recurring_candidates": [],
    }
    return {
        "baseline": {
            "snapshot": snapshot,
            "spending": spending,
            "transactions": [],
            "consumption_kinds": ["expense", "refund", "reward_credit"],
            "bank_providers": ["Chase"],
            "profile": profile_data(PROFILE),
            "stock": None,
            "payroll": None,
            "history": [],
        },
        "control_text": "",
        "mapping": sample_mapping(),
        "manifest": {"canonical_source_files": [], "observed_on": snapshot_date},
    }


def loan_update(observed=None, value_cents=1453431, note="Principal $14,523.50 + $10.81 interest",
                  request_id="manual-loan-1"):
    return {
        "side": "liabilities",
        "provider": "Loan Servicer",
        "account": "Federal student loans",
        "value_cents": value_cents,
        "observed": date.today().isoformat() if observed is None else observed,
        "note": note,
        "request_id": request_id,
    }


class ManualBalanceValidationTests(unittest.TestCase):
    def test_validate_accepts_valid_update_and_sanitizes_note(self):
        today = date(2026, 12, 21)
        raw = loan_update(observed="2026-12-21", note="  Principal $14,523.50\n+ $10.81\tinterest  ")
        confirmed = validate(raw, today=today)
        self.assertEqual(confirmed["note"], "Principal $14,523.50 + $10.81 interest")
        self.assertEqual(confirmed["value_cents"], 1453431)
        no_note = loan_update(observed="2026-12-21", value_cents=0)
        del no_note["note"]
        self.assertEqual(validate(no_note, today=today)["note"], "")

    def test_validate_rejects_invalid_fields(self):
        today = date(2026, 12, 21)
        for bad_cents in (-1, 1.5, True, False, 2**53, None, "100"):
            payload = loan_update(observed="2026-12-21", value_cents=bad_cents)
            with self.subTest(value_cents=bad_cents), self.assertRaises(DataError):
                validate(payload, today=today)
        for bad_side in ("debt", "equity", "", None):
            payload = {**loan_update(observed="2026-12-21"), "side": bad_side}
            with self.subTest(side=bad_side), self.assertRaises(DataError):
                validate(payload, today=today)
        for bad_date in ("2026-12-22", "2026-02-30", "12/21/2026", ""):
            payload = loan_update(observed=bad_date)
            with self.subTest(observed=bad_date), self.assertRaises(DataError):
                validate(payload, today=today)
        with self.assertRaises(DataError):
            validate(loan_update(observed="2026-12-21", note="x" * 241), today=today)
        with self.assertRaises(DataError):
            validate(loan_update(observed="2026-12-21", note="bad\x00note"), today=today)
        for bad_req in ("", "has space", "a" * 81):
            with self.subTest(request_id=bad_req), self.assertRaises(DataError):
                validate(loan_update(observed="2026-12-21", request_id=bad_req), today=today)
        with self.assertRaises(DataError):
            validate({**loan_update(observed="2026-12-21"), "extra": True}, today=today)

    def test_validate_target_rejects_plaid_auto_mapped_and_unknown_accounts(self):
        today = date(2026, 12, 21)
        snapshot = sample_snapshot()
        mapping = sample_mapping()
        state = sample_state()
        # Explicitly Plaid-mapped asset is rejected.
        plaid_target = {
            "side": "assets", "provider": "Chase", "account": "Checking",
            "value_cents": 999999, "observed": "2026-12-21", "request_id": "req-plaid",
        }
        with self.assertRaises(DataError):
            validate_target(plaid_target, snapshot, mapping, state, today=today)
        # Auto-mapped Plaid loan is rejected.
        with self.assertRaises(DataError):
            validate_target(loan_update(observed="2026-12-21"), snapshot, mapping,
                            sample_state(with_servicer_loan=True), today=today)
        # Unknown account or wrong side is rejected.
        with self.assertRaises(DataError):
            validate_target({**loan_update(observed="2026-12-21"), "side": "assets"},
                            snapshot, mapping, state, today=today)
        with self.assertRaises(DataError):
            validate_target({**loan_update(observed="2026-12-21"), "provider": "Unknown Bank"},
                            snapshot, mapping, state, today=today)
        # Genuine manual account passes.
        confirmed = validate_target(loan_update(observed="2026-12-21"), snapshot, mapping, state, today=today)
        self.assertEqual(confirmed["value_cents"], 1453431)


class ManualBalancePublishAndWorkerTests(unittest.TestCase):
    def test_publish_recomputes_net_worth_liabilities_freshness_and_history(self):
        fixed_now = datetime(2026, 12, 21, 15, 0, tzinfo=timezone(timedelta(hours=-5)))
        inputs = sample_inputs()
        state = sample_state(plaid_time="2026-12-21T19:00:00+00:00")
        with patch("portal.finance.owner_now", return_value=fixed_now):
            before = publish(inputs, state)
            store = merge(None, validate(loan_update(observed="2026-12-21"), today=fixed_now.date()),
                          updated_at="2026-12-21T20:00:00+00:00")
            after = publish(inputs, state, manual_balances=store)

        self.assertEqual(before["data"]["snapshot"]["liabilities_cents"], 1503255)
        self.assertEqual(before["data"]["snapshot"]["student_loans_cents"], 1503255)
        self.assertEqual(after["data"]["snapshot"]["liabilities_cents"], 1453431)
        self.assertEqual(after["data"]["snapshot"]["student_loans_cents"], 1453431)
        self.assertEqual(
            after["data"]["snapshot"]["net_worth_cents"] - before["data"]["snapshot"]["net_worth_cents"],
            49824,
        )
        loan_cov = next(c for c in after["data"]["live"]["coverage"] if c["provider"] == "Loan Servicer")
        self.assertEqual(loan_cov["basis"], "Manual")
        self.assertEqual(loan_cov["fetched"], "2026-12-21")
        self.assertFalse(loan_cov["stale"])
        self.assertEqual(loan_cov["note"], "MANUAL / observed 2026-12-21; not synced. Principal $14,523.50 + $10.81 interest")
        self.assertEqual(after["data"]["manual_balances"]["latest_request_id"], "manual-loan-1")
        today_point = after["net_worth_history"]["2026-12-21"]
        self.assertEqual(today_point["net_worth_cents"], after["data"]["snapshot"]["net_worth_cents"])
        self.assertEqual(today_point["liabilities_cents"], 1453431)

        # Observation older than 30 days flips back to stale.
        old_store = merge(None, validate(loan_update(observed="2026-11-15", request_id="manual-old"),
                                         today=fixed_now.date()))
        with patch("portal.finance.owner_now", return_value=fixed_now):
            old_pub = publish(inputs, state, manual_balances=old_store)
        old_cov = next(c for c in old_pub["data"]["live"]["coverage"] if c["provider"] == "Loan Servicer")
        self.assertTrue(old_cov["stale"])

        # If Loan Servicer later connects via Plaid, Plaid wins and manual override is not applied.
        with patch("portal.finance.owner_now", return_value=fixed_now):
            plaid_wins = publish(inputs, sample_state(plaid_time="2026-12-21T19:00:00+00:00", with_servicer_loan=True),
                                 manual_balances=store)
        self.assertEqual(plaid_wins["data"]["snapshot"]["liabilities_cents"], 1400000)

    def test_worker_manual_balance_command_checkpoints_and_republishes_without_plaid(self):
        fixed_now = datetime(2026, 12, 21, 15, 0, tzinfo=timezone(timedelta(hours=-5)))
        with TemporaryDirectory() as folder:
            db = Database(Path(folder) / "finance.sqlite")
            db.save(sample_state(plaid_time="2026-12-21T19:00:00+00:00"))
            original_inputs = sample_inputs()
            db.put_inputs(original_inputs)
            events = []
            published_reports = []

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

            class Publication:
                def write(self, report):
                    events.append("publication")
                    published_reports.append(report)

            payload = loan_update(observed=date.today().isoformat(), request_id="worker-manual-1")
            encoded_payload = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
            with patch("portal.worker.services", return_value=(Blobs(), None, Publication())), \
                    patch("portal.worker.Checkpoint", Checkpoint), \
                    patch("portal.finance.owner_now", return_value=fixed_now), \
                    patch("portal.worker.synchronize", side_effect=AssertionError("Manual balances do not call Plaid")):
                self.assertEqual(worker_main(["manual-balance", encoded_payload]), 0)

            self.assertEqual(events, ["checkpoint", "publication"])
            self.assertEqual(db.inputs(), original_inputs)
            saved = db.manual_balances()
            self.assertEqual(saved["latest_request_id"], "worker-manual-1")
            self.assertIn("worker-manual-1", db.activity()["receipts"])
            self.assertEqual(published_reports[0]["data"]["snapshot"]["liabilities_cents"], 1453431)
            self.assertEqual(published_reports[0]["data"]["snapshot"]["net_worth_cents"], 1025000 - 1453431)

            # Rejecting a Plaid-mapped account records failure and does not persist override.
            bad_payload = {
                "side": "assets", "provider": "Chase", "account": "Checking",
                "value_cents": 12345, "observed": date.today().isoformat(), "request_id": "worker-plaid-reject",
            }
            encoded_bad = base64.urlsafe_b64encode(json.dumps(bad_payload).encode()).decode().rstrip("=")
            with patch("portal.worker.services", return_value=(Blobs(), None, Publication())), \
                    patch("portal.worker.Checkpoint", Checkpoint), \
                    patch("portal.finance.owner_now", return_value=fixed_now), \
                    patch("portal.worker.synchronize", side_effect=AssertionError("Manual balances do not call Plaid")):
                self.assertEqual(worker_main(["manual-balance", encoded_bad]), 1)

            failures = db.activity()["failures"]
            self.assertTrue(any(f["request_id"] == "worker-plaid-reject" for f in failures))
            self.assertEqual(db.manual_balances()["latest_request_id"], "worker-manual-1")


if __name__ == "__main__":
    unittest.main()
