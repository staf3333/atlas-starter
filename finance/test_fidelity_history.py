import csv
import hashlib
import io
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from analyze import DataError
from fidelity_history import HEADER, activity, classify, period
from test_flow_history import transaction


class FidelityHistoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        path = self.root / "exports/rsu-summary-2026-09-30.json"
        path.parent.mkdir()
        path.write_text(json.dumps({"transactions": [
            {"date": "2025-05-15", "net_shares": "3.5"}]}))

    def row(self, day, action, amount, quantity="", account="Individual"):
        values = dict.fromkeys(HEADER, "")
        values.update({"Run Date": day, "Action": action, "Amount ($)": amount,
                       "Quantity": quantity, "Account": account})
        return [values[key] for key in HEADER]

    def inventory(self, rows):
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([])
        writer.writerow([])
        writer.writerow(HEADER)
        writer.writerows(rows)
        writer.writerow([])
        writer.writerow(["Important disclosures"])
        raw = output.getvalue().encode()
        path = self.root / "activity.csv"
        path.write_bytes(raw)
        return {"sources": [{"provider": "Fidelity", "file": "activity.csv",
                             "requested_start": "2025-01-01", "requested_end": "2025-12-31",
                             "row_count": len(rows), "sha256": hashlib.sha256(raw).hexdigest()}]}

    def test_hash_range_count_and_unrecognized_transaction_fail_closed(self):
        inventory = self.inventory([self.row("05/15/2025", "CONVERSION SHARES DEPOSITED EXAMPLE", "35.00", "3.5")])
        self.assertEqual(len(activity(self.root, inventory)), 1)
        inventory["sources"][0]["row_count"] = 2
        with self.assertRaisesRegex(DataError, "row count"):
            activity(self.root, inventory)
        inventory["sources"][0]["row_count"] = 1
        inventory["sources"][0]["requested_end"] = "2025-04-30"
        with self.assertRaisesRegex(DataError, "outside declared period"):
            activity(self.root, inventory)
        inventory["sources"][0]["requested_end"] = "2025-12-31"
        (self.root / "activity.csv").write_bytes(b"modified")
        with self.assertRaisesRegex(DataError, "hash changed"):
            activity(self.root, inventory)

    def test_separates_payroll_funded_espp_and_sales_from_bank_receipts(self):
        inventory = self.inventory([
            self.row("01/02/2025", "JOURNALED SPP PURCHASE CREDIT (Cash)", "100.00"),
            self.row("01/02/2025", "YOU BOUGHT ESPP EXAMPLE (Cash)", "-100.00", "1"),
            self.row("05/15/2025", "CONVERSION SHARES DEPOSITED EXAMPLE", "35.00", "3.5"),
            self.row("07/01/2025", "YOU SOLD EXAMPLE", "120.00", "-1"),
            self.row("07/02/2025", "Electronic Funds Transfer Paid (Cash)", "-120.00"),
        ])
        rows = activity(self.root, inventory)
        bank = [transaction("SoFi", "2025-07-03", 12000, "asset_funding")]
        result = period(self.root, rows, bank, 2025, 9)
        self.assertEqual(len(result["matched_bank_payouts"]), 1)
        self.assertFalse(result["unmatched_bank_payouts"])
        self.assertEqual(result["rows"][0]["value_cents"], 12000)
        self.assertEqual(result["rows"][2]["value_cents"], 10000)
        bad = dict(rows[1], amount_cents=-10100)
        with self.assertRaisesRegex(DataError, "ESPP purchase"):
            period(self.root, [rows[0], bad, *rows[2:]], bank, 2025, 9)
        with self.assertRaisesRegex(DataError, "RSU deposits"):
            period(self.root, [*rows[:2], dict(rows[2], shares=0), *rows[3:]], bank, 2025, 9)
        with self.assertRaisesRegex(DataError, "unexpected sign"):
            classify(dict(rows[3], amount_cents=-12000))

    def test_missing_or_ambiguous_bank_match_is_not_claimed(self):
        self.inventory([])
        (self.root / "exports/rsu-summary-2026-09-30.json").write_text('{"transactions":[]}')
        row = {"date": date(2025, 7, 2), "account": "Individual",
               "action": "Electronic Funds Transfer Paid (Cash)",
               "amount_cents": -12000, "shares": 0}
        bank = [transaction("SoFi", "2025-07-03", 12000, "asset_funding")]
        self.assertEqual(period(self.root, [row], [], 2025, 9)["unmatched_bank_payouts"][0]["bank_candidates"], 0)
        self.assertEqual(period(self.root, [row], bank * 2, 2025, 9)["unmatched_bank_payouts"][0]["bank_candidates"], 2)

    def test_bank_receipt_can_precede_run_date_but_is_used_only_once(self):
        (self.root / "exports/rsu-summary-2026-09-30.json").write_text('{"transactions":[]}')
        payout = {"date": date(2025, 10, 6), "account": "Individual",
                  "action": "Electronic Funds Transfer Paid (Cash)",
                  "amount_cents": -699983, "shares": 0}
        bank = [transaction("SoFi", "2025-10-03", 699983, "asset_funding")]
        result = period(self.root, [payout], bank, 2025, 12)
        self.assertEqual(result["matched_bank_payouts"][0]["bank_date"], "2025-10-03")
        self.assertFalse(result["unmatched_bank_payouts"])
        twice = period(self.root, [payout, payout], bank, 2025, 12)
        self.assertEqual(len(twice["matched_bank_payouts"]), 1)
        self.assertEqual(len(twice["unmatched_bank_payouts"]), 1)

    def test_second_original_is_verified_but_not_counted_twice(self):
        inventory = self.inventory([self.row("05/15/2025", "CONVERSION SHARES DEPOSITED EXAMPLE", "35.00", "3.5")])
        source = self.root / "activity.csv"
        alternate = self.root / "second.csv"
        alternate.write_bytes(source.read_bytes() + b"\n")
        duplicate = dict(inventory["sources"][0], file="second.csv",
                         sha256=hashlib.sha256(alternate.read_bytes()).hexdigest(),
                         integration_status="duplicate; excluded from totals")
        inventory["sources"].append(duplicate)
        self.assertEqual(len(activity(self.root, inventory)), 1)
        alternate.write_bytes(alternate.read_bytes().replace(b"35.00", b"36.00"))
        duplicate["sha256"] = hashlib.sha256(alternate.read_bytes()).hexdigest()
        with self.assertRaisesRegex(DataError, "Duplicate Fidelity export differs"):
            activity(self.root, inventory)


if __name__ == "__main__":
    unittest.main()
