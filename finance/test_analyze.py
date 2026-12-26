import csv
import hashlib
import io
import json
import stat
import tempfile
import unittest
from datetime import date
from pathlib import Path

from analyze import (
    DataError, SCHEMAS, Transaction, analyze, apply_rules, cents, classify,
    escape_cell, inside, markdown, normalize, read_collection, reconcile_other,
    reconcile_saved, source_rows, summarize, write_private,
)


def entry(provider, filename="sample.csv", account="Example account"):
    basis = {
        "Chase": "Post Date", "Amex": "Date", "Discover": "Trans. Date",
        "SoFi": "Date", "Capital One": "Transaction Date", "Venmo": "Datetime",
        "Cash App": "Date", "Loan Servicer": "Payment Date",
    }[provider]
    return {"provider": provider, "file": f"exports/{filename}", "date_basis": basis,
            "account_nickname": account, "requested_start": "2026-03-01",
            "requested_end": "2026-03-31", "month_to_date": False}


def txn(identifier, provider="SoFi", amount=-1000, description="Example shop",
        kind="expense", category="Shopping", when=date(2026, 3, 5), source="exports/bank.csv"):
    return Transaction(identifier, provider, "Example account", when, when, when,
                       amount, description, source, 1, kind=kind, category=category)


def manifest(entries):
    return {"observed_on": "2026-03-31", "canonical_source_files": entries}


class MoneyTests(unittest.TestCase):
    def test_exact_cents_and_provider_spacing(self):
        self.assertEqual(cents("- $1,234.56"), -123456)
        self.assertEqual(cents("+$75.00"), 7500)
        self.assertEqual(cents("425"), 42500)

    def test_invalid_values_do_not_turn_into_zero(self):
        for value in ("", "NaN", "Infinity", "1.001", "1e3", "$", "1-2"):
            with self.subTest(value=value), self.assertRaises(DataError):
                cents(value)


