"""Shared category groups for transaction editing and dashboard rollups.

Custom subcategories use ``Group / Name`` in the existing saved category field.
They become reusable when the transaction edit is saved; no private data is needed
to define the built-in catalog.
"""

ALIASES = {
    "Home": "Housing", "Housing and utilities": "Housing",
    "Travel and retreats": "Travel", "Medical and wellness": "Medical",
    "Bills and subscriptions": "Subscriptions", "Bills & subscriptions": "Subscriptions",
    "Services": "Professional services", "Shared spending": "Payment-app purchases",
    "Provider-classified income": "Other income", "Direct deposits": "Other income",
}


def canonical(name):
    if name.startswith("Shared & other / "):
        return "Other / " + name.partition(" / ")[2]
    return ALIASES.get(name, name)


SPENDING_GROUPS = [
    ["Housing", "#58a6ff", ["Housing", "Utilities"]],
    ["Food", "#e3b341", ["Groceries", "Dining"]],
    ["Transportation", "#39c5cf", ["Transport", "Fuel"]],
    ["Travel", "#d2a8ff", ["Travel"]],
    ["Health & wellness", "#3fb950", ["Medical", "Fitness"]],
    ["Bills & subscriptions", "#ffa657", ["Subscriptions", "Insurance", "Fees and interest"]],
    ["Lifestyle", "#f778ba", ["Shopping", "Entertainment", "Personal", "Gifts and donations"]],
    ["Growth & services", "#a5d6ff", ["Education", "Professional services"]],
    ["Other", "#8b949e", ["Payment-app purchases", "Rewards credits"]],
]
OTHER_GROUP = "Other"
REVIEW_LABELS = {"Possible reimbursements", "Unclassified purchases", "Unclassified", "Reimbursements"}
EDIT_GROUPS = SPENDING_GROUPS + [
    ["Income", "#3fb950", ["Payroll take-home", "Bank interest and bonuses", "Other income"]],
    ["Transfers", "#8b949e", ["Own-account transfers", "Brokerage distributions", "Payment-app funding"]],
]


def category_group(name: str) -> str:
    name = canonical(name)
    parent = name.partition(" / ")[0]
    if parent == "Shared & other":
        return OTHER_GROUP
    return next((group for group, _, names in EDIT_GROUPS if name in names or parent == group), OTHER_GROUP)


def catalog(names=()) -> list[dict]:
    groups = {group: set(categories) for group, _, categories in EDIT_GROUPS}
    for name in names:
        name = canonical(name)
        if name and name not in REVIEW_LABELS:
            groups[category_group(name)].add(name)
    return [{"name": group, "categories": sorted(categories)} for group, categories in groups.items()]
