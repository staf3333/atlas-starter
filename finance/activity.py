"""Owner-entered activity and reimbursement links, separate from bank balances."""

from copy import deepcopy
from datetime import date, timedelta
import hashlib
import re

from analyze import CONSUMPTION, DataError, Transaction, merchant_name, summarize


def empty():
    return {"version": 1, "manuals": {}, "claims": {}, "rules": {}, "receipts": [], "failures": [], "ignored_claims": []}


def identity(item, transaction):
    return "plaid-" + hashlib.sha256((item + ":" + transaction).encode()).hexdigest()[:24]


def aliases(state):
    return {identity(key, row["transaction_id"]): identity(key, row["pending_transaction_id"])
            for key, item in state["items"].items() for row in item.get("transactions", {}).values()
            if row.get("pending_transaction_id")}


def text(value, limit=60):
    if not isinstance(value, str) or not value.strip() or len(value) > limit or re.search(r"[\x00-\x1f\x7f]", value):
        raise DataError("Enter a valid name")
    return " ".join(value.split())


def cents(value):
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value <= 100_000_000:
        raise DataError("Enter an amount between $0.01 and $1,000,000")
    return value


def validate(action):
    if not isinstance(action, dict):
        raise DataError("Invalid activity action")
    op = action.get("op")
    allowed = {"add", "enter", "edit", "delete", "match", "unmatch", "claim", "unclaim", "repay", "unrepay", "remove_rule"}
    if op not in allowed:
        raise DataError("Unknown activity action")
    out = {"op": op, "id": text(action.get("id"), 80)}
    if action.get("request_id"):
        out["request_id"] = text(action["request_id"], 80)
    if not re.fullmatch(r"[\w-]{1,80}", out["id"]):
        raise DataError("Invalid activity ID")
    if op in {"add", "enter", "edit"}:
        out.update(description=text(action.get("description"), 120), category=text(action.get("category")),
                   account=text(action.get("account"), 160), date=text(action.get("date"), 10),
                   amount_cents=cents(action.get("amount_cents")))
        try:
            day = date.fromisoformat(out["date"])
        except ValueError as error:
            raise DataError("Invalid transaction date") from error
        if day > date.today() or (op != "edit" and day < date.today() - timedelta(days=365)):
            raise DataError("Manual transactions must be within the past year")
    if op in {"match", "repay", "unrepay"}:
        out["target"] = text(action.get("target"), 80)
    if op == "claim":
        out.update(person=text(action.get("person")), amount_cents=cents(action.get("amount_cents")),
                   recurring=action.get("recurring") is True)
    if op == "repay":
        out["amount_cents"] = cents(action.get("amount_cents"))
    return out


def reconcile(original, rows, pending_aliases):
    activity = deepcopy(original or empty())
    if activity.get("version") != 1:
        raise DataError("Unsupported activity version")
    ignored = set(activity.get("ignored_claims", []))
    activity["ignored_claims"] = sorted(ignored | {new for new, old in pending_aliases.items() if old in ignored})
    by_id = {r["id"]: r for r in rows if not r.get("duplicate_of")}
    used = {m.get("matched") for m in activity["manuals"].values() if m.get("matched")}
    proposals = {}
    for mid, manual in activity["manuals"].items():
        blocked = set(manual.get("blocked", []))
        manual["blocked"] = sorted(blocked | {new for new, old in pending_aliases.items() if old in blocked})
        linked = manual.get("matched")
        exact = next((rid for rid, prior in pending_aliases.items()
                      if prior in {linked, manual.get("pending_id")} and rid in by_id), None)
        if exact and exact not in manual.get("blocked", []) and exact not in used:
            used.discard(linked)
            manual["matched"], manual["match_basis"] = exact, "Plaid pending link"
            used.add(exact)
            linked = exact
        if linked:
            manual["missing"] = linked not in by_id
            if not manual["missing"] or not manual.get("pending_id"):
                continue
        candidates = [r for r in rows if r["id"] not in used and r["id"] not in manual.get("blocked", [])
                      and not r.get("duplicate_of") and r["amount_cents"] == -manual["amount_cents"]
                      and not (mid in activity["claims"] and any(
                          c["transaction"] == r["id"] for c in activity["claims"].values()))
                      and f'{r["provider"]} / {r["account"]}' == manual["account"]
                      and r["kind"] not in {"card_payment", "debt_service", "event"}
                      and abs((date.fromisoformat(r["transaction_date"] or r["date"]) -
                               date.fromisoformat(manual["date"])).days) <= 10]
        manual["candidates"] = [r["id"] for r in candidates]
        # Same amount/date alone is not enough for automatic linking of repeated purchases.
        confident = [r for r in candidates if merchant_name(r["description"]) == merchant_name(manual["description"])]
        if len(candidates) == len(confident) == 1:
            proposals[mid] = confident[0]["id"]
    for mid, rid in proposals.items():
        if list(proposals.values()).count(rid) == 1:
            activity["manuals"][mid].update(matched=rid, match_basis="Account, amount, date and merchant", missing=False)
            if by_id[rid]["status"] == "pending":
                activity["manuals"][mid]["pending_id"] = rid
            used.add(rid)
    # Claims attached to a manual/pending entry follow its final bank record.
    for claim in activity["claims"].values():
        rid = claim["transaction"]
        if rid in activity["manuals"]:
            continue
        replacement = next((new for new, old in pending_aliases.items() if old == rid and new in by_id), None)
        if replacement:
            claim["transaction"] = replacement
    for mid, manual in activity["manuals"].items():
        linked = manual.get("matched")
        direct = next((cid for cid, claim in activity["claims"].items()
                       if claim["transaction"] == linked and cid != mid), None)
        if direct and mid not in activity["claims"]:
            activity["claims"][mid] = {**activity["claims"].pop(direct), "transaction": mid}
    for row in rows:
        if (row["status"] != "posted" or row["amount_cents"] >= 0 or row.get("duplicate_of")
                or row["id"] in activity.get("ignored_claims", [])):
            continue
        if any(c["transaction"] == row["id"] or activity["manuals"].get(c["transaction"], {}).get("matched") == row["id"]
               for c in activity["claims"].values()):
            continue
        account = f'{row["provider"]} / {row["account"]}'
        for rule in activity["rules"].values():
            if (rule["account"] == account and rule["merchant"] == merchant_name(row["description"])
                    and rule["charge_cents"] == -row["amount_cents"] and row["date"] > rule["after"]):
                activity["claims"][row["id"]] = {
                    "transaction": row["id"], "person": rule["person"],
                    "amount_cents": rule["amount_cents"], "payments": {}, "rule": rule["id"]}
                break
    return activity


