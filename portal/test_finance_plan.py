from copy import deepcopy
from datetime import date, timedelta
import unittest

from analyze import DataError
from portal.finance_plan import FIELDS, apply, validate


def plan():
    return {"observed": date.today().isoformat(), "request_id": "plan-example",
            "inputs": dict(zip(FIELDS, (100000, 10000, 0, 20000, 30000, 15000)))}


class CashPlanTests(unittest.TestCase):
    def test_confirmed_inputs_save_unknowns_and_do_not_double_count_travel(self):
        value = plan()
        self.assertEqual(validate(value), value)
        control = {"planning_date": None, "readiness": {}, "travel": {"funded_cash_cents": None}}
        apply(control, value)
        self.assertEqual(control["readiness"]["headroom_cents"], 40000)
        self.assertEqual(control["readiness"]["travel_holdback_cents"], 30000)
        self.assertEqual(control["travel"]["funded_cash_cents"], None)
        value["inputs"]["Cash held"] = None
        apply(control, value)
        self.assertIsNone(control["readiness"]["headroom_cents"])
        self.assertIn("Cash held", control["readiness"]["missing"])

    def test_invalid_and_unsafe_estimates_fail_explicitly(self):
        for invalid in (-1, 1.5, True, 2**53):
            value = plan()
            value["inputs"]["Cash held"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(DataError):
                validate(value)
        value = plan()
        value["observed"] = (date.today() + timedelta(days=1)).isoformat()
        with self.assertRaises(DataError):
            validate(value)
        value = plan()
        del value["inputs"][FIELDS[0]]
        with self.assertRaises(DataError):
            validate(value)

    def test_plan_job_skips_imports_and_checkpoints_before_publication(self):
        from unittest.mock import patch
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from portal.database import Database
        from portal.test_portal import state
        from portal.worker import run
        with TemporaryDirectory() as folder:
            db = Database(Path(folder) / "finance.sqlite")
            db.save(state())
            original = {"baseline": {"marker": "original"}, "control_text": "Human source"}
            db.put_inputs(original)
            events = []
            class Checkpoint:
                def __init__(self, *args, **kwargs): pass
                def __enter__(self): return db
                def commit(self): events.append("checkpoint")
                def __exit__(self): pass
            class Blobs:
                def get_blob_client(self, *args): return None
            class Publication:
                def write(self, report): events.append("publication")
            with patch("portal.worker.services", return_value=(Blobs(), None, Publication())), \
                    patch("portal.worker.Checkpoint", Checkpoint), \
                    patch("portal.worker.publish", return_value={"net_worth_history": {}}), \
                    patch("portal.worker.synchronize", side_effect=AssertionError("Plans do not call Plaid")):
                self.assertEqual(run(plan=plan()), 0)
            self.assertEqual(events, ["checkpoint", "publication"])
            saved = db.inputs()
            self.assertEqual(saved["baseline"], original["baseline"])
            self.assertEqual(saved["control_text"], original["control_text"])
            self.assertEqual(saved["cash_plan"], plan())
            self.assertIn("plan-example", db.activity()["receipts"])
