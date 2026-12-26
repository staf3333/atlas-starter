from datetime import date
import unittest

from analyze import DataError, Transaction
import user_edits


def txn(identity="a", amount=-500, description="COFFEE SHOP 12345", kind="unknown_outflow",
        category="Unclassified", status="posted"):
    return Transaction(id=identity, provider="Chase", account="Card", date=date(2026, 9, 1),
                       transaction_date=date(2026, 9, 1), posted_date=date(2026, 9, 1), amount_cents=amount,
                       description=description, source="test", source_row=1, kind=kind, category=category,
                       status=status)


class UserEditTests(unittest.TestCase):
    def test_record_beats_merchant_rule_and_kinds_follow_direction(self):
        rows = [txn("a"), txn("b"), txn("c", amount=300)]
        edits = user_edits.merge(None, [
            {"id": "b", "scope": "merchant", "type": "spending", "category": "Coffee", "merchant": "out:COFFEE SHOP"},
            {"id": "a", "scope": "one", "type": "spending", "category": "Gifts"}], "now")
        changed = user_edits.apply(rows, edits)
        self.assertEqual(changed, {"a": "record", "b": "merchant"})
        self.assertEqual((rows[0].kind, rows[0].category, rows[0].confidence), ("expense", "Gifts", "user_confirmed"))
        self.assertEqual((rows[1].kind, rows[1].category), ("expense", "Coffee"))
        self.assertEqual(rows[2].kind, "unknown_outflow")  # money in has a different merchant key

    def test_refunds_income_and_transfers(self):
        refund, pay, move = txn("r", 900), txn("p", 900, "EMPLOYER"), txn("m", -900, "TRANSFER")
        user_edits.apply([refund, pay, move], user_edits.merge(None, [
            {"id": "r", "type": "spending", "category": "Dining"},
            {"id": "p", "type": "income", "category": "Side work"},
            {"id": "m", "type": "transfer", "category": "Savings"}], "now"))
        self.assertEqual([refund.kind, pay.kind, move.kind], ["refund", "income", "internal_transfer"])
        out = txn("o")
        user_edits.apply([out], {"version": 1, "records": {"o": {"type": "income", "category": "X"}}, "merchants": {}})
        self.assertEqual(out.kind, "unknown_outflow")

    def test_locked_rows_and_undo(self):
        card = txn("k", kind="card_payment", category="Card payments")
        pending = txn("p", status="pending")
        edits = user_edits.merge(None, [{"id": "k", "type": "spending", "category": "X"},
                                        {"id": "p", "type": "spending", "category": "X"}], "now")
        self.assertEqual(user_edits.apply([card, pending], edits), {})
        undone = user_edits.merge(edits, [{"id": "k", "type": "auto"}], "now")
        self.assertNotIn("k", undone["records"])

    def test_validation(self):
        for bad in ([], [{"id": "a b", "type": "spending", "category": "X"}],
                    [{"id": "a", "type": "expense", "category": "X"}],
                    [{"id": "a", "type": "spending", "category": ""}],
                    [{"id": "a", "type": "spending", "category": "x" * 61}],
                    [{"id": "a", "type": "spending", "category": "bad\nname"}],
                    [{"id": "a", "scope": "merchant", "type": "spending", "category": "X", "merchant": "COFFEE"}],
                    [{"id": "a", "type": "spending", "category": "X"}] * 201):
            with self.assertRaises(DataError):
                user_edits.validate_changes(bad)
        with self.assertRaises(DataError):
            user_edits.apply([], {"version": 2})


if __name__ == "__main__":
    unittest.main()
