from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest

from analyze import DataError, summarize, write_private
from dashboard import balance_sheet, scenario_coefficients
from live_data import extend_spending, integrate, live_transaction, mapped_sources, overlay_balances
from plaid_service import configuration
from plaid_sync import save_state


AT = datetime(2026, 10, 2, 12, tzinfo=timezone.utc)
STAMP = AT.isoformat()
ENTRY = {"item": "bank-item", "account_id": "bank-account", "side": "assets",
         "provider": "SoFi", "account": "Checking", "type": "depository",
         "subtype": "checking", "ledger_account": "checking"}
CARD = {"item": "card-item", "account_id": "card-account", "side": "liabilities",
        "provider": "Chase", "account": "Example card", "type": "credit",
        "subtype": "credit card", "ledger_account": "example"}
ACCOUNT = {"account_id": "bank-account", "name": "Checking", "type": "depository",
           "subtype": "checking", "balances": {"current": 200, "iso_currency_code": "USD"}}
CARD_ACCOUNT = {"account_id": "card-account", "name": "Card", "type": "credit",
                "subtype": "credit card", "balances": {"current": 30, "iso_currency_code": "USD"}}


def snapshot():
    return balance_sheet(
        [{"provider": "SoFi", "account": "Checking", "value_cents": 10000,
          "bucket": "Bank / payment-app cash", "note": "Old observation"}],
        [{"provider": "Chase", "account": "Example card", "value_cents": 2000,
          "kind": "Card balances", "note": "Old observation"}], [], "2026-09-30")


def item(accounts=None, rows=None):
    return {"accounts": [deepcopy(ACCOUNT)] if accounts is None else accounts, "products": ["transactions"],
            "last_success": STAMP, "error": None, "institution": "Example",
            "transactions": {row["transaction_id"]: row for row in (rows or [])},
            "transaction_status": "HISTORICAL_UPDATE_COMPLETE"}


def tx(identity, primary="FOOD_AND_DRINK", value=10, account="bank-account", day="2026-10-01",
       pending=False, detailed=""):
    return {"transaction_id": identity, "account_id": account, "amount": value,
            "iso_currency_code": "USD", "date": day, "authorized_date": day,
            "pending": pending, "name": "Synthetic record",
            "personal_finance_category": {"primary": primary, "detailed": detailed}}