class NormalizationTests(unittest.TestCase):
    def test_chase_uses_post_date_and_keeps_purchase_date(self):
        row = {"Transaction Date": "02/28/2026", "Post Date": "03/02/2026",
               "Description": "Example cafe", "Category": "Food & Drink",
               "Type": "Sale", "Amount": "-10.25", "Memo": ""}
        t = normalize(row, entry("Chase"), 1)
        self.assertEqual(t.date, date(2026, 3, 2))
        self.assertEqual(t.transaction_date, date(2026, 2, 28))
        self.assertEqual(t.amount_cents, -1025)
        self.assertEqual(t.category, "Dining")

    def test_chase_reversal_is_credit_with_review_note(self):
        row = {"Transaction Date": "02/28/2026", "Post Date": "03/02/2026",
               "Description": "Example cafe", "Category": "Food & Drink",
               "Type": "Reversal", "Amount": "10.25", "Memo": ""}
        t = normalize(row, entry("Chase"), 1)
        self.assertEqual(t.kind, "refund")
        self.assertEqual(t.amount_cents, 1025)
        self.assertIn("Provider reversal", t.review_reason)
        row["Amount"] = "-10.25"
        with self.assertRaisesRegex(DataError, "positive credit"):
            normalize(row, entry("Chase"), 1)

    def test_amex_and_discover_reverse_native_signs(self):
        t = normalize({"Date": "03/04/2026", "Description": "Example store",
                       "Amount": "12.00"}, entry("Amex"), 1)
        self.assertEqual(t.amount_cents, -1200)
        t = normalize({"Trans. Date": "03/04/2026", "Post Date": "03/05/2026",
                       "Description": "DIRECTPAY FULL BALANCE", "Amount": "-12.00",
                       "Category": "Payments and Credits"}, entry("Discover"), 1)
        self.assertEqual(t.amount_cents, 1200)
        self.assertEqual(t.kind, "card_payment")

    def test_capital_one_debit_is_unsigned_in_source(self):
        row = {"Account Number": "DO-NOT-COPY", "Transaction Description": "Example store",
               "Transaction Date": "03/04/26", "Transaction Type": "Debit",
               "Transaction Amount": "25.00", "Balance": "100.00"}
        t = normalize(row, entry("Capital One"), 1)
        self.assertEqual(t.amount_cents, -2500)
        self.assertNotIn("DO-NOT-COPY", json.dumps(t.data()))
        row["Transaction Type"] = "Credit"
        self.assertEqual(normalize(row, entry("Capital One"), 1).amount_cents, 2500)

    def test_cash_notification_and_failed_activity_are_not_spending(self):
        row = dict.fromkeys(SCHEMAS["Cash App"], "")
        row.update({"Date": "2026-03-05 12:00:00 EST", "Currency": "USD",
                    "Net Amount": "$0.00", "Transaction Type": "Account Notifications",
                    "Status": "COMPLETE", "Notes": "New device login"})
        self.assertEqual(normalize(row, entry("Cash App"), 1).kind, "event")
        row.update({"Net Amount": "-$10.00", "Transaction Type": "P2P", "Status": "FAILED"})
        self.assertEqual(normalize(row, entry("Cash App"), 1).kind, "event")
        row["Currency"] = "EUR"
        with self.assertRaises(DataError):
            normalize(row, entry("Cash App"), 1)

    def test_loan_split_must_equal_the_payment(self):
        row = {"Payment Date": "03/05/2026", "Payment Amount": "$10.00",
               "Applied to Principal": "$8.00", "Applied to Interest": "$2.00",
               "Payment Type": "Auto Debit"}
        self.assertEqual(normalize(row, entry("Loan Servicer"), 1).amount_cents, -1000)
        row["Applied to Interest"] = "$3.00"
        with self.assertRaises(DataError):
            normalize(row, entry("Loan Servicer"), 1)

    def test_wrong_date_basis_and_unidentified_deposit_are_not_guessed(self):
        row = {"Date": "2026-03-05", "Description": "Unidentified payer",
               "Type": "DIRECT_DEPOSIT", "Amount": "10", "Current balance": "100",
               "Status": "Posted"}
        t = normalize(row, entry("SoFi"), 1)
        self.assertEqual(t.kind, "unknown_inflow")
        with self.assertRaises(DataError):
            normalize(row, {**entry("SoFi"), "date_basis": "Unrecognized date"}, 1)


