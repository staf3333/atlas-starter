"""Recorded planning context and verified current-paystub inputs."""
import re
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from analyze import DataError, cents, load_json
from markdown_inputs import section, table, money_or_unknown
from stock import rounded


def travel_allowance(inputs: dict) -> dict | None:
    def value(key: str) -> str:
        return inputs.get(key, {}).get("Value", "Unknown")

    annual = money_or_unknown(value("Annual travel budget"))
    if annual is None:
        return None
    home = money_or_unknown(value("Home / holiday travel allocation"))
    other = money_or_unknown(value("Other travel allocation"))
    funded = money_or_unknown(value("Travel cash already earmarked"))
    if any(amount is not None and amount < 0 for amount in (annual, home, other, funded)):
        raise DataError("Travel allowance and funded cash must be nonnegative")
    if any(amount is not None and amount > annual for amount in (home, other)):
        raise DataError("Travel allocation exceeds the annual allowance")
    if home is not None and other is not None and home + other != annual:
        raise DataError("Home and other travel allocations must equal the annual allowance")
    try:
        start = date.fromisoformat(value("Travel allowance start"))
        end = date.fromisoformat(value("Travel allowance end"))
    except ValueError as error:
        raise DataError("An approved annual travel allowance needs dated start/end inputs") from error
    if start.day != 1 or end != date(start.year + 1, start.month, 1) - timedelta(days=1):
        raise DataError("Annual travel allowance must cover twelve complete calendar months")
    return {"annual_cents": annual, "home_cents": home, "other_cents": other,
            "funded_cash_cents": funded, "monthly_equivalent_cents": rounded(Decimal(annual) / 12),
            "start": start.isoformat(), "end": end.isoformat(),
            "funding_source": value("Travel funding source"),
            "status": inputs["Annual travel budget"]["Status"]}



def profile_data(text: str) -> dict:
    inputs = {row["Input"]: row for row in table(text, "Dashboard planning inputs", required=False)}
    payroll = {row["Input"]: row["Amount / basis"] for row in table(text, "Current payroll")}
    goal = inputs.get("Net-worth milestone")
    target = money_or_unknown(goal["Value"]) if goal else None
    if target is not None and target <= 0:
        raise DataError("A recorded wealth milestone must be positive")

    def age(key: str) -> int | None:
        value = inputs[key]["Value"] if key in inputs else "Unknown"
        if value.lower() in {"unknown", "unset", "not recorded"}:
            return None
        if not re.fullmatch(r"\d+", value):
            raise DataError("Planning ages must be whole numbers or Unknown")
        return int(value)

    current_age, target_age = age("Current age"), age("Target age")
    limits = []
    for key, row in inputs.items():
        match = re.fullmatch(r"(\d{4}) elective deferral limit", key)
        if match:
            limits.append((int(match.group(1)), money_or_unknown(row["Value"])))
    limit_year, limit = max(limits) if limits else (None, None)
    return {
        "goal_cents": target, "goal_status": goal["Status"] if goal else "Not recorded",
        "current_age": current_age, "target_age": target_age,
        "horizon_years": target_age - current_age if current_age is not None and target_age is not None else None,
        "planning_inputs": [{"input": key, **value} for key, value in inputs.items()],
        "annual_base_cents": cents(payroll["Annualized current base rate"]),
        "net_check_cents": cents(payroll["Net on this check"]),
        "monthly_cash_cents": cents(payroll["Twice-monthly net equivalent at this check's settings"]),
        "deferral_limit_cents": limit, "deferral_limit_year": limit_year,
        "confirmed_behavior": section(text, "User-confirmed cash-flow behavior").strip(),
        "projection_inputs_needed": section(text, "Still needed before a reliable projection").strip(),
        "retirement_election_note": section(text, "Retirement election verification", required=False).strip(),
        "travel": travel_allowance(inputs),
    }



def payroll_data(root: Path, profile: dict) -> dict | None:
    paths = sorted((root / "exports").glob("payroll-summary-*.json"))
    if not paths:
        return None
    data = load_json(paths[-1])
    gross, net = data["gross_earnings"]["current_cents"], data["net_pay"]["current_cents"]
    retirement = data["retirement"]["current_cents"]
    espp, hsa = data["espp_contributions"]["current_cents"], data["employee_hsa"]["current_cents"]
    taxes = data["taxes"]["current_cents"]
    other = gross - net - retirement - espp - hsa - taxes
    if other < 0 or net != profile["net_check_cents"]:
        raise DataError("Paystub and Markdown profile do not reconcile")
    if data["base_salary"]["annualized_current_rate_cents"] != profile["annual_base_cents"]:
        raise DataError("Paystub and profile annualized base rates disagree")
    if data["regular_monthly_cash_equivalent_cents"] != profile["monthly_cash_cents"]:
        raise DataError("Paystub and profile monthly cash equivalents disagree")
    if profile["deferral_limit_year"] != date.fromisoformat(data["advice_date"]).year:
        profile["deferral_limit_cents"] = None
    data["check_segments"] = [
        {"name": "Checking cash", "value_cents": net},
        {"name": "401(k)", "value_cents": retirement},
        {"name": "ESPP", "value_cents": espp},
        {"name": "HSA", "value_cents": hsa},
        {"name": "Taxes", "value_cents": taxes},
        {"name": "Other cash benefits", "value_cents": other},
    ]
    return data
