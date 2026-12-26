from datetime import date, datetime, timezone, timedelta
import unittest

from activity import apply_action, empty, project, reconcile, validate
from analyze import DataError, summarize
from test_user_edits import txn


TODAY = date.today().isoformat()
ACCOUNT = "Chase / Card"
ACCOUNTS = {ACCOUNT, "SoFi / checking"}


def row(identity="bank", amount=-15400, description="LOCAL GYM", status="posted", provider="Chase", account="Card", kind="expense"):
    t = txn(identity, amount, description, kind, "Fitness", status)
    t.date = t.transaction_date = date.today()
    t.posted_date = date.today() if status == "posted" else None
    t.provider, t.account = provider, account
    return t.data()


def manual(activity=None, **over):
    return apply_action(activity, {"op": "add", "id": "manual-one", "account": ACCOUNT,
        "description": "LOCAL GYM", "date": TODAY, "category": "Fitness", "amount_cents": 15400, **over}, [], ACCOUNTS)


def projection(activity, rows):
    start = date.today().replace(day=1).isoformat()
    manifest = {"observed_on": TODAY, "canonical_source_files": [
        {"provider": "Chase", "account_nickname": "Card", "requested_start": start, "requested_end": TODAY},
        {"provider": "SoFi", "account_nickname": "checking", "requested_start": start, "requested_end": TODAY}]}
    from activity import transaction
    summary = summarize([transaction(r) for r in rows], manifest)
    return project(activity, rows, summary, manifest, datetime.now(timezone.utc))