class SourceTests(unittest.TestCase):
    def make_source(self, root, filename="bank.csv"):
        columns = SCHEMAS["SoFi"]
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(columns)
        writer.writerow(["2026-03-05", "Example cafe", "DEBIT_CARD", "-10", "100", "Posted"])
        raw = stream.getvalue().encode()
        path = root / "exports" / filename
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(raw)
        return {**entry("SoFi", filename), "sha256": hashlib.sha256(raw).hexdigest(),
                "row_count": 1}

    def test_hash_count_and_duplicate_source_fail_explicitly(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            source = self.make_source(root)
            self.assertEqual(len(read_collection(root, manifest([source]))), 1)
            with self.assertRaises(DataError):
                read_collection(root, manifest([source, source]))
            bad = {**source, "row_count": 2}
            with self.assertRaises(DataError):
                read_collection(root, manifest([bad]))
            (root / source["file"]).write_text("changed")
            with self.assertRaises(DataError):
                read_collection(root, manifest([source]))

    def test_overlap_is_not_content_deduplication(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            first = self.make_source(root, "first.csv")
            second = self.make_source(root, "second.csv")
            with self.assertRaises(DataError):
                read_collection(root, manifest([first, second]))
            second["account_nickname"] = "Different account"
            self.assertEqual(len(read_collection(root, manifest([first, second]))), 2)

    def test_venmo_preamble_and_footer_are_not_transactions(self):
        raw = ("Account Statement\nAccount Activity\n"
               ",ID,Datetime,Type,Status,Note,From,To,Amount (total),Amount (fee),Funding Source\n"
               ",,,,,,,,,,\n"
               ",tx1,2026-03-05T02:00:00,Payment,Complete,Meal,A,B,- $10.00,,Example bank\n"
               ",,,,,,,,,,legal footer\n").encode()
        rows = source_rows(raw, "Venmo")
        self.assertEqual(len(rows), 1)
        self.assertEqual(normalize(rows[0], entry("Venmo"), 1).amount_cents, -1000)

    def test_extra_csv_columns_and_unknown_provider_fail(self):
        with self.assertRaises(DataError):
            source_rows(b"Date,Description,Amount\n03/01/2026,X,10,extra\n", "Amex")
        with self.assertRaises(DataError):
            source_rows(b"", "Unknown provider")

    def test_identical_purchases_in_one_export_are_not_deleted(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            source = self.make_source(root)
            path = root / source["file"]
            with path.open(newline="") as file:
                rows = list(csv.reader(file))
            stream = io.StringIO()
            csv.writer(stream).writerows([rows[0], rows[1], rows[1]])
            raw = stream.getvalue().encode()
            path.write_bytes(raw)
            source.update({"sha256": hashlib.sha256(raw).hexdigest(), "row_count": 2})
            result = read_collection(root, manifest([source]))
            self.assertEqual(len(result), 2)
            self.assertNotEqual(result[0].id, result[1].id)


class ClassificationTests(unittest.TestCase):
    def test_confirmed_rule_and_tentative_receipt_stay_distinct(self):
        rent = txn("rent", description="EXAMPLE PROPERTY MANAGER")
        receipt = txn("receipt", amount=1000, description="EXAMPLE CREDIT")
        for record in (rent, receipt):
            classify(record)
        policy = {"version": 1, "rules": [
            {"provider": "SoFi", "description_regex": "^EXAMPLE PROPERTY MANAGER$",
             "direction": "outgoing", "kind": "expense", "category": "Housing",
             "confidence": "user_confirmed"},
            {"provider": "SoFi", "description_regex": "^EXAMPLE CREDIT$",
             "kind": "asset_funding", "confidence": "user_tentative",
             "review_reason": "Verify source."},
        ], "records": {}}
        apply_rules([rent, receipt], policy)
        self.assertEqual(rent.category, "Housing")
        self.assertEqual(receipt.kind, "asset_funding")
        self.assertEqual(receipt.review_reason, "Verify source.")

    def test_event_and_payment_cannot_become_purchases(self):
        for kind in ("event", "card_payment", "debt_service"):
            t = txn("record", kind=kind)
            with self.assertRaises(DataError):
                apply_rules([t], {"version": 1, "rules": [],
                                 "records": {"record": {"kind": "expense"}}})

    def test_stale_override_and_invalid_regex_fail(self):
        with self.assertRaises(DataError):
            apply_rules([txn("a")], {"version": 1, "rules": [], "records": {"stale": {}}})
        with self.assertRaises(DataError):
            apply_rules([txn("a")], {"version": 1, "rules": [{"description_regex": "["}]})

    def test_invalid_unmatched_rule_does_not_silently_pass(self):
        for extra in ({"kind": "invented"}, {"provider": "Misspelled provider"},
                      {"confidence": "user_tentative"}, {"amount_cents": "100"}):
            with self.subTest(extra=extra), self.assertRaises(DataError):
                apply_rules([txn("a")], {"version": 1, "records": {}, "rules": [
                    {"description_regex": "^DOES NOT MATCH$", **extra}]})


class ReconciliationTests(unittest.TestCase):
    def test_card_payment_mirror_is_excluded_but_bank_cash_remains(self):
        bank = txn("bank", amount=-1000, description="CHASE CREDIT CRD",
                   kind="card_payment", source="exports/bank.csv")
        card = txn("card", provider="Chase", amount=1000, kind="card_payment",
                   source="exports/card.csv")
        purchase = txn("purchase", provider="Chase", amount=-1000)
        matches = {"matched": [{"provider": "Chase", "source": "card.csv",
                               "date": "2026-03-05", "amount": "10",
                               "bank_source": "bank.csv", "bank_date": "2026-03-05",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder:
            reconcile_saved([bank, card, purchase], matches, Path(folder))
        result = summarize([bank, card, purchase], manifest([entry("Chase")]))
        self.assertEqual(result["monthly"][0]["spending_cents"], 1000)
        self.assertEqual(result["monthly"][0]["bank_outflows_cents"], 1000)
        self.assertEqual(bank.duplicate_of, card.id)

    def test_loan_counts_once_and_interest_is_a_component(self):
        bank = txn("bank", amount=-1000, kind="debt_service", source="exports/bank.csv")
        loan = txn("loan", provider="Loan Servicer", amount=-1000, kind="debt_service",
                   source="exports/loan.csv")
        loan.principal_cents, loan.interest_cents = 800, 200
        matches = {"matched": [{"provider": "Loan Servicer", "source": "loan.csv",
                               "date": "2026-03-05", "amount": "10",
                               "principal": "8", "interest": "2",
                               "bank_source": "bank.csv", "bank_date": "2026-03-05",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder:
            reconcile_saved([bank, loan], matches, Path(folder))
        result = summarize([bank, loan], manifest([entry("Loan Servicer")]))["monthly"][0]
        self.assertEqual(result["debt_service_cents"], 1000)
        self.assertEqual(result["debt_principal_cents"], 800)
        self.assertEqual(result["debt_interest_cents"], 200)
        self.assertEqual(result["spending_cents"], 0)
        self.assertEqual(result["spending_with_obligations_cents"], 1000)

    def test_stale_or_ambiguous_saved_match_is_not_silently_applied(self):
        matches = {"matched": [{"provider": "Chase", "source": "card.csv",
                               "date": "2026-03-05", "amount": "10",
                               "bank_source": "bank.csv", "bank_date": "2026-03-05",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(DataError):
            reconcile_saved([], matches, Path(folder))

    def test_venmo_bank_funding_does_not_duplicate_the_meal(self):
        bank = txn("bank", description="VENMO", kind="unknown_outflow")
        app = txn("app", provider="Venmo", kind="expense", category="Shared spending")
        app.funding_source = "SoFi example checking"
        self.assertEqual(len(reconcile_other([bank, app])), 1)
        result = summarize([bank, app], manifest([entry("Venmo")]))
        self.assertEqual(result["monthly"][0]["spending_cents"], 1000)
        self.assertEqual(result["monthly"][0]["unknown_outflows_cents"], 0)

    def test_cash_balance_funding_cannot_be_assumed_a_bank_mirror(self):
        bank = txn("bank", description="VENMO", kind="unknown_outflow")
        app = txn("app", provider="Venmo", kind="expense", category="Shared spending")
        app.funding_source = "Venmo balance"
        self.assertEqual(reconcile_other([bank, app]), [])
        self.assertIsNone(bank.duplicate_of)

    def test_saved_loan_split_must_match_source_not_just_sum(self):
        bank = txn("bank", amount=-1000, kind="debt_service", source="exports/bank.csv")
        loan = txn("loan", provider="Loan Servicer", amount=-1000, kind="debt_service",
                   source="exports/loan.csv")
        loan.principal_cents, loan.interest_cents = 800, 200
        matches = {"matched": [{"provider": "Loan Servicer", "source": "loan.csv",
                               "date": "2026-03-05", "amount": "10",
                               "principal": "7", "interest": "3",
                               "bank_source": "bank.csv", "bank_date": "2026-03-05",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(DataError):
            reconcile_saved([bank, loan], matches, Path(folder))

    def test_ambiguous_transfer_keeps_its_review_reason(self):
        out = txn("out", amount=-1000, kind="internal_transfer")
        out.review_reason = "Needs match."
        first = txn("first", amount=1000, kind="internal_transfer")
        second = txn("second", amount=1000, kind="internal_transfer")
        self.assertEqual(reconcile_other([out, first, second]), [])
        self.assertEqual(out.review_reason, "Needs match.")

    def test_boundary_payment_uses_bank_month_and_verified_split(self):
        bank = txn("bank", amount=-1000, kind="debt_service",
                   when=date(2026, 3, 3), source="exports/bank.csv")
        matches = {"matched": [{"provider": "Loan Servicer", "source": "boundary.json",
                               "date": "2026-02-28", "amount": "10",
                               "principal": "8", "interest": "2", "boundary_record": True,
                               "bank_source": "bank.csv", "bank_date": "2026-03-03",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / "exports").mkdir()
            (root / "exports/boundary.json").write_text(json.dumps(
                {"rows": [["02/28/2026", "$10.00", "$8.00", "$2.00", "Auto Debit"]]}))
            self.assertEqual(reconcile_saved([bank], matches, root), 1)
        result = summarize([bank], manifest([entry("Loan Servicer")]))["monthly"][0]
        self.assertEqual(result["debt_service_cents"], 1000)
        self.assertEqual(result["debt_interest_cents"], 200)

    def test_payment_match_cannot_hide_a_retail_purchase(self):
        bank = txn("bank", amount=-1000, kind="expense", source="exports/bank.csv")
        card = txn("card", provider="Chase", amount=1000, kind="card_payment",
                   source="exports/card.csv")
        matches = {"matched": [{"provider": "Chase", "source": "card.csv",
                               "date": "2026-03-05", "amount": "10",
                               "bank_source": "bank.csv", "bank_date": "2026-03-05",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(DataError):
            reconcile_saved([bank, card], matches, Path(folder))

    def test_saved_match_outside_evidence_window_fails(self):
        bank = txn("bank", amount=-1000, kind="card_payment", source="exports/bank.csv")
        card = txn("card", provider="Chase", amount=1000, kind="card_payment",
                   when=date(2026, 2, 20), source="exports/card.csv")
        matches = {"matched": [{"provider": "Chase", "source": "card.csv",
                               "date": "2026-02-20", "amount": "10",
                               "bank_source": "bank.csv", "bank_date": "2026-03-05",
                               "bank_signed_amount": "-10"}]}
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(DataError):
            reconcile_saved([bank, card], matches, Path(folder))


class ReportTests(unittest.TestCase):
    def test_source_text_is_not_executable_html_or_markdown(self):
        value = escape_cell('<script>alert(1)</script> | ![link](https://example.test)\n')
        self.assertNotIn("<script>", value)
        self.assertIn("&lt;script&gt;", value)
        self.assertIn("\\|", value)
        self.assertIn("\\[link\\]", value)
        self.assertNotIn("\n", value)

    def test_unknown_outflow_remains_visible_without_becoming_consumption(self):
        unknown = txn("unknown", amount=-1000, kind="unknown_outflow")
        unknown.review_reason = "Payment purpose unconfirmed."
        withdrawal = txn("cash", amount=-500, kind="cash_withdrawal")
        result = summarize([unknown, withdrawal], manifest([entry("SoFi")]))
        month = result["monthly"][0]
        self.assertEqual(month["spending_cents"], 0)
        self.assertEqual(month["unknown_outflows_cents"], 1000)
        self.assertEqual(month["cash_withdrawals_cents"], 500)
        self.assertEqual(month["bank_outflows_cents"], 1500)
        self.assertEqual(len(result["review_groups"]), 1)

    def test_refunds_and_credits_reduce_spend_but_income_does_not(self):
        purchase = txn("purchase", amount=-1000)
        refund = txn("refund", amount=300, kind="refund")
        reward = txn("reward", amount=100, kind="reward_credit")
        income = txn("income", amount=5000, kind="income", category="Payroll take-home")
        result = summarize([purchase, refund, reward, income], manifest([entry("SoFi")]))
        self.assertEqual(result["monthly"][0]["spending_cents"], 600)
        self.assertEqual(result["monthly"][0]["payroll_cents"], 5000)

    def test_partial_month_not_in_average_and_receipts_not_wages(self):
        first = entry("SoFi")
        second = {**entry("SoFi"), "requested_start": "2026-04-01",
                  "requested_end": "2026-04-30", "month_to_date": True}
        purchase = txn("purchase", amount=-1000)
        later = txn("later", amount=-9000, when=date(2026, 4, 5))
        funding = txn("funding", amount=50000, kind="asset_funding")
        receipt = txn("receipt", amount=1000, kind="unknown_inflow")
        coverage = {**manifest([first, second]), "observed_on": "2026-04-30"}
        result = summarize([purchase, later, funding, receipt], coverage)
        self.assertEqual(result["average_spending_cents"], 1000)
        self.assertEqual(result["closed_month_count"], 1)
        self.assertEqual(result["monthly"][0]["payroll_cents"], 0)
        self.assertEqual(result["monthly"][0]["asset_funding_cents"], 50000)
        self.assertEqual(result["monthly"][0]["unknown_inflows_cents"], 1000)
        self.assertEqual(result["closed_spending_total_cents"], 1000)
        self.assertEqual(sum(row["amount_cents"] for row in result["closed_categories"]), 1000)
        self.assertIn("(partial)", markdown(result))

    def test_incomplete_calendar_coverage_is_partial_even_without_mtd_flag(self):
        coverage = {**entry("SoFi"), "requested_start": "2026-03-10"}
        result = summarize([txn("purchase", when=date(2026, 3, 15))], manifest([coverage]))
        self.assertTrue(result["monthly"][0]["partial"])
        self.assertEqual(result["closed_month_count"], 0)
        self.assertIsNone(result["average_spending_cents"])

    def test_multimonth_mtd_extension_only_marks_its_last_month_partial(self):
        source = {**entry("SoFi"), "requested_start": "2026-03-01", "requested_end": "2026-06-04", "month_to_date": True}
        result = summarize([], {"observed_on": "2026-06-04", "canonical_source_files": [source]})
        self.assertEqual([row["partial"] for row in result["monthly"]], [False, False, False, True])
        self.assertEqual(result["closed_month_count"], 3)
        self.assertIn("Source marked month-to-date", result["monthly"][-1]["coverage_reasons"])

    def test_closed_fully_covered_month_outgrows_its_old_mtd_marker(self):
        source = {**entry("SoFi"), "month_to_date": True}
        transactions = [txn("purchase", amount=-1200)]
        coverage = {"observed_on": "2026-04-05", "canonical_source_files": [source]}
        result = summarize(transactions, coverage)
        reviewed = summarize(transactions, {**coverage, "canonical_source_files": [{**source, "month_to_date": False}]})
        self.assertEqual(result, reviewed)
        self.assertFalse(result["monthly"][0]["partial"])
        self.assertEqual(result["monthly"][0]["coverage_reasons"], [])
        self.assertEqual(result["closed_month_count"], 1)
        self.assertEqual(result["average_spending_cents"], 1200)

    def test_mtd_month_on_its_last_observation_day_stays_partial(self):
        source = {**entry("SoFi"), "month_to_date": True}
        result = summarize([], manifest([source]))
        self.assertTrue(result["monthly"][0]["partial"])
        self.assertIn("Source marked month-to-date", result["monthly"][0]["coverage_reasons"])

    def test_closed_month_with_a_real_source_gap_does_not_outgrow_mtd(self):
        first = {**entry("SoFi"), "month_to_date": True}
        missing = {**entry("Chase"), "requested_end": "2026-03-20"}
        result = summarize([], {"observed_on": "2026-04-05", "canonical_source_files": [first, missing]})
        self.assertTrue(result["monthly"][0]["partial"])
        self.assertIn("Incomplete source coverage", result["monthly"][0]["coverage_reasons"])
        self.assertEqual(result["closed_month_count"], 0)

    def test_verified_extension_can_complete_an_earlier_mtd_export(self):
        first = {**entry("SoFi"), "requested_end": "2026-03-15", "month_to_date": True}
        extension = {**first, "requested_start": "2026-03-16", "requested_end": "2026-04-05"}
        result = summarize([], {"observed_on": "2026-04-05", "canonical_source_files": [first, extension]})
        self.assertFalse(result["monthly"][0]["partial"])
        self.assertTrue(result["monthly"][1]["partial"])
        self.assertEqual(result["monthly"][0]["coverage_reasons"], [])

    def test_snapshot_before_month_end_cannot_create_a_full_month_average(self):
        coverage = {**manifest([entry("SoFi")]), "observed_on": "2026-03-10"}
        result = summarize([txn("purchase")], coverage)
        self.assertTrue(result["monthly"][0]["partial"])
        self.assertIsNone(result["average_spending_cents"])

    def test_post_cutoff_accounts_scope_only_months_after_historical_cutoff(self):
        entries = [
            {**entry("SoFi"), "requested_start": "2026-03-01", "requested_end": "2026-03-31"},
            {**entry("Venmo"), "requested_start": "2026-03-01", "requested_end": "2026-03-20"},
            {**entry("SoFi"), "requested_start": "2026-04-01", "requested_end": "2026-05-15", "month_to_date": True},
        ]
        coverage = {"observed_on": "2026-05-15", "canonical_source_files": entries}
        result = summarize(
            [], coverage,
            post_cutoff_accounts={("SoFi", "Example account")},
            historical_cutoff="2026-03-31",
        )
        by_month = {row["month"]: row for row in result["monthly"]}
        self.assertTrue(by_month["2026-03"]["partial"])
        self.assertIn("Incomplete source coverage", by_month["2026-03"]["coverage_reasons"])
        self.assertFalse(by_month["2026-04"]["partial"])
        self.assertEqual(by_month["2026-04"]["coverage_reasons"], [])
        self.assertTrue(by_month["2026-05"]["partial"])
        self.assertIn("Calendar month in progress at the observation date", by_month["2026-05"]["coverage_reasons"])

        empty_live = summarize([], coverage, post_cutoff_accounts=set(), historical_cutoff="2026-03-31")
        self.assertTrue(empty_live["monthly"][1]["partial"])
        self.assertIn("Incomplete source coverage", empty_live["monthly"][1]["coverage_reasons"])

    def test_private_outputs_and_path_escape_rejection(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            path = root / "reports" / "example" / "result.json"
            write_private(path, "{}", root)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
            with self.assertRaises(DataError):
                inside(root, "../outside")
            (root / "shortcut").symlink_to(root.parent)
            with self.assertRaises(DataError):
                inside(root, "shortcut/outside")
        for root in (Path.home(), Path(Path.home().anchor), Path(__file__).resolve().parent.parent):
            with self.subTest(root=root), self.assertRaises(DataError):
                inside(root, "exports/example.csv")

    def test_end_to_end_generates_real_source_counts(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            stream = io.StringIO()
            writer = csv.writer(stream)
            writer.writerow(SCHEMAS["SoFi"])
            writer.writerow(["2026-03-05", "Example shop", "DEBIT_CARD", "-10", "100", "Posted"])
            raw = stream.getvalue().encode()
            (root / "exports").mkdir()
            (root / "exports/bank.csv").write_bytes(raw)
            source = {**entry("SoFi", "bank.csv"), "row_count": 1,
                      "sha256": hashlib.sha256(raw).hexdigest()}
            manifest_path = root / "exports/coverage.json"
            manifest_path.write_text(json.dumps(manifest([source])))
            policy = root / "policy.json"
            policy.write_text('{"version":1,"rules":[],"records":{}}')
            matches = root / "matches.json"
            matches.write_text('{"matched":[]}')
            result = analyze(root, manifest_path, policy, matches)
            self.assertEqual(result["source_row_count"], 1)
            self.assertEqual(result["average_spending_cents"], 1000)
            self.assertTrue((root / "reports/2026-03-31/ledger.json").exists())
            self.assertEqual(len(json.loads((root / "reports/2026-03-31/ledger.json").read_text())), 1)


if __name__ == "__main__":
    unittest.main()
