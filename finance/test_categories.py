import unittest

from analyze import CATEGORY_MAP, MERCHANTS
from categories import REVIEW_LABELS, canonical, catalog, category_group
from live_data import PURCHASES
from user_edits import apply, merge
from test_user_edits import txn


class CategoryTests(unittest.TestCase):
    def test_catalog_includes_unused_builtin_and_existing_custom_categories(self):
        groups = catalog(["Food / Coffee", "Legacy custom"])
        names = {c for g in groups for c in g["categories"]}
        self.assertTrue({canonical(c) for c in CATEGORY_MAP.values()} - REVIEW_LABELS <= names)
        self.assertTrue({canonical(c) for c in PURCHASES.values()} - REVIEW_LABELS <= names)
        self.assertTrue({canonical(c) for _, _, c in MERCHANTS} - REVIEW_LABELS <= names)
        self.assertIn("Food / Coffee", next(g["categories"] for g in groups if g["name"] == "Food"))
        self.assertIn("Legacy custom", next(g["categories"] for g in groups if g["name"] == "Other"))
        self.assertTrue(REVIEW_LABELS.isdisjoint({c for g in catalog(REVIEW_LABELS) for c in g["categories"]}))

    def test_subcategory_roundtrips_through_saved_edits_and_group_rollup(self):
        transaction = txn()
        edits = merge(None, [{"id": transaction.id, "type": "spending", "category": "Food / Coffee"}], "now")
        apply([transaction], edits)
        self.assertEqual(transaction.category, "Food / Coffee")
        self.assertEqual(category_group(transaction.category), "Food")
        self.assertEqual(category_group("Unknown / Coffee"), "Other")
        self.assertEqual(category_group("Shared & other / Coffee"), "Other")
        self.assertEqual(category_group("Dining"), "Food")

    def test_aliases_are_canonical_in_catalog_without_changing_source_edits(self):
        names = {c for g in catalog(["Home", "Travel and retreats", "Bills and subscriptions", "Shared & other / Coffee"]) for c in g["categories"]}
        self.assertFalse({"Home", "Travel and retreats", "Bills and subscriptions"} & names)
        self.assertTrue({"Housing", "Travel", "Subscriptions", "Other / Coffee"} <= names)
        edits = merge(None, [{"id": "bank", "type": "spending", "category": "Home"}], "now")
        self.assertEqual(edits["records"]["bank"]["category"], "Home")