class BalancesTests(unittest.TestCase):
    def test_replacement_not_addition_and_input_unchanged(self):
        old = snapshot()
        sources = [(ENTRY, item(), ACCOUNT), (CARD, item([CARD_ACCOUNT]), CARD_ACCOUNT)]
        current, warnings, _ = overlay_balances(old, sources, AT)
        self.assertEqual(current["net_worth_cents"], 17000)
        self.assertEqual(current["assets_cents"], 20000)
        self.assertEqual(current["cash_before_bills_cents"], 20000)
        self.assertEqual(old["net_worth_cents"], 8000)
        self.assertEqual(warnings, [])

    def test_manual_records_stay_dated_and_stale_cash_not_clearance(self):
        current, warnings, coverage = overlay_balances(snapshot(), [(CARD, item(), CARD_ACCOUNT)], AT)
        self.assertEqual(current["net_worth_cents"], 7000)
        self.assertIsNone(current["cash_before_bills_cents"])
        self.assertIn("MANUAL", current["assets"][0]["note"])
        self.assertEqual(sum(c["basis"] == "Manual" for c in coverage), 1)
        self.assertTrue(warnings)

    def test_missing_and_null_never_fallback_to_old_balance(self):
        for account in (None, {**ACCOUNT, "balances": {"current": None, "iso_currency_code": "USD"}},
                        {**ACCOUNT, "balances": {"current": 200, "iso_currency_code": "EUR"}}):
            with self.subTest(account=account):
                current, warnings, _ = overlay_balances(snapshot(), [(ENTRY, item(), account)], AT)
                self.assertIsNone(current["assets"][0]["value_cents"])
                self.assertIsNone(current["cash_before_bills_cents"])
                self.assertEqual(len(current["unvalued_rows"]), 1)
                self.assertTrue(warnings)

    def test_negative_balances_are_not_silently_clamped(self):
        overdrawn = {**ACCOUNT, "balances": {"current": -20, "iso_currency_code": "USD"}}
        current, _, _ = overlay_balances(snapshot(), [(ENTRY, item(), overdrawn)], AT)
        self.assertEqual(current["assets_cents"], -2000)
        self.assertIsNone(current["cash_before_bills_cents"])

    def test_stale_or_failed_connection_remains_visible_and_disables_cash(self):
        for changes in ({"last_success": "2026-09-30T00:00:00+00:00"},
                        {"error": "ITEM_LOGIN_REQUIRED"}):
            current, warnings, coverage = overlay_balances(snapshot(), [(ENTRY, {**item(), **changes}, ACCOUNT)], AT)
            self.assertEqual(current["assets_cents"], 20000)
            self.assertIsNone(current["cash_before_bills_cents"])
            self.assertTrue(coverage[0]["stale"])
            self.assertTrue(warnings)

    def test_mapping_rejects_duplicate_targets_or_sources(self):
        config = {"version": 1, "accounts": [ENTRY, ENTRY], "ignored": []}
        with self.assertRaisesRegex(DataError, "Duplicate"):
            mapped_sources({"items": {"bank-item": item()}}, config, snapshot())

    def test_unmapped_connections_are_explicitly_excluded(self):
        config = {"version": 1, "accounts": [], "ignored": []}
        sources, warnings = mapped_sources({"items": {"bank-item": item()}}, config, snapshot())
        self.assertEqual(sources, [])
        self.assertIn("unmapped account excluded", warnings[0])

    def test_new_loan_replaces_unique_same_lender_row_only(self):
        sheet = balance_sheet([], [{"provider": "Loan Servicer", "account": "Federal student loans", "value_cents": 1500000,
                                    "kind": "Student loans", "note": "Old observation"}], [], "2026-09-30")
        loan = {"account_id": "loan", "name": "Direct loan", "type": "loan", "subtype": "student",
                "balances": {"current": 14000, "iso_currency_code": "USD"}}
        lender = item([loan]) | {"institution": "Loan Servicer", "products": ["liabilities"]}
        config = {"version": 1, "accounts": [], "ignored": []}
        sources, warnings = mapped_sources({"items": {"servicer": lender}}, config, sheet)
        self.assertEqual(warnings, [])
        self.assertEqual(sources[0][0]["account"], "Federal student loans")
        self.assertTrue(sources[0][0]["auto"])
        two = item([loan, loan | {"account_id": "loan2"}]) | {"institution": "Loan Servicer"}
        sources, warnings = mapped_sources({"items": {"servicer": two}}, config, sheet)
        self.assertEqual(sources, [])
        self.assertEqual(len(warnings), 2)

    def test_duplicate_item_is_ignored_only_with_explicit_reason(self):
        state = {"items": {"bank-item": item(), "duplicate": item()}}
        config = {"version": 1, "accounts": [ENTRY], "ignored": [
            {"item": "duplicate", "account_id": "bank-account", "reason": "Duplicate banking source"}]}
        sources, warnings = mapped_sources(state, config, snapshot())
        current, _, _ = overlay_balances(snapshot(), sources, AT)
        self.assertEqual(len(sources), 1)
        self.assertEqual(warnings, [])
        self.assertEqual(current["assets_cents"], 20000)

    def test_missing_holdings_do_not_reuse_stale_positions(self):
        old = balance_sheet(
            [{"provider": "Broker", "account": "Taxable brokerage", "value_cents": 10000,
              "bucket": "Taxable investments", "note": "Old"}], [],
            [{"account": "Broker", "symbol": "Cash", "value_cents": 10000,
              "quantity": "n/a", "basis_cents": None, "asset_type": "cash"}], "2026-09-30")
        entry = {**ENTRY, "provider": "Broker", "account": "Taxable brokerage"}
        current, warnings, _ = overlay_balances(old, [(entry, item(), ACCOUNT)], AT)
        self.assertEqual(current["assets_cents"], 20000)
        self.assertEqual(current["taxable_cash_cents"], 0)
        self.assertIsNone(current["cash_before_bills_cents"])
        self.assertIsNone(current["concentration_percent"])
        self.assertFalse(scenario_coefficients(current)["enabled"])
        self.assertIn("Unreported", current["holdings"][0]["symbol"])
        self.assertTrue(warnings)

    def test_synced_cash_and_partial_concentration_surface_without_weakening_strict_nulls(self):
        old = balance_sheet(
            [{"provider": "SoFi", "account": "Checking", "value_cents": 10000,
              "bucket": "Bank / payment-app cash", "note": "Old"},
             {"provider": "Capital One", "account": "Additional deposit account", "value_cents": 1,
              "bucket": "Bank / payment-app cash", "note": "Manual"},
             {"provider": "Fidelity", "account": "Taxable brokerage", "value_cents": 100000,
              "bucket": "Taxable investments", "note": "Old"},
             {"provider": "SoFi Invest", "account": "Taxable brokerage", "value_cents": 20000,
              "bucket": "Taxable investments", "note": "Old"}], [],
            [{"account": "Fidelity", "symbol": "ACME", "value_cents": 100000,
              "quantity": "2", "basis_cents": None, "asset_type": "stock"},
             {"account": "SoFi Invest", "symbol": "Cash", "value_cents": 20000,
              "quantity": "n/a", "basis_cents": None, "asset_type": "cash"}], "2026-09-30")
        fid_entry = {**ENTRY, "item": "fid-item", "account_id": "fid-acct", "provider": "Fidelity",
                     "account": "Taxable brokerage", "type": "investment", "subtype": "brokerage"}
        sofi_inv_entry = {**ENTRY, "item": "sofi-inv-item", "account_id": "sofi-inv-acct", "provider": "SoFi Invest",
                          "account": "Taxable brokerage", "type": "investment", "subtype": "brokerage"}
        fid_acct = {"account_id": "fid-acct", "name": "Brokerage", "type": "investment", "subtype": "brokerage",
                    "balances": {"current": 1000, "iso_currency_code": "USD"}}
        fid_item = item([fid_acct]) | {
            "securities": [{"security_id": "s1", "ticker_symbol": "ACME", "type": "equity"},
                           {"security_id": "s2", "ticker_symbol": "FXAIX", "type": "mutual fund"}],
            "holdings": [{"account_id": "fid-acct", "security_id": "s1", "institution_value": 600,
                          "quantity": 1.5, "iso_currency_code": "USD"},
                         {"account_id": "fid-acct", "security_id": "s2", "institution_value": 400,
                          "quantity": 2, "iso_currency_code": "USD"}],
        }
        sofi_inv_acct = {"account_id": "sofi-inv-acct", "name": "Invest", "type": "investment", "subtype": "brokerage",
                         "balances": {"current": 200, "iso_currency_code": "USD"}}
        sources = [(ENTRY, item(), ACCOUNT), (fid_entry, fid_item, fid_acct),
                   (sofi_inv_entry, item([sofi_inv_acct]), sofi_inv_acct)]
        current, _, _ = overlay_balances(old, sources, AT)
        self.assertIsNone(current["cash_before_bills_cents"])
        self.assertEqual(current["synced_cash"]["cents"], 20000)
        self.assertEqual(current["synced_cash"]["excluded_manual_cents"], 1)
        self.assertEqual(current["synced_cash"]["accounts"], ["SoFi Checking"])
        self.assertIsNone(current["concentration_percent"])
        partial = current["reconciled_concentration"]
        self.assertAlmostEqual(partial["percent"], 60.0)
        self.assertEqual(partial["included_accounts"], ["Fidelity"])
        self.assertEqual(partial["excluded_accounts"], ["SoFi Invest"])
        self.assertEqual(partial["excluded_cents"], 20000)

    def test_sandbox_is_not_used_and_integration_without_mapping_unchanged(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            save_state(root, {"version": 1, "environment": "sandbox", "items": {"bank-item": item()}})
            original = snapshot()
            self.assertEqual(integrate(root, original, {}, [], {})[0], original)
            self.assertFalse(integrate(root, original, {}, [], {})[3]["enabled"])


class SpendingTests(unittest.TestCase):
    def setUp(self):
        self.manifest = {"observed_on": "2026-09-30", "canonical_source_files": [
            {"provider": "SoFi", "account_nickname": "checking", "requested_start": "2026-09-01",
             "requested_end": "2026-09-30", "month_to_date": False},
            {"provider": "Chase", "account_nickname": "example", "requested_start": "2026-09-01",
             "requested_end": "2026-09-30", "month_to_date": False}]}
        historical = live_transaction(tx("old", value=5, day="2026-09-29"), ENTRY, "historical")
        self.ledger = [historical.data()]
        self.summary = summarize([historical], self.manifest)

    def extend(self, rows, card_rows=()):
        sources = [(ENTRY, item(rows=rows), ACCOUNT),
                   (CARD, item([CARD_ACCOUNT], list(card_rows)), CARD_ACCOUNT)]
        return extend_spending(self.summary, self.ledger, self.manifest, sources, AT)

    def test_cutover_prevents_double_counting_and_preserves_historical_average(self):
        result, ledger, _, _ = self.extend([tx("old-copy", value=5, day="2026-09-29"), tx("new", value=10)])
        self.assertEqual(len(ledger), 2)
        self.assertEqual(result["average_spending_cents"], 500)
        self.assertEqual(result["monthly"][-1]["spending_cents"], 1000)
        self.assertTrue(result["monthly"][-1]["partial"])
        self.assertEqual(self.summary["as_of"], "2026-09-30")
        self.assertEqual(self.extend([tx("new")])[0], self.extend([tx("new")])[0])

    def test_full_september_range_becomes_complete_after_an_october_fetch(self):
        for source in self.manifest["canonical_source_files"]:
            source["month_to_date"] = True
        original = summarize([], self.manifest)
        self.assertTrue(original["monthly"][0]["partial"])
        result, ledger, _, _ = extend_spending(original, self.ledger, self.manifest,
            [(ENTRY, item(rows=[tx("new", value=10)]), ACCOUNT),
             (CARD, item([CARD_ACCOUNT], []), CARD_ACCOUNT)], AT)
        september = next(row for row in result["monthly"] if row["month"] == "2026-09")
        october = next(row for row in result["monthly"] if row["month"] == "2026-10")
        self.assertFalse(september["partial"])
        self.assertEqual(september["coverage_reasons"], [])
        self.assertTrue(october["partial"])
        self.assertEqual(september["spending_cents"], 500)
        self.assertEqual(len(ledger), 2)

    def test_pending_and_transfers_and_card_payment_are_not_purchases(self):
        rows = [tx("purchase", value=10), tx("pending", value=200, pending=True),
                tx("transfer", "TRANSFER_OUT", 300),
                tx("bill", "LOAN_PAYMENTS", 50, detailed="LOAN_PAYMENTS_CREDIT_CARD_PAYMENT")]
        cards = [tx("card-payment", "LOAN_PAYMENTS", -50, account="card-account",
                    detailed="LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
                 tx("card-purchase", value=20, account="card-account")]
        result, records, _, _ = self.extend(rows, cards)
        self.assertEqual(result["monthly"][-1]["spending_cents"], 3000)
        self.assertEqual(result["monthly"][-1]["bank_outflows_cents"], 36000)
        self.assertEqual(result["monthly"][-1]["unknown_outflows_cents"], 30000)
        self.assertEqual(result["excluded_activity_count"], 1)

    def test_pending_before_export_cutoff_is_listed_but_not_counted(self):
        result, records, _, _ = self.extend([tx("auth", value=40, day="2026-09-29", pending=True)])
        pending = [r for r in records if r["status"] == "pending"]
        self.assertEqual([r["amount_cents"] for r in pending], [-4000])
        september = next(m for m in result["monthly"] if m["month"] == "2026-09")
        self.assertEqual(september["spending_cents"], 500)

    def test_refunds_net_but_unidentified_card_credits_not_income(self):
        result, _, _, _ = self.extend([tx("refund", value=-5)],
                                     [tx("credit", primary="INCOME", value=-100, account="card-account")])
        self.assertEqual(result["monthly"][-1]["spending_cents"], -500)
        self.assertEqual(result["monthly"][-1]["other_income_cents"], 0)
        self.assertEqual(result["monthly"][-1]["unknown_inflows_cents"], 10000)

    def test_authorized_before_cutoff_and_foreign_currency_go_to_exception_queue(self):
        overlap = tx("overlap")
        overlap["authorized_date"] = "2026-09-30"
        foreign = tx("foreign")
        foreign["iso_currency_code"] = "EUR"
        result, records, warnings, boundary = self.extend([overlap, foreign])
        self.assertEqual(len(boundary), 2)
        self.assertEqual(len(records), 1)
        self.assertEqual(result["monthly"][-1]["spending_cents"], 0)
        self.assertIn("2 cutoff/valuation exceptions", warnings[-1])

    def test_removed_and_modified_live_records_reflected_on_each_build(self):
        result, _, _, _ = self.extend([tx("new", value=10)])
        changed, _, _, _ = self.extend([tx("new", value=15)])
        removed, _, _, _ = self.extend([])
        self.assertEqual(result["monthly"][-1]["spending_cents"], 1000)
        self.assertEqual(changed["monthly"][-1]["spending_cents"], 1500)
        self.assertEqual(removed["monthly"][-1]["spending_cents"], 0)

    def test_historical_empty_and_no_live_accounts_keeps_original(self):
        result = extend_spending(self.summary, self.ledger, self.manifest, [], AT)
        self.assertEqual(result[:2], (self.summary, self.ledger))

    def test_employer_direct_deposits_classify_as_payroll_take_home(self):
        pay_other = {**tx("pay-employer", primary="INCOME", value=-3200, detailed="INCOME_OTHER_INCOME"),
                     "name": "EXAMPLE CORP DIRECT DEP"}
        interest = {**tx("int-sofi", primary="INCOME", value=-12, detailed="INCOME_INTEREST_EARNED"),
                    "name": "Interest Earned"}
        result, records, _, _ = self.extend([pay_other, interest])
        by_name = {r["description"]: r for r in records}
        self.assertEqual(by_name["EXAMPLE CORP DIRECT DEP"]["category"], "Payroll take-home")
        self.assertEqual(by_name["Interest Earned"]["category"], "Provider-classified income")
        self.assertEqual(result["monthly"][-1]["payroll_cents"], 320000)
        self.assertEqual(result["monthly"][-1]["other_income_cents"], 1200)

    def test_confirmed_historical_payroll_payer_classifies_transfer_in_deposit_as_payroll(self):
        historical_pay = live_transaction(
            {**tx("hist-pay", primary="INCOME", value=-2500, day="2026-09-15", detailed="INCOME_WAGES"),
             "name": "ACME CORP"}, ENTRY, "historical")
        ledger = self.ledger + [historical_pay.data()]
        summary = summarize([live_transaction(tx("old", value=5, day="2026-09-29"), ENTRY, "historical"),
                             historical_pay], self.manifest)
        live_transfer_pay = {**tx("oct-pay", primary="TRANSFER_IN", value=-2500, detailed="TRANSFER_IN_DEPOSIT"),
                             "name": "ACME CORP PAY"}
        sources = [(ENTRY, item(rows=[live_transfer_pay]), ACCOUNT),
                   (CARD, item([CARD_ACCOUNT], []), CARD_ACCOUNT)]
        result, records, _, _ = extend_spending(summary, ledger, self.manifest, sources, AT)
        self.assertEqual(result["monthly"][-1]["payroll_cents"], 250000)
        self.assertEqual(next(r for r in records if r["description"] == "ACME CORP PAY")["category"], "Payroll take-home")

    def test_post_cutoff_completed_months_rate_complete_despite_legacy_csv_accounts(self):
        manifest = deepcopy(self.manifest)
        for provider, nickname in (("Capital One", "checking"), ("Cash App", "cash"),
                                   ("Venmo", "venmo"), ("Loan Servicer", "loans")):
            manifest["canonical_source_files"].append({
                "provider": provider, "account_nickname": nickname,
                "requested_start": "2026-09-01", "requested_end": "2026-09-30", "month_to_date": False,
            })
        dec_at = datetime(2026, 12, 24, 12, tzinfo=timezone.utc)
        dec_stamp = dec_at.isoformat()
        nov_end_stamp = datetime(2026, 11, 30, 12, tzinfo=timezone.utc).isoformat()
        sofi_item = {**item(rows=[tx("oct", value=12, day="2026-10-10"), tx("nov", value=15, day="2026-11-12")]),
                     "last_success": dec_stamp}
        chase_item = {**item([CARD_ACCOUNT], [tx("nov-card", value=20, account="card-account", day="2026-11-20")]),
                      "last_success": dec_stamp}
        summary = summarize([], manifest)
        result, _, _, _ = extend_spending(
            summary, self.ledger, manifest,
            [(ENTRY, sofi_item, ACCOUNT), (CARD, chase_item, CARD_ACCOUNT)], dec_at)
        by_month = {row["month"]: row for row in result["monthly"]}
        for month in ("2026-09", "2026-10", "2026-11"):
            self.assertFalse(by_month[month]["partial"], month)
            self.assertEqual(by_month[month]["coverage_reasons"], [], month)
        self.assertTrue(by_month["2026-12"]["partial"])
        self.assertIn("Calendar month in progress at the observation date", by_month["2026-12"]["coverage_reasons"])
        self.assertEqual(result["closed_months"], ["2026-09", "2026-10", "2026-11"])

        # A Plaid source ending on month-end (month_to_date=True) also clears its MTD flag once observed > month-end.
        chase_nov_end = {**chase_item, "last_success": nov_end_stamp}
        result_mtd, _, _, _ = extend_spending(
            summary, self.ledger, manifest,
            [(ENTRY, sofi_item, ACCOUNT), (CARD, chase_nov_end, CARD_ACCOUNT)], dec_at)
        by_month_mtd = {row["month"]: row for row in result_mtd["monthly"]}
        self.assertFalse(by_month_mtd["2026-11"]["partial"])
        self.assertEqual(by_month_mtd["2026-11"]["coverage_reasons"], [])
        self.assertTrue(by_month_mtd["2026-12"]["partial"])

    def test_post_cutoff_month_stays_incomplete_when_any_plaid_account_is_stale_or_missing(self):
        discover_entry = {
            "item": "disc-item", "account_id": "disc-account", "side": "liabilities",
            "provider": "Discover", "account": "Discover It", "type": "credit",
            "subtype": "credit card", "ledger_account": "it",
        }
        discover_account = {
            "account_id": "disc-account", "name": "Discover It", "type": "credit",
            "subtype": "credit card", "balances": {"current": 40, "iso_currency_code": "USD"},
        }
        manifest = deepcopy(self.manifest)
        manifest["canonical_source_files"].extend([
            {"provider": "Discover", "account_nickname": "it",
             "requested_start": "2026-09-01", "requested_end": "2026-09-30", "month_to_date": False},
            {"provider": "Venmo", "account_nickname": "venmo",
             "requested_start": "2026-09-01", "requested_end": "2026-09-30", "month_to_date": False},
        ])
        dec_at = datetime(2026, 12, 24, 12, tzinfo=timezone.utc)
        dec_stamp = dec_at.isoformat()
        sofi_item = {**item(rows=[tx("oct", value=10, day="2026-10-05")]), "last_success": dec_stamp}
        chase_item = {**item([CARD_ACCOUNT], []), "last_success": dec_stamp}
        summary = summarize([], manifest)

        stale_disc = {**item([discover_account], []), "last_success": datetime(2026, 11, 15, 12, tzinfo=timezone.utc).isoformat()}
        res_stale, _, _, _ = extend_spending(
            summary, self.ledger, manifest,
            [(ENTRY, sofi_item, ACCOUNT), (CARD, chase_item, CARD_ACCOUNT),
             (discover_entry, stale_disc, discover_account)], dec_at)
        stale_by_month = {row["month"]: row for row in res_stale["monthly"]}
        self.assertFalse(stale_by_month["2026-10"]["partial"])
        self.assertTrue(stale_by_month["2026-11"]["partial"])
        self.assertIn("Incomplete source coverage", stale_by_month["2026-11"]["coverage_reasons"])

        for label, bad_source in (
            ("never_synced", (discover_entry, {**item([discover_account], []), "last_success": None}, discover_account)),
            ("missing_connection", (discover_entry, None, None)),
        ):
            with self.subTest(case=label):
                res, _, _, _ = extend_spending(
                    summary, self.ledger, manifest,
                    [(ENTRY, sofi_item, ACCOUNT), (CARD, chase_item, CARD_ACCOUNT), bad_source], dec_at)
                by_month = {row["month"]: row for row in res["monthly"]}
                for month in ("2026-10", "2026-11"):
                    self.assertTrue(by_month[month]["partial"], month)
                    self.assertIn("Incomplete source coverage", by_month[month]["coverage_reasons"], month)

    def test_historical_month_before_cutoff_still_requires_all_manifest_accounts(self):
        manifest = deepcopy(self.manifest)
        manifest["canonical_source_files"].append({
            "provider": "Venmo", "account_nickname": "venmo",
            "requested_start": "2026-09-01", "requested_end": "2026-09-15", "month_to_date": False,
        })
        dec_at = datetime(2026, 12, 24, 12, tzinfo=timezone.utc)
        dec_stamp = dec_at.isoformat()
        sofi_item = {**item(rows=[tx("oct", value=10, day="2026-10-10")]), "last_success": dec_stamp}
        chase_item = {**item([CARD_ACCOUNT], []), "last_success": dec_stamp}
        summary = summarize([], manifest)
        result, _, _, _ = extend_spending(
            summary, self.ledger, manifest,
            [(ENTRY, sofi_item, ACCOUNT), (CARD, chase_item, CARD_ACCOUNT)], dec_at)
        by_month = {row["month"]: row for row in result["monthly"]}
        self.assertTrue(by_month["2026-09"]["partial"])
        self.assertIn("Incomplete source coverage", by_month["2026-09"]["coverage_reasons"])
        self.assertFalse(by_month["2026-10"]["partial"])
        self.assertFalse(by_month["2026-11"]["partial"])


class ServiceTests(unittest.TestCase):
    def test_launchagent_is_production_only_and_oneshot(self):
        with tempfile.TemporaryDirectory() as folder:
            config = configuration(Path(folder), "/example/venv/bin/python", 3600)
            self.assertEqual(config["StartInterval"], 3600)
            self.assertTrue(config["RunAtLoad"])
            self.assertNotIn("KeepAlive", config)
            self.assertEqual(config["ProgramArguments"][-3:], ["--environment", "production", "sync"])
            self.assertEqual(config["ProgramArguments"][0], "/example/venv/bin/python")
            self.assertEqual(config["Umask"], 0o077)
            self.assertNotIn("secret", str(config).lower())

    def test_invalid_interval_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            for interval in (0, 899, 86401):
                with self.assertRaises(DataError):
                    configuration(Path(folder), "/python", interval)


if __name__ == "__main__":
    unittest.main()