def apply_action(original, action, rows, accounts, pending_aliases=None):
    action = validate(action)
    activity = deepcopy(original or empty())
    if action.get("request_id") in activity.get("receipts", []):
        return activity
    op, rid = action["op"], action["id"]
    by_id = {r["id"]: r for r in rows}
    manuals, claims = activity["manuals"], activity["claims"]
    if op in {"add", "enter", "edit"}:
        if action["account"] not in accounts:
            raise DataError("Choose a mapped transaction account")
        if op == "edit" and rid not in manuals:
            raise DataError("Manual transaction no longer exists")
        if op == "enter":
            final = next((new for new, old in (pending_aliases or {}).items() if old == rid), rid)
            row = by_id.get(rid) or by_id.get(final)
            if (not row or row["status"] not in {"pending", "posted"} or row["amount_cents"] >= 0
                    or row.get("duplicate_of")
                    or row["kind"] in {"card_payment", "debt_service", "event"}):
                raise DataError("This pending purchase is no longer available")
            if any(m.get("pending_id") == rid or m.get("matched") == row["id"] for m in manuals.values()):
                raise DataError("Pending purchase already entered")
            if action["account"] != f'{row["provider"]} / {row["account"]}':
                raise DataError("Pending purchase account does not match")
        mid = rid if op != "enter" else "manual-" + rid
        if op == "add" and mid in manuals:
            raise DataError("Manual transaction already exists")
        if op == "add" and not mid.startswith("manual-"):
            raise DataError("Invalid manual transaction ID")
        previous = manuals.get(mid, {})
        linked_row = by_id.get(previous.get("matched"))
        if (rid in claims and (not linked_row or linked_row["status"] != "posted")
                and claims[rid]["amount_cents"] > action["amount_cents"]):
            raise DataError("Reduce the reimbursable portion before reducing this purchase amount")
        if previous.get("matched") and action["account"] != previous["account"]:
            raise DataError("Unlink the bank transaction before changing accounts")
        manuals[mid] = {**previous, **{k: action[k] for k in ("description", "category", "account", "date", "amount_cents")}}
        if op == "enter":
            manuals[mid].update(pending_id=rid, matched=row["id"], match_basis="Entered pending charge")
            direct = next((cid for cid, claim in claims.items() if claim["transaction"] in {rid, row["id"]}), None)
            if direct:
                claims[mid] = {**claims.pop(direct), "transaction": mid}
    elif op in {"delete", "unmatch", "match"}:
        if rid not in manuals:
            raise DataError("Manual transaction no longer exists")
        manual = manuals[rid]
        if op == "delete":
            if rid in claims:
                raise DataError("Remove this transaction's reimbursement tracking first")
            del manuals[rid]
        elif op == "unmatch":
            if rid in claims:
                raise DataError("Remove reimbursement tracking before unlinking this purchase")
            linked = manual.pop("matched", None)
            if linked:
                manual.setdefault("blocked", []).append(linked)
            manual.pop("pending_id", None)
        else:
            target = by_id.get(action["target"])
            if (not target or target.get("duplicate_of") or target["amount_cents"] >= 0
                    or target["kind"] in {"card_payment", "debt_service", "event"}
                    or f'{target["provider"]} / {target["account"]}' != manual["account"]):
                raise DataError("Choose a purchase in the same account")
            if any(m.get("matched") == target["id"] for key, m in manuals.items() if key != rid):
                raise DataError("Bank transaction already linked")
            if rid in claims and any(c["transaction"] == target["id"] for c in claims.values()):
                raise DataError("Remove duplicate reimbursement tracking before linking these purchases")
            manual.update(matched=target["id"], match_basis="User linked", missing=False)
            if target["status"] == "pending":
                manual["pending_id"] = target["id"]
    elif op == "claim":
        row = by_id.get(rid)
        manual = manuals.get(rid)
        if not row and not manual:
            raise DataError("Purchase no longer exists")
        charge = manual["amount_cents"] if manual else -row["amount_cents"]
        if row and (row.get("duplicate_of") or row["kind"] in {"card_payment", "debt_service", "event"}):
            raise DataError("Choose a purchase, not a payment or duplicate")
        if not 0 < action["amount_cents"] <= charge:
            raise DataError("Reimbursable portion cannot exceed the charge")
        linked = next((key for key, m in manuals.items() if m.get("matched") == rid), rid)
        previous = claims.get(linked, claims.get(rid, {}))
        if sum(previous.get("payments", {}).values()) > action["amount_cents"]:
            raise DataError("Unlink excess repayments before reducing the reimbursable amount")
        claims.pop(rid, None)
        claims[linked] = {"transaction": linked, "person": action["person"],
                          "amount_cents": action["amount_cents"], "payments": previous.get("payments", {})}
        activity["ignored_claims"] = [x for x in activity.get("ignored_claims", []) if x not in {rid, linked}]
        if action["recurring"]:
            if not row or row["status"] != "posted":
                raise DataError("Recurring rules require a settled bank purchase")
            rule_id = "rule-" + rid
            activity["rules"][rule_id] = {"id": rule_id, "person": action["person"],
                "amount_cents": action["amount_cents"], "charge_cents": charge,
                "account": f'{row["provider"]} / {row["account"]}', "merchant": merchant_name(row["description"]),
                "after": max(date.today().isoformat(), row["date"])}
    elif op == "unclaim":
        if rid not in claims:
            raise DataError("Reimbursement no longer exists")
        activity.setdefault("ignored_claims", []).append(claims[rid]["transaction"])
        matched = manuals.get(claims[rid]["transaction"], {}).get("matched")
        if matched:
            activity["ignored_claims"].append(matched)
        del claims[rid]
    elif op == "remove_rule":
        if rid not in activity["rules"]:
            raise DataError("Rule no longer exists")
        del activity["rules"][rid]
    else:
        if rid not in claims:
            raise DataError("Reimbursement no longer exists")
        claim = claims[rid]
        if op == "unrepay":
            claim["payments"].pop(action["target"], None)
        else:
            row = by_id.get(action["target"])
            if not row or row["status"] != "posted" or row["amount_cents"] <= 0 or row.get("duplicate_of"):
                raise DataError("Choose a settled incoming transaction")
            if row["kind"] in {"asset_funding", "card_payment", "debt_service", "event"} or row["category"] == "Payroll take-home":
                raise DataError("Payroll, investment proceeds and payments cannot be repayments")
            assigned = sum(c["payments"].get(row["id"], 0) for c in claims.values())
            current = claim["payments"].get(row["id"], 0)
            if action["amount_cents"] + assigned - current > row["amount_cents"]:
                raise DataError("Repayment amount exceeds the unallocated receipt")
            if sum(claim["payments"].values()) - current + action["amount_cents"] > claim["amount_cents"]:
                raise DataError("Repayment exceeds the amount owed")
            claim["payments"][row["id"]] = action["amount_cents"]
    if action.get("request_id"):
        activity["receipts"] = (activity.get("receipts", []) + [action["request_id"]])[-50:]
        activity["failures"] = [f for f in activity.get("failures", []) if f["request_id"] != action["request_id"]]
    return activity


