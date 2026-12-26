"""Owner-confirmed dated cash estimates, separate from source Markdown and bank balances."""
from datetime import date
import re
from analyze import DataError
from planning import cash_readiness

FIELDS = ("Cash held", "Non-travel bills", "Additional tax holdback",
          "Emergency reserve target", "Earmarked travel cash", "Unpaid travel bookings")


def validate(value):
    if not isinstance(value, dict) or set(value) != {"observed", "inputs", "request_id"}:
        raise DataError("Invalid cash plan")
    try:
        observed = date.fromisoformat(value["observed"])
    except (TypeError, ValueError) as error:
        raise DataError("Choose a valid observation date") from error
    if observed > date.today():
        raise DataError("The observation date cannot be in the future")
    inputs = value["inputs"]
    if not isinstance(inputs, dict) or set(inputs) != set(FIELDS):
        raise DataError("Cash plan needs all six fields; use null for unknown")
    if any(amount is not None and (type(amount) is not int or not 0 <= amount <= 2**53 - 1)
           for amount in inputs.values()):
        raise DataError("Cash plan amounts must be nonnegative integer cents or unknown")
    request_id = value["request_id"]
    if not isinstance(request_id, str) or not re.fullmatch(r"[\w-]{1,80}", request_id):
        raise DataError("Invalid cash-plan request ID")
    cash_readiness(*(inputs[field] for field in FIELDS))
    return {"observed": observed.isoformat(), "inputs": dict(inputs), "request_id": request_id}


def apply(control, plan):
    plan = validate(plan)
    control["planning_date"] = plan["observed"]
    control["readiness"] = cash_readiness(*(plan["inputs"][field] for field in FIELDS))
    control["cash_plan"] = plan