class ActivityTests(unittest.TestCase):
    def test_manual_projection_does_not_fill_an_imported_history_gap(self):
        from activity import transaction
        imported = row("recorded")
        imported.update(date="2000-03-15", transaction_date="2000-03-15", posted_date="2000-03-15")
        manifest = {"observed_on": "2000-03-20", "canonical_source_files": [
            {"provider": "Chase", "account_nickname": "Card", "requested_start": "2000-03-01",
             "requested_end": "2000-03-20", "month_to_date": False},
            {"provider": "SoFi", "account_nickname": "checking", "requested_start": "2000-03-01",
             "requested_end": "2000-03-20", "month_to_date": False}]}
        original = summarize([transaction(imported)], manifest)
        entered = manual()
        entered["manuals"]["manual-one"]["date"] = "2000-04-05"
        _, result, _ = project(entered, [imported], original, manifest,
                               datetime(2000, 4, 5, tzinfo=timezone.utc))
        march = next(row for row in result["monthly"] if row["month"] == "2000-03")
        self.assertTrue(march["partial"])
        self.assertEqual(march["coverage_reasons"], original["monthly"][0]["coverage_reasons"])
        self.assertEqual(march["bank_outflows_cents"], original["monthly"][0]["bank_outflows_cents"])
        self.assertEqual(result["closed_month_count"], 0)

    def test_manual_projection_cannot_finalize_an_uncollected_closed_month(self):
        manifest = {"observed_on": "2000-03-31", "canonical_source_files": [
            {"provider": "Chase", "account_nickname": "Card", "requested_start": "2000-03-01",
             "requested_end": "2000-03-31", "month_to_date": False}]}
        original = summarize([], manifest)
        entered = manual()
        entered["manuals"]["manual-one"]["date"] = "2000-04-05"
        _, result, _ = project(entered, [], original, manifest,
                               datetime(2000, 5, 5, tzinfo=timezone.utc))
        april = next(row for row in result["monthly"] if row["month"] == "2000-04")
        self.assertTrue(april["partial"])
        self.assertIn("Incomplete source coverage", april["coverage_reasons"])
        self.assertEqual(result["closed_month_count"], 1)

    def test_reimbursement_projection_preserves_completed_month_coverage_and_cash(self):
        from activity import transaction
        purchase = row("purchase", amount=-10000)
        purchase.update(date="2000-03-15", transaction_date="2000-03-15", posted_date="2000-03-15")
        manifest = {"observed_on": "2000-04-05", "canonical_source_files": [
            {"provider": "Chase", "account_nickname": "Card", "requested_start": "2000-03-01",
             "requested_end": "2000-03-31", "month_to_date": True}]}
        original = summarize([transaction(purchase)], manifest)
        tracked = apply_action(empty(), {"op": "claim", "id": "purchase", "person": "Example",
            "amount_cents": 3000}, [purchase], ACCOUNTS)
        _, result, _ = project(tracked, [purchase], original, manifest,
                               datetime(2000, 4, 5, tzinfo=timezone.utc))
        march = result["monthly"][0]
        self.assertFalse(march["partial"])
        self.assertEqual(march["coverage_reasons"], [])
        self.assertEqual(march["bank_outflows_cents"], original["monthly"][0]["bank_outflows_cents"])
        self.assertEqual(march["spending_cents"], 7000)
        self.assertEqual(result["closed_month_count"], 1)

    def test_manual_is_uncleared_and_never_changes_bank_cash_totals(self):
        activity = manual()
        data, summary, info = projection(activity, [])
        self.assertEqual(info["uncleared_cents"], 15400)
        self.assertEqual(data[0]["status"], "uncleared")
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 0)
        self.assertEqual(summary["monthly"][-1]["bank_outflows_cents"], 0)

    def test_unique_match_counts_once_and_keeps_user_category(self):
        activity = reconcile(manual(category="Health & wellness / Membership"), [row()], {})
        self.assertEqual(activity["manuals"]["manual-one"]["matched"], "bank")
        data, summary, info = projection(activity, [row()])
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["category"], "Health & wellness / Membership")
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 15400)
        self.assertEqual(info["uncleared_cents"], 0)

    def test_ambiguous_purchases_and_two_manuals_do_not_auto_match(self):
        first, second = row("a"), row("b")
        activity = reconcile(manual(), [first, second], {})
        self.assertNotIn("matched", activity["manuals"]["manual-one"])
        self.assertEqual(set(activity["manuals"]["manual-one"]["candidates"]), {"a", "b"})
        double = manual(manual(), id="manual-two")
        activity = reconcile(double, [first], {})
        self.assertTrue(all(not m.get("matched") for m in activity["manuals"].values()))

    def test_pending_posts_with_changed_amount_and_new_id(self):
        pending = row("pending", status="pending", amount=-1000, description="Cafe")
        activity = apply_action(empty(), {"op": "enter", "id": "pending", "description": "Cafe", "account": ACCOUNT,
            "date": TODAY, "category": "Dining", "amount_cents": 1200}, [pending], ACCOUNTS)
        data, _, info = projection(activity, [pending])
        self.assertEqual(data[0]["amount_cents"], -1200)
        self.assertEqual(info["uncleared_cents"], 1200)
        posted = row("posted", amount=-1300, description="Cafe with tip")
        activity = reconcile(activity, [posted], {"posted": "pending"})
        self.assertEqual(activity["manuals"]["manual-pending"]["matched"], "posted")
        data, summary, info = projection(activity, [posted])
        self.assertEqual(data[0]["category"], "Dining")
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 1300)
        self.assertEqual(info["uncleared_cents"], 0)

    def test_pending_settles_while_the_enter_request_is_queued(self):
        posted = row("posted", amount=-16000)
        activity = apply_action(empty(), {"op": "enter", "id": "pending", "description": "LOCAL GYM",
            "account": ACCOUNT, "date": TODAY, "category": "Fitness", "amount_cents": 15400},
            [posted], ACCOUNTS, {"posted": "pending"})
        self.assertEqual(activity["manuals"]["manual-pending"]["matched"], "posted")
        _, summary, info = projection(activity, [posted])
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 16000)
        self.assertEqual(info["uncleared_cents"], 0)

    def test_missing_link_is_flagged_not_replaced_with_phantom_spending(self):
        activity = reconcile(manual(), [row()], {})
        activity = reconcile(activity, [], {})
        self.assertTrue(activity["manuals"]["manual-one"]["missing"])
        data, _, info = projection(activity, [])
        self.assertFalse(data)
        self.assertTrue(info["warnings"])

    def test_posted_without_plaid_alias_requires_unique_exact_fallback(self):
        pending = row("pending", status="pending")
        activity = apply_action(empty(), {"op": "enter", "id": "pending", "description": "LOCAL GYM",
            "account": ACCOUNT, "date": TODAY, "category": "Fitness", "amount_cents": 15400}, [pending], ACCOUNTS)
        matched = reconcile(activity, [row("posted")], {})
        self.assertEqual(matched["manuals"]["manual-pending"]["matched"], "posted")
        ambiguous = reconcile(activity, [row("a"), row("b")], {})
        self.assertEqual(ambiguous["manuals"]["manual-pending"]["matched"], "pending")
        self.assertTrue(ambiguous["manuals"]["manual-pending"]["missing"])
        changed = reconcile(activity, [row("posted", amount=-16000)], {})
        self.assertTrue(changed["manuals"]["manual-pending"]["missing"])

    def test_explicit_link_and_unlink_block_automatic_relink(self):
        activity = apply_action(manual(), {"op": "match", "id": "manual-one", "target": "bank"}, [row()], ACCOUNTS)
        activity = apply_action(activity, {"op": "unmatch", "id": "manual-one"}, [row()], ACCOUNTS)
        activity = reconcile(activity, [row()], {})
        self.assertNotIn("matched", activity["manuals"]["manual-one"])
        self.assertEqual(activity["manuals"]["manual-one"]["candidates"], [])

    def test_pending_alias_preserves_unlink_and_removed_claim_choices(self):
        pending = row("pending", status="pending")
        activity = apply_action(manual(), {"op": "match", "id": "manual-one", "target": "pending"}, [pending], ACCOUNTS)
        activity = apply_action(activity, {"op": "unmatch", "id": "manual-one"}, [pending], ACCOUNTS)
        activity["ignored_claims"] = ["pending"]
        activity = reconcile(activity, [row("posted")], {"posted": "pending"})
        self.assertNotIn("matched", activity["manuals"]["manual-one"])
        self.assertIn("posted", activity["manuals"]["manual-one"]["blocked"])
        self.assertIn("posted", activity["ignored_claims"])

    def test_partial_reimbursement_and_cross_account_repayment_preserve_cash(self):
        purchase = row(provider="SoFi", account="checking", amount=-20000)
        receipt = row("receipt", 15400, "Friend Zelle", provider="SoFi", account="checking", kind="unknown_inflow")
        activity = apply_action(empty(), {"op": "claim", "id": "bank", "person": "Friend",
            "amount_cents": 15400}, [purchase, receipt], ACCOUNTS)
        data, summary, info = projection(activity, [purchase, receipt])
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 4600)
        self.assertEqual(summary["monthly"][-1]["bank_outflows_cents"], 20000)
        self.assertEqual(info["owed_cents"], 15400)
        activity = apply_action(activity, {"op": "repay", "id": "bank", "target": "receipt",
            "amount_cents": 15400}, [purchase, receipt], ACCOUNTS)
        data, summary, info = projection(activity, [purchase, receipt])
        self.assertEqual(info["owed_cents"], 0)
        self.assertEqual(summary["monthly"][-1]["other_income_cents"], 0)
        self.assertEqual(summary["monthly"][-1]["unknown_inflows_cents"], 0)
        self.assertEqual(summary["monthly"][-1]["bank_inflows_cents"], 15400)
        self.assertEqual(sum(r["amount_cents"] for r in data), -4600)

    def test_partial_receipt_cannot_be_allocated_twice_or_overpaid(self):
        rows = [row("a"), row("b"), row("r", 15400, kind="unknown_inflow")]
        activity = empty()
        for rid in ("a", "b"):
            activity = apply_action(activity, {"op": "claim", "id": rid, "person": "Friend",
                "amount_cents": 15400}, rows, ACCOUNTS)
        activity = apply_action(activity, {"op": "repay", "id": "a", "target": "r", "amount_cents": 10000}, rows, ACCOUNTS)
        with self.assertRaises(DataError):
            apply_action(activity, {"op": "repay", "id": "b", "target": "r", "amount_cents": 6000}, rows, ACCOUNTS)
        with self.assertRaises(DataError):
            apply_action(activity, {"op": "claim", "id": "a", "person": "Friend", "amount_cents": 9000}, rows, ACCOUNTS)
        _, _, info = projection(activity, rows)
        self.assertEqual(info["owed_cents"], 20800)

    def test_pending_claim_follows_alias_and_manual_claim_follows_match(self):
        pending = row("pending", status="pending")
        activity = apply_action(empty(), {"op": "claim", "id": "pending", "person": "Friend",
            "amount_cents": 15400}, [pending], ACCOUNTS)
        activity = reconcile(activity, [row("posted")], {"posted": "pending"})
        self.assertEqual(activity["claims"]["pending"]["transaction"], "posted")
        _, summary, info = projection(activity, [row("posted")])
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 0)
        activity = apply_action(manual(), {"op": "claim", "id": "manual-one", "person": "Friend",
            "amount_cents": 15400}, [], ACCOUNTS)
        activity = reconcile(activity, [row()], {})
        _, summary, info = projection(activity, [row()])
        self.assertEqual(info["claims"][0]["transaction"], "bank")
        self.assertEqual(summary["monthly"][-1]["spending_cents"], 0)

    def test_removed_receipt_and_reduced_charge_require_review(self):
        rows = [row(), row("r",15400,kind="unknown_inflow")]
        activity = apply_action(empty(), {"op": "claim", "id": "bank", "person": "Friend", "amount_cents": 15400}, rows, ACCOUNTS)
        activity = apply_action(activity, {"op": "repay", "id": "bank", "target": "r", "amount_cents": 15400}, rows, ACCOUNTS)
        _, _, info = projection(activity, [row(amount=-10000)])
        self.assertTrue(info["claims"][0]["needs_review"])
        self.assertEqual(info["owed_cents"], 0)
        self.assertEqual(info["claims"][0]["owed_cents"], 15400)

    def test_shared_receipt_amount_change_flags_all_allocations_without_breaking_sync(self):
        rows = [row("a"), row("b"), row("r", 15400, kind="unknown_inflow")]
        activity = empty()
        for rid in ("a", "b"):
            activity = apply_action(activity, {"op": "claim", "id": rid, "person": "Friend",
                "amount_cents": 15400}, rows, ACCOUNTS)
            activity = apply_action(activity, {"op": "repay", "id": rid, "target": "r",
                "amount_cents": 7700}, rows, ACCOUNTS)
        rows[-1]["amount_cents"] = 10000
        _, summary, info = projection(activity, rows)
        self.assertTrue(all(c["needs_review"] for c in info["claims"]))
        self.assertEqual(summary["monthly"][-1]["unknown_inflows_cents"], 10000)

    def test_entered_claim_has_one_canonical_identity_and_unclaim_stays_removed(self):
        pending = row("pending", status="pending")
        activity = apply_action(empty(), {"op": "claim", "id": "pending", "person": "Friend",
            "amount_cents": 15400}, [pending], ACCOUNTS)
        activity = apply_action(activity, {"op": "enter", "id": "pending", "description": "LOCAL GYM",
            "account": ACCOUNT, "date": TODAY, "category": "Fitness", "amount_cents": 15400}, [pending], ACCOUNTS)
        self.assertEqual(set(activity["claims"]), {"manual-pending"})
        activity = reconcile(activity, [row("posted")], {"posted": "pending"})
        activity = apply_action(activity, {"op": "claim", "id": "posted", "person": "Friend",
            "amount_cents": 15400, "recurring": True}, [row("posted")], ACCOUNTS)
        self.assertEqual(set(activity["claims"]), {"manual-pending"})
        with self.assertRaises(DataError):
            apply_action(activity, {"op": "unmatch", "id": "manual-pending"}, [row("posted")], ACCOUNTS)
        activity = apply_action(activity, {"op": "unclaim", "id": "manual-pending"}, [row("posted")], ACCOUNTS)
        self.assertIn("posted", activity["ignored_claims"])

    def test_payroll_and_stock_receipts_are_not_repayments(self):
        activity = apply_action(empty(), {"op": "claim", "id": "bank", "person": "Friend",
            "amount_cents": 15400}, [row()], ACCOUNTS)
        for receipt in (row("r", 15400, kind="asset_funding"), row("r", 15400, kind="income")):
            receipt["category"] = "Payroll take-home"
            with self.assertRaises(DataError):
                apply_action(activity, {"op": "repay", "id": "bank", "target": "r",
                    "amount_cents": 15400}, [row(), receipt], ACCOUNTS)

    def test_recurring_rule_is_exact_and_future_only_and_unclaim_sticks(self):
        activity = apply_action(empty(), {"op": "claim", "id": "bank", "person": "Friend",
            "amount_cents": 15400, "recurring": True}, [row()], ACCOUNTS)
        tomorrow = (date.today()+timedelta(days=1)).isoformat()
        future = row("next"); future["date"] = future["transaction_date"] = tomorrow
        different = row("different",amount=-15300); different["date"] = tomorrow
        activity = reconcile(activity, [row("old"), future, different], {})
        self.assertEqual(set(activity["claims"]), {"bank", "next"})
        activity = apply_action(activity, {"op": "unclaim", "id": "next"}, [future], ACCOUNTS)
        activity = reconcile(activity, [future], {})
        self.assertNotIn("next", activity["claims"])

    def test_invalid_operations_and_idempotence(self):
        for action in ({"op": "bad", "id": "a"}, {"op": "add", "id": "a"},
                       {"op": "claim", "id": "a", "person": "Friend", "amount_cents": True}):
            with self.assertRaises(DataError):
                validate(action)
        first = manual(request_id="request-one")
        self.assertEqual(manual(first, request_id="request-one"), first)
        with self.assertRaises(DataError):
            apply_action(empty(), {"op": "claim", "id": "bank", "person": "Friend", "amount_cents": 20000}, [row()], ACCOUNTS)

    def test_edit_cannot_make_an_entered_claim_larger_than_its_purchase(self):
        activity = apply_action(manual(), {"op": "claim", "id": "manual-one", "person": "Friend",
            "amount_cents": 15400}, [], ACCOUNTS)
        with self.assertRaises(DataError):
            apply_action(activity, {"op": "edit", "id": "manual-one", "description": "LOCAL GYM",
                "account": ACCOUNT, "category": "Fitness", "date": TODAY, "amount_cents": 10000}, [], ACCOUNTS)
        old = { "op": "edit", "id": "manual-one", "description": "LOCAL GYM", "account": ACCOUNT,
            "category": "Fitness", "date": (date.today()-timedelta(days=366)).isoformat(), "amount_cents": 15400}
        self.assertEqual(validate(old)["date"], old["date"])
