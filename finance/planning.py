"""Cash readiness, dated bill/event references and hypothetical scenarios."""
import math
from datetime import date
from decimal import Decimal
from analyze import CONSUMPTION, DataError
from categories import canonical
from markdown_inputs import table, money_or_unknown
from stock import quantity, share_text


def scenario_coefficients(snapshot: dict, max_years: int = 20) -> dict:
    if type(max_years) is not int or not 1 <= max_years <= 50:
        raise DataError("Scenario horizon must be between one and fifty years")
    investment_buckets = {"Retirement", "Taxable investments", "HSA (restricted)"}
    if snapshot["unvalued_rows"]:
        return {"enabled": False, "reason": "A balance-sheet valuation is missing."}
    if any(row["asset_type"] == "unknown" for row in snapshot["holdings"]):
        return {"enabled": False, "reason": "Current taxable holdings/cash are not reconciled."}
    base = sum(row["value_cents"] for row in snapshot["buckets"]
               if row["name"] in investment_buckets) - snapshot["taxable_cash_cents"]
    if base < 0:
        raise DataError("Approximate investment base is negative")
    fixed_other = snapshot["net_worth_cents"] - base
    series = []
    for percent in (0, 4, 7):
        rate = percent / 100
        monthly = math.expm1(math.log1p(rate) / 12) if rate else 0
        points = []
        for year in range(max_years + 1):
            months = year * 12
            factor = math.expm1(months * math.log1p(monthly)) / monthly if monthly else months
            points.append({"year": year, "baseline_cents": base * (1 + rate) ** year + fixed_other,
                           "monthly_contribution_factor": factor})
        series.append({"return_percent": percent, "points": points})
    return {
        "enabled": True, "investment_base_cents": base, "fixed_other_net_assets_cents": fixed_other,
        "series": series, "max_years": max_years,
        "assumptions": [
            "Hypothetical net NEW invested additions after spending; not transfers of existing assets.",
            "Illustrative effective annual returns of 0%, 4%, 7%; not forecasts or promises.",
            "Contributions at month end; returns applied to approximate investment-account totals.",
            "Brokerage cash excluded, but retirement/HSA account cash is not separately broken out.",
            "Other net assets and liabilities held fixed; debt amortization, taxes, fees and career changes excluded.",
            "Retirement/HSA wealth is not the same as after-tax spending cash.",
            "Browser inputs are temporary and do not change the recorded financial plan.",
        ],
    }



def nonnegative_amount(value: str, label: str) -> int | None:
    amount = money_or_unknown(value)
    if amount is not None and not 0 <= amount <= 2**53 - 1:
        raise DataError(f"{label} must be nonnegative, safely representable cents or Unknown")
    return amount



def cash_readiness(cash: int | None, bills: int | None, taxes: int | None,
                   reserve: int | None, travel_cash: int | None, bookings: int | None) -> dict:
    inputs = {"Cash held": cash, "Non-travel bills": bills, "Additional tax holdback": taxes,
              "Emergency reserve target": reserve, "Earmarked travel cash": travel_cash,
              "Unpaid travel bookings": bookings}
    if any(value is not None and (type(value) is not int or not 0 <= value <= 2**53 - 1)
           for value in inputs.values()):
        raise DataError("Cash readiness needs nonnegative, safely representable integer cents or unknown values")
    missing = [name for name, value in inputs.items() if value is None]
    travel_holdback = max(travel_cash, bookings) if travel_cash is not None and bookings is not None else None
    if not missing and bills + taxes + reserve + travel_holdback > 2**53 - 1:
        raise DataError("Combined cash reservations exceed the safely representable range")
    headroom = cash - bills - taxes - reserve - travel_holdback if not missing else None
    return {"inputs": inputs, "missing": missing, "travel_holdback_cents": travel_holdback,
            "headroom_cents": headroom}



