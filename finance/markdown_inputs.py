"""Strict readers for human-authored finance Markdown tables."""
import re
from analyze import DataError, cents


def section(text: str, heading: str, required: bool = True) -> str:
    matches = list(re.finditer(r"^## (.+)$", text, re.MULTILINE))
    for index in range(len(matches) - 1, -1, -1):
        match = matches[index]
        if match.group(1).strip().startswith(heading):
            end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
            return text[match.end():end]
    if required:
        raise DataError(f"Markdown section is missing: {heading}")
    return ""



def table(text: str, heading: str, required: bool = True) -> list[dict]:
    lines = section(text, heading, required).splitlines()
    rows = []
    headers = None
    for line in lines:
        if not line.strip().startswith("|"):
            if rows:
                break
            continue
        cells = [cell.strip().replace(r"\|", "|")
                 for cell in re.split(r"(?<!\\)\|", line.strip())[1:-1]]
        if headers is None:
            headers = cells
            if len(set(headers)) != len(headers):
                raise DataError(f"Duplicate Markdown columns in {heading}")
            continue
        if all(re.fullmatch(r":?-+:?", cell.replace(" ", "")) for cell in cells):
            continue
        if len(cells) != len(headers):
            raise DataError(f"Malformed Markdown table in {heading}")
        rows.append(dict(zip(headers, cells)))
    if required and not rows:
        raise DataError(f"Markdown table is empty: {heading}")
    return rows



def money_or_unknown(value: str) -> int | None:
    if value.strip().lower() in {"unknown", "unset", "undecided", "n/a", "not recorded"}:
        return None
    return cents(value)