def transaction(row):
    values = dict(row)
    for field in ("date", "transaction_date", "posted_date"):
        values[field] = date.fromisoformat(values[field]) if values[field] else None
    return Transaction(**values)


def project(activity, rows, summary, manifest, at):
    """Split excluded portions into transfers: bank cash sums stay identical."""
    data = deepcopy(rows)
    by_id = {r["id"]: r for r in data}
    warnings = []
    for mid, manual in activity["manuals"].items():
        linked = by_id.get(manual.get("matched"))
        if linked:
            linked.update(category=manual["category"], kind="expense", confidence="user_confirmed", review_reason="")
            if linked["status"] == "pending":
                linked["status"] = "uncleared"
                linked["amount_cents"] = -manual["amount_cents"]
            continue
        if manual.get("matched"):
            warnings.append(f"{manual['description']}: linked bank transaction disappeared; review the match.")
            continue
        provider, account = manual["account"].split(" / ", 1)
        row = Transaction(id=mid, provider=provider, account=account, date=date.fromisoformat(manual["date"]),
                          transaction_date=date.fromisoformat(manual["date"]), posted_date=None,
                          amount_cents=-manual["amount_cents"], description=manual["description"],
                          source="manual", source_row=0, status="uncleared", kind="expense",
                          category=manual["category"], confidence="user_confirmed").data()
        data.append(row)
        by_id[mid] = row
    shares = {}
    claims = []
    allocated = {}
    for claim in activity["claims"].values():
        for pid, value in claim["payments"].items():
            allocated[pid] = allocated.get(pid, 0) + value
    for cid, claim in activity["claims"].items():
        origin = claim["transaction"]
        manual = activity["manuals"].get(origin)
        rid = manual.get("matched") or origin if manual else origin
        row = by_id.get(rid)
        share = claim["amount_cents"]
        valid = bool(row and row["amount_cents"] < 0 and share <= -row["amount_cents"] and not row.get("duplicate_of"))
        if valid:
            shares[rid] = shares.get(rid, 0) + share
        paid = 0
        payments = []
        for pid, value in claim["payments"].items():
            payment = by_id.get(pid)
            ok = bool(payment and payment["status"] == "posted" and payment["amount_cents"] >= value
                      and payment["amount_cents"] >= allocated[pid] and not payment.get("duplicate_of")
                      and payment["kind"] not in {"asset_funding", "card_payment", "debt_service", "event"}
                      and payment["category"] != "Payroll take-home")
            if ok:
                shares[pid] = shares.get(pid, 0) + value
                paid += value
            payments.append({"id": pid, "amount_cents": value, "missing": not ok})
        claims.append({"id": cid, **claim, "transaction": rid, "description": row["description"] if row else "Missing purchase",
                       "date": row["date"] if row else "", "paid_cents": paid,
                       "owed_cents": share - paid, "needs_review": not valid or any(p["missing"] for p in payments),
                       "payments": payments})
    for rid, value in shares.items():
        row = by_id[rid]
        if value > abs(row["amount_cents"]):
            raise DataError("Reimbursement allocations exceed a bank transaction")
        excluded = deepcopy(row)
        excluded.update(id="reimb-" + rid, amount_cents=value if row["amount_cents"] > 0 else -value,
                        kind="internal_transfer", category="Reimbursements", confidence="user_confirmed", review_reason="")
        row["amount_cents"] -= excluded["amount_cents"]
        row["review_reason"] = ""
        if row["amount_cents"] == 0:
            row.update(kind="internal_transfer", category="Reimbursements")
        data.append(excluded)
    if activity["manuals"] or activity["claims"]:
        expanded = deepcopy(manifest)
        start = min(r["requested_start"] for r in expanded["canonical_source_files"])
        end = max(summary["as_of"], at.date().isoformat())
        for entry in manifest["canonical_source_files"]:
            if entry["requested_end"] < end:
                expanded["canonical_source_files"].append({**entry,
                    "requested_start": (date.fromisoformat(entry["requested_end"]) + timedelta(days=1)).isoformat(),
                    "requested_end": end, "month_to_date": True})
        for row in data:
            if row["date"] < start:
                raise DataError("Transaction predates the reviewed ledger")
        expanded["observed_on"] = end
        # Calculation ranges from owner entries cannot establish imported coverage.
        summary = {**summary, **summarize([transaction(r) for r in data], expanded,
                                       month_coverage=summary["monthly"])}
    info = {"receipts": activity.get("receipts", []), "failures": activity.get("failures", []),
            "manuals": [{"id": mid, **m} for mid, m in activity["manuals"].items()],
            "claims": claims, "rules": list(activity["rules"].values()), "warnings": warnings,
            "owed_cents": sum(c["owed_cents"] for c in claims if not c["needs_review"]),
            "uncleared_cents": -sum(r["amount_cents"] for r in data if r["status"] == "uncleared" and r["kind"] in CONSUMPTION)}
    return data, summary, info
