import unittest
from datetime import date

from net_worth_history import CASH, estimate, point, reconstruct, record, series


def snapshot(nw=10_000_00, cash=2_000_00, cards=500_00):
    debt = cards or 0
    return {"net_worth_cents": nw, "assets_cents": nw + debt, "liabilities_cents": debt,
            "buckets": [{"name": CASH, "value_cents": cash}, {"name": "Retirement", "value_cents": nw - cash + debt}],
            "card_balances_cents": cards}


def source(side, kind, account_id, rows, provider="Bank"):
    item = {"products": ["transactions"], "last_success": "2026-10-01T00:00:00Z",
            "transactions": {str(i): dict(row, account_id=account_id) for i, row in enumerate(rows)}}
    return ({"side": side, "provider": provider, "account": account_id}, item, {"account_id": account_id, "type": kind})


class EstimateTests(unittest.TestCase):
    def test_walks_cash_and_card_debt_backwards(self):
        sources = [
            source("assets", "depository", "chk", [
                {"date": "2026-10-01", "amount": 100.0, "iso_currency_code": "USD"},   # spent today
                {"date": "2026-09-29", "amount": -50.0, "iso_currency_code": "USD"},  # deposit
                {"date": "2026-09-30", "amount": 999.0, "iso_currency_code": "USD", "pending": True}]),
            source("liabilities", "credit", "card", [
                {"date": "2026-09-30", "amount": 20.0, "iso_currency_code": "USD"}])]
        result = estimate(snapshot(), sources, date(2026, 10, 1))
        self.assertEqual(result["start"], "2026-09-29")
        self.assertEqual(result["accounts"], 2)
        self.assertEqual(result["points"], [
            ["2026-09-29", 10_000_00 + 100_00 + 20_00, 2_000_00 + 100_00, 500_00 - 20_00],
            ["2026-09-30", 10_000_00 + 100_00, 2_000_00 + 100_00, 500_00]])

    def test_requires_synced_transaction_accounts(self):
        unsynced = source("assets", "depository", "chk", [{"date": "2026-09-01", "amount": 1.0, "iso_currency_code": "USD"}])
        unsynced[1]["last_success"] = None
        brokerage = source("assets", "investment", "inv", [{"date": "2026-09-01", "amount": 1.0, "iso_currency_code": "USD"}])
        self.assertIsNone(estimate(snapshot(), [unsynced, brokerage], date(2026, 10, 1)))

    def test_unknown_card_total_stays_unknown_and_late_accounts_are_named(self):
        sources = [source("assets", "depository", "a", [{"date": "2026-01-01", "amount": 1.0, "iso_currency_code": "USD"}]),
                   source("assets", "depository", "b", [{"date": "2026-08-01", "amount": 1.0, "iso_currency_code": "USD"}], "Other")]
        result = estimate(snapshot(cards=None), sources, date(2026, 10, 1))
        self.assertEqual(result["late_accounts"], ["Other / b from 2026-08-01"])
        self.assertTrue(all(row[3] is None for row in result["points"]))


class ReconstructTests(unittest.TestCase):
    def test_swaps_todays_backfilled_accounts_for_their_rebuilt_values(self):
        snapshot = {"assets": [{"provider": "Fidelity", "account": "Roth IRA", "value_cents": 500}],
                    "liabilities": [{"provider": "Loan Servicer", "account": "Loans", "value_cents": 200}]}
        backfill = {"generated_at": "now", "assets": [["Fidelity", "Roth IRA"]], "liabilities": [["Loan Servicer", "Loans"]],
                    "points": [["2026-01-01", 300, 250], ["2026-01-02", 400, 240], ["2025-01-01", 1, 1]]}
        estimated = {"points": [["2026-01-01", 1000, 0, 0], ["2026-01-02", 1100, 0, 0]]}
        out = reconstruct(backfill, snapshot, estimated)
        # 1000 - (500 - 200) + (300 - 250)
        self.assertEqual(out["points"], [["2026-01-01", 750], ["2026-01-02", 960]])
        self.assertEqual(out["start"], "2026-01-01")

    def test_missing_account_or_inputs_disable_reconstruction(self):
        snapshot = {"assets": [], "liabilities": []}
        backfill = {"generated_at": "now", "assets": [["Fidelity", "Roth IRA"]], "liabilities": [], "points": [["2026-01-01", 1, 0]]}
        self.assertIsNone(reconstruct(backfill, snapshot, {"points": [["2026-01-01", 1, 0, 0]]}))
        self.assertIsNone(reconstruct(None, snapshot, {"points": []}))


class RecordTests(unittest.TestCase):
    def test_complete_point_is_not_replaced_by_incomplete(self):
        good = point(snapshot(), "2026-10-01", True)
        worse = point(snapshot(nw=1), "2026-10-01", False)
        self.assertEqual(record({"2026-10-01": good}, worse)["2026-10-01"], good)
        better = point(snapshot(nw=2), "2026-10-01", True)
        self.assertEqual(record({"2026-10-01": good}, better)["2026-10-01"], better)

    def test_series_is_sorted_and_keeps_manual_snapshots(self):
        old = point(snapshot(), "2026-09-01", True)
        result = series({"2026-09-01": old}, point(snapshot(), "2026-10-01", True), None,
                        [{"date": "2026-08-01", "net_worth_cents": 5, "other": 1}])
        self.assertEqual([row["date"] for row in result["recorded"]], ["2026-09-01", "2026-10-01"])
        self.assertEqual(result["manual"], [{"date": "2026-08-01", "net_worth_cents": 5}])


if __name__ == "__main__":
    unittest.main()
