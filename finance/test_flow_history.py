import hashlib
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from analyze import DataError, Transaction
from flow_history import extend_ytd, investment_period, loan_bill_matches, payroll_channels, period, read_entry, tax_lines


def transaction(provider, day, amount, kind, category="Unclassified", account="checking"):
    return Transaction(
        id=f"{provider}-{day}-{amount}", provider=provider, account=account,
        date=date.fromisoformat(day), transaction_date=date.fromisoformat(day),
        posted_date=None, amount_cents=amount, description="EXAMPLE",
        source="example.csv", source_row=1, kind=kind, category=category,
    )


class FlowPeriodTests(unittest.TestCase):
    def test_matched_period_never_imports_fourth_quarter_and_balances_cash(self):
        rows = [
            transaction("SoFi", "2025-01-15", 100000, "income", "Payroll take-home"),
            transaction("SoFi", "2025-01-16", -40000, "card_payment"),
            transaction("Chase", "2025-01-12", -30000, "expense", "Dining"),
            transaction("SoFi", "2025-01-17", -25000, "debt_service"),
            transaction("SoFi", "2025-01-18", 10000, "asset_funding"),
            transaction("SoFi", "2025-10-01", -990000, "expense"),
        ]
        result = period(rows, 2025, 9)
        totals = result["totals_cents"]
        self.assertEqual(totals["spending"], 30000)
        self.assertEqual(totals["card_spending"], 30000)
        self.assertEqual(totals["card_settlement"], 40000)
        self.assertEqual(totals["debt_service"], 25000)
        self.assertEqual(totals["asset_receipts"], 10000)
        self.assertEqual(result["bank_net_change_cents"], 45000)
        self.assertEqual(result["purchases"], [{
            "date": "2025-01-12", "category": "Dining", "amount_cents": 30000,
            "description": "EXAMPLE", "provider": "Chase", "account": "checking",
            "kind": "expense", "source": "example.csv", "source_row": 1,
            "confidence": "inferred",
        }])
        self.assertEqual(sum(row["amount_cents"] for row in result["purchases"]),
                         totals["spending"])
        self.assertEqual(sum(row["value_cents"] for row in result["bank_sources"]),
                         sum(row["value_cents"] for row in result["bank_uses"]))
        self.assertEqual(len(result["months"]), 9)
        self.assertEqual(period(rows, 2025, 12)["totals_cents"]["spending"], 1020000)

    def test_unresolved_cash_draw_not_called_spending_or_income(self):
        rows = [
            transaction("SoFi", "2026-03-01", 4000, "asset_funding"),
            transaction("SoFi", "2026-03-02", -5000, "unknown_outflow"),
            transaction("SoFi", "2026-03-03", -2000, "cash_withdrawal"),
        ]
        result = period(rows, 2026, 9)
        self.assertEqual(result["totals_cents"]["spending"], 0)
        self.assertEqual(result["unresolved_cents"], 7000)
        self.assertIn("Net draw on captured bank cash", [item["name"] for item in result["bank_sources"]])
        self.assertEqual(sum(item["value_cents"] for item in result["bank_sources"]),
                         sum(item["value_cents"] for item in result["bank_uses"]))

    def test_provider_reversal_is_not_second_purchase(self):
        rows = [transaction("Chase", "2025-01-01", -1200, "expense", "Dining"),
                transaction("Chase", "2025-01-02", 1200, "refund", "Dining")]
        result = period(rows, 2025, 9)
        self.assertEqual(result["totals_cents"]["spending"], 0)
        self.assertEqual([row["amount_cents"] for row in result["purchases"]], [-1200, 1200])
        self.assertEqual(sum(row["amount_cents"] for row in result["purchases"]),
                         result["totals_cents"]["spending"])
        self.assertEqual(period(rows, 2025, 12)["purchases"], result["purchases"])

    def test_hashed_source_rejects_modified_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "example.csv"
            raw = b"Date,Description,Type,Amount,Current balance,Status\n"
            source.write_bytes(raw)
            entry = {"file": "example.csv", "provider": "SoFi", "account_nickname": "checking",
                     "requested_start": "2025-01-01", "requested_end": "2025-12-31",
                     "date_basis": "Date", "row_count": 0, "sha256": hashlib.sha256(raw).hexdigest()}
            self.assertEqual(read_entry(root, entry), [])
            source.write_bytes(raw + b"2025-01-01,EXAMPLE,DIRECT_DEPOSIT,1.00,1.00,Posted\n")
            with self.assertRaisesRegex(DataError, "hash changed"):
                read_entry(root, entry)

    def test_investment_sales_are_not_wages_and_cancelled_orders_are_excluded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "investment.csv"
            raw = (b"Date,Description,Amount,Status,Source file,Source item\n"
                   b"2025-04-02,Dividend,1.05,Completed,original.json,1\n"
                   b"2025-04-03,NVDA market buy,-20.00,Canceled,original.json,2\n"
                   b"2025-12-01,NVDA market sell,50.00,Completed,original.json,3\n")
            source.write_bytes(raw)
            (root / "original.json").write_bytes(b"[]")
            manifest = {"sources": [{"provider": "SoFi Invest", "file": "investment.csv",
                                    "requested_start": "2025-01-01", "requested_end": "2025-12-31",
                                    "row_count": 3, "sha256": hashlib.sha256(raw).hexdigest(),
                                    "source_pages": [{"file": "original.json",
                                                      "sha256": hashlib.sha256(b"[]").hexdigest()}]}]}
            matched = investment_period(root, manifest, 2025, 9)
            self.assertEqual(matched["rows"], [{"name": "Dividend", "value_cents": 105, "count": 1}])
            annual = investment_period(root, manifest, 2025, 12)
            self.assertEqual(annual["rows"][-1]["value_cents"], 5000)

    def test_tax_lines_must_add_up_to_total_taxes(self):
        lines = [{"section": "taxes", "label": "Federal Income Tax", "ytd_cents": -700},
                 {"section": "taxes", "label": "Medicare Tax", "ytd_cents": -300},
                 {"section": "taxes", "label": "Total Taxes", "ytd_cents": -1000},
                 {"section": "retirement", "label": "401K Pre Tax", "ytd_cents": -500}]
        self.assertEqual(tax_lines(lines, 1000), [{"name": "Federal Income Tax", "value_cents": 700},
                                                  {"name": "Medicare Tax", "value_cents": 300}])
        with self.assertRaisesRegex(DataError, "do not add up"):
            tax_lines(lines, 1100)

    def test_rsu_payroll_channels_require_matching_gross_and_withholding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            exports = root / "exports"
            exports.mkdir()
            payroll = {"advice_date": "2026-09-30",
                       "retirement": {"ytd_cents": 3000}, "employee_hsa": {"ytd_cents": 1000},
                       "employer_401k_match": {"ytd_cents": 1500},
                       "employer_hsa_ytd_cents": 250, "espp_contributions": {"ytd_cents": 2000},
                       "gross_stock_awards_ytd_cents": 5000, "stock_award_tax_offset_ytd_cents": 1000}
            stock = {"as_of": "2026-09-30", "transactions": [
                {"date": "2026-08-20", "gross_cents": 5000, "withholding_cents": 1000,
                 "net_delivery_value_cents": 4000}]}
            pay_file = exports / "payroll-summary-2026-09-30.json"
            pay_file.write_text(json.dumps(payroll))
            (exports / "rsu-summary-2026-09-30.json").write_text(json.dumps(stock))
            result = payroll_channels(root, 2026, 9)
            self.assertEqual(result["rows"][-1]["value_cents"], 4000)
            payroll["gross_stock_awards_ytd_cents"] = 4900
            pay_file.write_text(json.dumps(payroll))
            with self.assertRaisesRegex(DataError, "do not reconcile"):
                payroll_channels(root, 2026, 9)

    def test_loan_last_payment_must_uniquely_match_bank_debit_and_source_hash(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            statement = root / "bill.pdf"
            statement.write_bytes(b"synthetic test fixture")
            evidence = root / "exports/history-2025-2026/loan-last-payments.json"
            evidence.parent.mkdir(parents=True)
            row = {"effective_date": "2025-03-02", "amount_cents": 4200,
                   "statement_file": "bill.pdf",
                   "statement_sha256": hashlib.sha256(statement.read_bytes()).hexdigest()}
            evidence.write_text(json.dumps({"version": 1, "observations": [row]}))
            debit = transaction("SoFi", "2025-03-04", -4200, "debt_service")
            self.assertEqual(loan_bill_matches(root, [debit], 2025, 9)["matched_bank_debits"], 1)
            row["amount_cents"] = 4300
            evidence.write_text(json.dumps({"version": 1, "observations": [row]}))
            with self.assertRaisesRegex(DataError, "missing or ambiguous"):
                loan_bill_matches(root, [debit], 2025, 9)
            row["amount_cents"] = 4200
            evidence.write_text(json.dumps({"version": 1, "observations": [row]}))
            statement.write_bytes(b"tampered")
            with self.assertRaisesRegex(DataError, "billing source changed"):
                loan_bill_matches(root, [debit], 2025, 9)

    def test_extend_ytd_combines_verified_history_with_live_post_cutoff_without_double_counting(self):
        verified_rows = [
            transaction("SoFi", "2026-09-15", 200000, "income", "Payroll take-home"),
            transaction("Chase", "2026-09-20", -50000, "expense", "Dining"),
            transaction("SoFi", "2026-09-25", -50000, "card_payment"),
        ]
        base = period(verified_rows, 2026, 9)
        base["sofi_invest"] = {"rows": [], "note": "Verified SoFi."}
        base["fidelity"] = {"rows": [], "note": "Verified Fidelity.", "matched_bank_payouts": [], "unmatched_bank_payouts": []}
        base["payroll_investments"] = {
            "date": "2026-09-30", "note": "Verified paystub.",
            "rows": [], "budget": {"gross": 300000, "salary": 300000, "bonus": 0, "taxes": 60000, "net": 200000,
                                   "rsu_gross": 0, "rsu_withholding": 0, "tax_lines": [{"name": "Federal Income Tax", "value_cents": 60000}]}
        }
        base["loan_bill_match"] = None
        history = {"as_of": "2026-09-30", "periods": {"2026_matched": base}, "coverage": ["Base note."]}
        live_rows = [
            # Pre-cutoff transaction that must NOT be double counted
            {"id": "dup-sep", "provider": "Chase", "account": "Card", "date": "2026-09-20",
             "amount_cents": -50000, "description": "Already in base", "kind": "expense", "category": "Dining",
             "status": "posted", "confidence": "user_confirmed", "duplicate_of": None},
            # Post-cutoff live Plaid transactions (including pending that must be ignored)
            {"id": "oct-pay", "provider": "SoFi", "account": "Checking", "date": "2026-10-15",
             "amount_cents": 150000, "description": "EXAMPLE CORP PAYROLL", "kind": "income", "category": "Payroll take-home",
             "status": "posted", "confidence": "user_confirmed", "duplicate_of": None},
            {"id": "oct-food", "provider": "Chase", "account": "Card", "date": "2026-10-18",
             "amount_cents": -25000, "description": "Groceries", "kind": "expense", "category": "Groceries",
             "status": "posted", "confidence": "user_confirmed", "duplicate_of": None},
            {"id": "oct-reimb", "provider": "Chase", "account": "Card", "date": "2026-10-18",
             "amount_cents": -10000, "description": "Reimbursed split", "kind": "internal_transfer", "category": "Reimbursements",
             "status": "posted", "confidence": "user_confirmed", "duplicate_of": None},
            {"id": "nov-pend", "provider": "Chase", "account": "Card", "date": "2026-11-05",
             "amount_cents": -99999, "description": "Pending charge", "kind": "expense", "category": "Dining",
             "status": "pending", "confidence": "provider", "duplicate_of": None},
            {"id": "nov-loan", "provider": "SoFi", "account": "Checking", "date": "2026-11-10",
             "amount_cents": -30000, "description": "Loan Servicer", "kind": "debt_service", "category": "Loan payments",
             "status": "posted", "confidence": "provider", "duplicate_of": None},
        ]
        spending = {"as_of": "2026-11-15", "monthly": [
            {"month": "2026-10", "partial": False},
            {"month": "2026-11", "partial": True},
        ]}
        extend_ytd(history, live_rows, spending)
        self.assertEqual(list(history["periods"].keys())[0], "2026_ytd")
        ytd = history["periods"]["2026_ytd"]
        self.assertEqual(ytd["end"], "2026-11-15")
        self.assertEqual(len(ytd["months"]), 11)
        self.assertFalse(ytd["months"][9]["partial"])
        self.assertTrue(ytd["months"][10]["partial"])
        self.assertEqual(ytd["totals_cents"]["spending"], 75000)
        self.assertEqual(ytd["totals_cents"]["payroll_cash"], 350000)
        self.assertEqual(ytd["totals_cents"]["debt_service"], 30000)
        self.assertEqual(ytd["live"]["verified_through"], "2026-09-30")
        self.assertEqual(ytd["live"]["post_cutoff_payroll_cash_cents"], 150000)
        self.assertEqual(ytd["live"]["post_cutoff_spending_cents"], 25000)
        self.assertEqual(sum(c["value_cents"] for c in ytd["categories"]), ytd["totals_cents"]["spending"])
        self.assertEqual(sum(p["amount_cents"] for p in ytd["purchases"]), ytd["totals_cents"]["spending"])
        self.assertEqual(sum(s["value_cents"] for s in ytd["bank_sources"]),
                         sum(u["value_cents"] for u in ytd["bank_uses"]))
        # Verified matched period remains untouched
        self.assertEqual(history["periods"]["2026_matched"]["totals_cents"]["spending"], 50000)

    def test_extend_ytd_across_new_year_retains_prior_year_live_period_and_adds_new_year(self):
        verified_rows = [
            transaction("SoFi", "2026-09-15", 200000, "income", "Payroll take-home"),
            transaction("Chase", "2026-09-20", -50000, "expense", "Dining"),
        ]
        base = period(verified_rows, 2026, 9)
        base["sofi_invest"] = {"rows": [], "note": "Verified"}
        base["fidelity"] = {"rows": [], "note": "Verified", "matched_bank_payouts": [], "unmatched_bank_payouts": []}
        base["payroll_investments"] = {
            "date": "2026-09-30", "note": "Verified paystub.", "rows": [],
            "budget": {"gross": 200000, "salary": 200000, "bonus": 0, "taxes": 0, "net": 200000,
                       "rsu_gross": 0, "rsu_withholding": 0, "tax_lines": []},
        }
        base["loan_bill_match"] = None
        history = {"as_of": "2026-09-30", "periods": {"2026_matched": base}, "coverage": []}
        live_rows = [
            {"id": "dec-26", "provider": "Chase", "account": "Card", "date": "2026-12-10",
             "amount_cents": -30000, "description": "Dec purchase", "kind": "expense", "category": "Dining",
             "status": "posted", "confidence": "provider", "duplicate_of": None},
            {"id": "jan-27", "provider": "Chase", "account": "Card", "date": "2027-01-05",
             "amount_cents": -12000, "description": "Jan purchase", "kind": "expense", "category": "Dining",
             "status": "posted", "confidence": "provider", "duplicate_of": None},
        ]
        spending = {"as_of": "2027-01-10", "monthly": [
            {"month": "2026-12", "partial": False},
            {"month": "2027-01", "partial": True},
        ]}
        extend_ytd(history, live_rows, spending)
        self.assertIn("2026_ytd", history["periods"])
        self.assertIn("2027_ytd", history["periods"])
        self.assertEqual(history["periods"]["2026_ytd"]["end"], "2026-12-31")
        self.assertEqual(history["periods"]["2026_ytd"]["totals_cents"]["spending"], 80000)
        self.assertIsNotNone(history["periods"]["2026_ytd"]["payroll_investments"])
        self.assertEqual(history["periods"]["2027_ytd"]["end"], "2027-01-10")
        self.assertEqual(history["periods"]["2027_ytd"]["totals_cents"]["spending"], 12000)
        self.assertIsNone(history["periods"]["2027_ytd"]["payroll_investments"])


if __name__ == "__main__":
    unittest.main()
