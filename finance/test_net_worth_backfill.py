from datetime import date, timedelta
import unittest

import net_worth_backfill as backfill
from net_worth_backfill import ANCHOR, END, START


class WalkTests(unittest.TestCase):
    def test_walks_forward_and_undoes_backward(self):
        deltas = {ANCHOR: {"X": 99}, ANCHOR + timedelta(days=1): {"X": 2, "$": -10},
                  ANCHOR - timedelta(days=3): {"X": 5}}
        out = backfill.walk(ANCHOR, {"X": 10, "$": 50}, deltas)
        self.assertEqual(out[ANCHOR], {"X": 10, "$": 50})
        self.assertEqual(out[ANCHOR + timedelta(days=1)], {"X": 12, "$": 40})
        # The anchor already includes its own day's rows, so they are undone before it.
        self.assertEqual(out[ANCHOR - timedelta(days=1)]["X"], -89)
        self.assertEqual(out[ANCHOR - timedelta(days=3)]["X"], -89)
        self.assertEqual(out[ANCHOR - timedelta(days=4)]["X"], -94)
        self.assertEqual(len(out), (END - START).days + 1)


class BridgeTests(unittest.TestCase):
    def test_passes_through_observations_and_follows_proxy_between(self):
        proxy = {day: 100.0 for day in backfill.days()}
        middle = START + timedelta(days=10)
        proxy[middle] = 110.0
        a, b = START + timedelta(days=5), START + timedelta(days=15)
        out = backfill.bridged({a: 50.0, b: 50.0}, proxy)
        self.assertAlmostEqual(out[a], 50.0)
        self.assertAlmostEqual(out[b], 50.0)
        self.assertAlmostEqual(out[middle], 55.0)
        self.assertAlmostEqual(out[START], 50.0)
        self.assertAlmostEqual(out[END], 50.0)


class FidelityTests(unittest.TestCase):
    def test_rows_move_cash_shares_and_in_kind_deposits(self):
        statement = {"Individual": {"ending": 200_00, "holdings": {"VOO": (2.0, 100.0)}}}
        day = ANCHOR - timedelta(days=1)
        rows = [
            {"date": ANCHOR, "account": "Individual", "action": "YOU BOUGHT", "symbol": "VOO", "quantity": 1.0, "amount_cents": -100_00},
            {"date": ANCHOR, "account": "Individual", "action": "REINVESTMENT", "symbol": "SPAXX", "quantity": 5.0, "amount_cents": -5_00},
            {"date": day, "account": "Individual", "action": "ROLLOVER SHARES", "symbol": "VOO", "quantity": 1.0, "amount_cents": 0},
            {"date": day, "account": "Other", "action": "YOU BOUGHT", "symbol": "VOO", "quantity": 9.0, "amount_cents": -900_00},
        ]
        prices = {"VOO": {d: 100.0 for d in backfill.days()}}
        out = backfill.fidelity_personal(rows, statement, prices)["Individual"]
        self.assertEqual(out[ANCHOR], 200_00)
        # Before the anchor: the VOO buy is undone (cash back); the money-market move nets to zero.
        self.assertEqual(out[day], 200_00)
        # Before the rollover deposited a share, only the $100 cash remains.
        self.assertEqual(out[day - timedelta(days=1)], 100_00)

    def test_statement_parser_reads_values_and_wrapped_holdings(self):
        text = "\n".join([
            "Account # X-1", "NAME - INDIVIDUALHoldings",
            "Beginning Account Value $1,000.00 $800.00",
            "Ending Account Value $1,200.00",
            "Vanguard 500 (VOO) $100.00 2.000 $500.00 $1,000.00",
            "Fund USD (NEGG)", "$5.00 3.000 $10.00 $30.00 -",
            "Estimated Yield (EY) 1.00",
            "Account # X-2", "NAME - ROTH IRAAccount Summary",
            "Beginning Account Value $50.00 -",
            "Ending Account Value $60.00",
            "Fund (VOO) $1.00 9.000 $500.00 $4,500.00",
        ])
        out = backfill.personal_statement(text)
        self.assertEqual(out["Individual"]["begin_period"], 1_000_00)
        self.assertEqual(out["Individual"]["begin_ytd"], 800_00)
        self.assertEqual(out["Individual"]["ending"], 1_200_00)
        self.assertEqual(out["Individual"]["holdings"], {"VOO": (2.0, 500.0), "NEGG": (3.0, 10.0)})
        self.assertEqual(out["ROTH IRA"]["begin_ytd"], 0)
        self.assertEqual(out["ROTH IRA"]["holdings"], {})

    def test_schwab_statement_gives_three_checkpoints(self):
        text = ("Period covered: APRIL 1, 2026 TO JUNE 30, 2026 Prepared for: X\n"
                "Beginning Value $100.00 $90.00\nEnding Value $110.00 $110.00\n")
        self.assertEqual(backfill.schwab_statement(text),
                         {date(2026, 3, 31): 100_00, date(2025, 12, 31): 90_00, date(2026, 6, 30): 110_00})


if __name__ == "__main__":
    unittest.main()
