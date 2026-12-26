"""Observed payroll/stock channels; not retained savings or forecasts."""
from datetime import date, timedelta
from decimal import Decimal
from analyze import DataError
from stock import quantity, rounded, share_text


def next_month(value: date) -> date:
    return date(value.year + value.month // 12, value.month % 12 + 1, 1)



def investment_flow_data(spending: dict, payroll: dict | None, stock: dict | None) -> dict:
    closed = sorted((row for row in spending["monthly"] if not row["partial"]),
                    key=lambda row: row["month"])
    count = len(closed)
    period = f"{closed[0]['month']} to {closed[-1]['month']} ({count} complete months)" if count else "No complete months"
    average = lambda total: rounded(Decimal(total) / count) if count else None
    spending_average = average(sum(row["spending_cents"] for row in closed))
    components, ytd = [], []
    if payroll:
        if payroll["advice_date"] > spending["as_of"]:
            raise DataError("Paystub is later than the dashboard's collected records")
        factor = Decimal(payroll["checks_per_year"]) / 12
        current = lambda key: rounded(Decimal(payroll[key]["current_cents"]) * factor)
        employee = payroll["retirement"]["current_cents"] + payroll["employee_hsa"]["current_cents"]
        if employee + payroll["espp_contributions"]["current_cents"] != payroll["employee_payroll_allocations_current_cents"]:
            raise DataError("Employee payroll investment allocations do not reconcile")
        payroll_period = f"Current-check monthly equivalent; advice {payroll['advice_date']}"
        components.extend([
            {"name": "Employee 401(k) + HSA", "value_cents": rounded(Decimal(employee) * factor),
             "period": payroll_period, "color": "#3fb950", "kind": "long_term"},
            {"name": "Employer 401(k) match", "value_cents": current("employer_401k_match"),
             "period": payroll_period, "color": "#79c0ff", "kind": "long_term"},
            {"name": "ESPP contributions", "value_cents": current("espp_contributions"),
             "period": payroll_period + "; may be sold to fund bills", "color": "#d29922", "kind": "stock_plan"},
        ])
        ytd = [{"name": name, "value_cents": value} for name, value in [
            ("Employee 401(k)", payroll["retirement"]["ytd_cents"]),
            ("Employee HSA", payroll["employee_hsa"]["ytd_cents"]),
            ("Employer 401(k)", payroll["employer_401k_match"]["ytd_cents"]),
            ("Employer HSA", payroll["employer_hsa_ytd_cents"]),
            ("ESPP contributions (before sales)", payroll["espp_contributions"]["ytd_cents"]),
        ]]
    if stock and count:
        stock_as_of = date.fromisoformat(stock["as_of"])
        stock_closed = [row for row in closed
                        if next_month(date.fromisoformat(row["month"] + "-01")) - timedelta(days=1) <= stock_as_of]
        if not stock_closed:
            raise DataError("Stock export does not cover all complete spending months")
        stock_months = {row["month"] for row in stock_closed}
        stock_count = len(stock_closed)
        stock_period = f"{stock_closed[0]['month']} to {stock_closed[-1]['month']} ({stock_count} complete months)"
        actual = [row for row in stock["transactions"] if row["date"][:7] in stock_months]
        components.append({"name": "RSU deliveries after withholding",
                           "value_cents": rounded(Decimal(sum(row["net_delivery_value_cents"] for row in actual)) / stock_count),
                           "period": stock_period + "; value at vest, before subsequent sales",
                           "color": "#bc8cff", "kind": "stock_plan"})
    if stock and payroll:
        actual_ytd = [row for row in stock["transactions"]
                      if row["date"][:4] == payroll["advice_date"][:4] and row["date"] <= payroll["advice_date"]]
        if stock["as_of"] == payroll["advice_date"]:
            if sum(row["gross_cents"] for row in actual_ytd) != payroll["gross_stock_awards_ytd_cents"]:
                raise DataError("Stock export and paystub YTD compensation disagree")
            if sum(row["withholding_cents"] for row in actual_ytd) != payroll["stock_award_tax_offset_ytd_cents"]:
                raise DataError("Stock export and paystub YTD stock withholding disagree")
            ytd.append({"name": "RSU value delivered after withholding (before sales)",
                        "value_cents": sum(row["net_delivery_value_cents"] for row in actual_ytd)})
    outlook = None
    if stock:
        future = [row for row in stock["schedule"] if row["date"] > spending["as_of"]]
        start = next_month(date.fromisoformat(spending["as_of"]))
        upcoming = []
        for _ in range(12):
            key = start.strftime("%Y-%m")
            shares = sum((quantity(row["shares"]) for row in future if row["date"][:7] == key), Decimal(0))
            upcoming.append({"month": key, "shares": share_text(shares)})
            start = next_month(start)
        by_date = {}
        for row in future:
            entry = by_date.setdefault(row["date"], {"shares": Decimal(0), "grants": []})
            entry["shares"] += quantity(row["shares"])
            award = next(item for item in stock["awards"] if item["grant"] == row["grant"])
            entry["grants"].append(award["type"])
        dates = [{"date": key, "shares": share_text(value["shares"]), "grants": value["grants"]}
                 for key, value in sorted(by_date.items())]
        outlook = {"months": upcoming, "vests": dates, "next_vest": dates[0] if dates else None,
                   "next_12_month_shares": share_text(sum((quantity(row["shares"]) for row in upcoming), Decimal(0))),
                   "all_remaining_shares": share_text(sum((quantity(row["shares"]) for row in future), Decimal(0)))}
    return {"spending_average_cents": spending_average, "spending_period": period,
            "components": components,
            "comparison_total_cents": sum(row["value_cents"] for row in components) if payroll and stock and count else None,
            "long_term_monthly_cents": sum(row["value_cents"] for row in components if row["kind"] == "long_term") if payroll else None,
            "retained_investing_cents": None, "ytd_channels": ytd,
            "ytd_date": payroll["advice_date"] if payroll else None, "rsu_outlook": outlook}