def control_center_data(text: str, snapshot: dict, profile: dict, stock: dict | None,
                        view_date: str, transactions: list[dict] | None = None) -> dict:
    today = date.fromisoformat(view_date)
    cash_rows = table(text, "Cash planning inputs", required=bool(text))
    cash_inputs = {row["Input"]: row["Value"] for row in cash_rows}
    if len(cash_inputs) != len(cash_rows):
        raise DataError("Duplicate cash planning input")
    allowed = {"Observation date", "Non-travel bills", "Additional tax holdback",
               "Emergency reserve target", "Unpaid travel bookings", "Travel spent this allowance",
               "Travel allowance start", "Travel allowance end"}
    if cash_inputs.keys() - allowed:
        raise DataError("Unsupported cash planning input")
    observed = cash_inputs.get("Observation date")
    if observed and date.fromisoformat(observed) > today:
        raise DataError("Cash planning observation is in the future")
    if text and not observed:
        raise DataError("Cash planning needs an observation date")
    def amount(name: str) -> int | None:
        return nonnegative_amount(cash_inputs.get(name, "Unknown"), name)

    bills = amount("Non-travel bills")
    budget = profile["travel"]
    travel_cash = budget["funded_cash_cents"] if budget else None
    bookings, spent = amount("Unpaid travel bookings"), amount("Travel spent this allowance")
    if spent is not None or bookings is not None:
        if not budget or any(cash_inputs.get(f"Travel allowance {key}") != budget[key]
                             for key in ("start", "end")):
            raise DataError("Travel usage must identify the same allowance period as the profile")
    ready = cash_readiness(snapshot["cash_before_bills_cents"], bills,
                           amount("Additional tax holdback"), amount("Emergency reserve target"),
                           travel_cash, bookings)
    period_status = "Not chosen" if not budget else (
        "Not started" if view_date < budget["start"] else
        "Ended; review allowance" if view_date > budget["end"] else "Active allowance")
    captured_spent = None
    if budget and spent is None and transactions is not None and period_status != "Not started":
        upper_bound = min(budget["end"], view_date)
        captured_spent = sum(
            -row["amount_cents"] for row in transactions
            if row.get("status") == "posted" and not row.get("duplicate_of")
            and row.get("kind") in CONSUMPTION
            and budget["start"] <= row["date"] <= upper_bound
            and (canonical(row.get("category", "")) == "Travel"
                 or canonical(row.get("category", "")).startswith("Travel / "))
        )
    travel = {"spent_cents": spent, "booked_cents": bookings, "funded_cash_cents": travel_cash,
              "remaining_allowance_cents": budget["annual_cents"] - spent - bookings
              if budget and spent is not None and bookings is not None else None,
              "uncommitted_cash_cents": travel_cash - bookings
              if travel_cash is not None and bookings is not None else None,
              "period_status": period_status}
    if captured_spent is not None and budget:
        travel["captured_spent_cents"] = captured_spent
        travel["captured_remaining_allowance_cents"] = budget["annual_cents"] - captured_spent
    bills_watch = []
    seen_bills = set()
    for row in table(text, "Bill watch", required=False):
        scheduled, recorded = date.fromisoformat(row["Date"]), date.fromisoformat(row["Observed"])
        if recorded > today:
            raise DataError("Bill observation is in the future")
        value = nonnegative_amount(row["Amount USD"], "Bill amount")
        identity = (row["Date"], row["Item"])
        if identity in seen_bills:
            raise DataError("Duplicate bill watch reference")
        seen_bills.add(identity)
        bills_watch.append({"date": scheduled.isoformat(), "label": row["Item"], "value_cents": value,
                            "observed": recorded.isoformat(), "note": row["Basis"],
                            "status": "Date reached; check payment" if scheduled <= today else "Check before due date"})
    bills_watch.sort(key=lambda row: (row["date"], row["label"]))
    events = []
    seen = set()
    for row in table(text, "Stock events", required=False):
        event_date, observed_date = date.fromisoformat(row["Date"]), date.fromisoformat(row["Observed"])
        kind, status = row["Kind"], row["Status"]
        if kind not in {"espp_purchase", "stock_sale", "cash_received"}:
            raise DataError("Unsupported stock calendar event kind")
        if status not in {"planned", "confirmed", "cancelled"}:
            raise DataError("Unsupported stock calendar event status")
        if observed_date > today or (status == "confirmed" and event_date > observed_date):
            raise DataError("Stock event cannot be confirmed before it occurs")
        identity = (row["Date"], kind, row["Item"])
        if identity in seen:
            raise DataError("Duplicate stock calendar event")
        seen.add(identity)
        value = nonnegative_amount(row["Amount USD"], "Stock event value")
        if kind == "cash_received" and status == "confirmed" and value is None:
            raise DataError("Confirmed stock cash receipt needs an amount")
        if status == "cancelled":
            continue
        events.append({"date": event_date.isoformat(), "kind": kind, "label": row["Item"],
                       "value_cents": value, "shares": None, "observed": observed_date.isoformat(),
                       "note": row["Basis"], "status": status,
                       "state": "Recorded event; not added to balances" if status == "confirmed" else (
                           "Date reached; confirmation needed" if event_date <= today else "Planned; not cash")})
    if stock:
        grouped = {}
        for row in stock["schedule"]:
            if row["date"] > stock["as_of"]:
                grouped[row["date"]] = grouped.get(row["date"], Decimal(0)) + quantity(row["shares"])
        for event_date, shares in sorted(grouped.items()):
            events.append({"date": event_date, "kind": "rsu_vest", "label": f"{stock['symbol']} RSU vest",
                           "value_cents": None, "shares": share_text(shares), "observed": stock["as_of"],
                           "note": "Gross scheduled shares; eligibility, withholding, sale and settlement still matter.",
                           "status": "planned", "state": "Date reached; confirm actual vest" if event_date <= view_date else "Scheduled; not cash"})
    events.sort(key=lambda row: (row["date"], row["label"]))
    return {"view_date": view_date, "planning_date": observed, "readiness": ready,
            "travel": travel, "bills": bills_watch, "stock_events": events,
            "listed_bill_total_cents": sum(row["value_cents"] for row in bills_watch
                                           if row["value_cents"] is not None)}
