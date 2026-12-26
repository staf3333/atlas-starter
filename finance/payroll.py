#!/usr/bin/env python3
"""Extract and reconcile one calendar year of earnings-statement PDFs into private JSON.

Column positions come from each statement's own header words (monospaced Courier
amounts are right-aligned), so a printed amount is assigned to "This Period",
"Year-to-Date" or "Hours" only when its position unambiguously matches. Blank
cells stay null; YTD-only activity is reported as such, never filled in.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from analyze import DataError, cents, inside, load_json, write_private


SCHEMA_VERSION = 1
AMOUNT = re.compile(r"(?:\d{1,3}(?:,\d{3})+|\d+)\.\d\d-?")
SPAN = re.compile(r"\d\d/\d\d-\d\d/\d\d")
TOKENS = re.compile(
    rb"/(F\d+)\s+[-\d.]+\s+Tf"
    rb"|([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm"
    rb"|\[\(((?:\\.|[^\\)])*)\)\]\s*TJ", re.S)
MONOSPACE = {"F4", "F5"}
COURIER_ADVANCE = 0.6
SPLIT_X = 340.0
BODY_TOP, STUB_ZONE, STUB_MARGIN = 590.0, 300.0, 10.0
COLUMN_TOLERANCE = 15.0
LEFT_SECTIONS = {"Taxes": "taxes", "Benefits": "benefits", "Other": "other"}
RIGHT_SECTIONS = {
    "Retirement": "retirement", "Net Pay Distribution": "deposits",
    "Other Benefits and Information": "info", "Personal Time Balance": "time_balance",
}
BOILERPLATE = {"* Excluded from Federal Taxable Wages",
               "Federal taxable wage calculator", "aka.ms/fedtaxablewages",
               "The following earnings from prior pay periods are being",
               "paid in this period and included in the Earnings on page 1", "(bolded lines)"}
TOTALS = {"earnings": "Total Earnings", "taxes": "Total Taxes", "retirement": "Total Retirement",
          "benefits": "Total Benefits", "other": "Total Other"}

# name: (section, label matcher, orientation). "outflow" fields are reported as positive
# amounts taken from pay (the negated printed value); "signed" keeps the printed sign.
FIELDS = {
    "base_salary": ("earnings", "Base Salary", "inflow"),
    "gross_earnings": ("earnings", "Total Earnings", "inflow"),
    "rsu_gross_income": ("earnings", "Stock Award Income", "inflow"),
    "signing_bonus": ("earnings", "Signing Bonus", "inflow"),
    "reward_bonus": ("earnings", "Reward Bonus", "inflow"),
    "taxes_total": ("taxes", "Total Taxes", "outflow"),
    "employee_401k_pretax": ("retirement", "401K Pre Tax", "outflow"),
    "employee_401k_roth_label": ("retirement", "401K Roth", "outflow"),
    "employee_401k_aftertax_label": ("retirement", "401K After Tax", "outflow"),
    "employee_401k_total": ("retirement", "Total Retirement", "outflow"),
    "employee_hsa": ("benefits", "HSA EE Contribution", "outflow"),
    "espp_contributions": ("benefits", "ESPP", "outflow"),
    "benefits_total": ("benefits", "Total Benefits", "outflow"),
    "rsu_tax_offset": ("other", "Stock Award Taxes Offset", "inflow"),
    "rsu_income_offset": ("other", "Stock Award Income Offset", "outflow"),
    "other_total": ("other", "Total Other", "signed"),
    "net_pay": ("net", "Net Pay", "inflow"),
    "employer_401k_match": ("info", "401KEmployerMatch", "inflow"),
    "employer_hsa": ("info", re.compile(r"HSA ER\b.*"), "inflow"),
    "espp_disqualifying_disposition_info": ("info", "ESPP Disq Disp", "inflow"),
}
CAVEATS = [
    "Amounts are copied from printed statement cells; blank cells are null, not zero.",
    "current_cents is printed 'This Period'; ytd_delta_cents is arithmetic between consecutive "
    "statements and is only defined when both statements print the line.",
    "Annual totals use the last statement's Year-to-Date column; they are cross-checked, not replaced, "
    "by sums of per-period cells.",
    "401(k) Roth / After Tax field names repeat the statement label; plan treatment is not inferred.",
    "Employer HSA lines may be YTD-only lump sums; their timing comes from YTD changes, not printed "
    "period amounts.",
    "RSU income and offsets are payroll tax-reporting lines, not cash; share counts, prices and sales "
    "are not on the statement.",
    "ESPP is employee payroll contribution before any purchase or sale; ESPP Disq Disp is an "
    "informational imputed-income line, not cash.",
    "Hours are recorded as printed; no pay rate or annual salary is derived.",
]


@dataclass(frozen=True)
class Word:
    page: int
    font: str
    size: float
    x: float
    y: float
    text: str

    @property
    def right(self) -> float:
        return self.x + COURIER_ADVANCE * self.size * len(self.text.rstrip("-"))


def stream_words(data: bytes, page: int) -> list[Word]:
    font, matrix, words = None, None, []
    for match in TOKENS.finditer(data):
        if match.group(1):
            font = match.group(1).decode()
        elif match.group(2):
            matrix = [float(match.group(i)) for i in range(2, 8)]
        else:
            if matrix is None or font is None:
                raise DataError("Statement text appears before its font or position")
            text = re.sub(rb"\\(.)", rb"\1", match.group(8)).decode("latin-1").strip()
            if text and "\x00" not in text:
                words.append(Word(page, font, matrix[0], matrix[4], matrix[5], text))
    return list(dict.fromkeys(words))


def pdf_words(path: Path) -> tuple[list[Word], int]:
    try:
        from pypdf import PdfReader
    except ImportError as error:
        raise DataError("Payroll PDF extraction needs the local pypdf package") from error
    reader = PdfReader(str(path))
    if reader.is_encrypted:
        raise DataError(f"Encrypted payroll statement is not supported: {path.name}")
    words = []
    for number, page in enumerate(reader.pages):
        contents = page.get_contents()
        if contents is not None:
            words.extend(stream_words(contents.get_data(), number))
    return words, len(reader.pages)


def money(text: str) -> int:
    return -cents(text[:-1]) if text.endswith("-") else cents(text)


def is_amount(word: Word) -> bool:
    return word.font in MONOSPACE and AMOUNT.fullmatch(word.text) is not None


def rows(words: list[Word]) -> dict[tuple[int, str], list[list[Word]]]:
    grouped: dict[tuple[int, str, float], list[Word]] = defaultdict(list)
    for word in words:
        grouped[(word.page, "left" if word.x < SPLIT_X else "right", round(word.y, 1))].append(word)
    result: dict[tuple[int, str], list[list[Word]]] = defaultdict(list)
    for key in sorted(grouped, key=lambda k: (k[0], k[1], -k[2])):
        result[key[:2]].append(sorted(grouped[key], key=lambda w: w.x))
    return result


def header_columns(row: list[Word]) -> dict[str, float]:
    names = {"Rate": "rate", "Hours": "hours", "Period": "current", "Year-to-Date": "ytd", "Amount": "amount"}
    return {names[w.text]: w.right for w in row if w.text in names and w.font in MONOSPACE}


def column(word: Word, columns: dict[str, float]) -> str | None:
    ranked = sorted((abs(word.right - edge), name) for name, edge in columns.items())
    if not ranked or ranked[0][0] > COLUMN_TOLERANCE:
        return None
    if len(ranked) > 1 and ranked[1][0] - ranked[0][0] < COLUMN_TOLERANCE:
        return None
    return ranked[0][1]


def split_row(row: list[Word]) -> tuple[str, list[Word], str]:
    amounts = [w for w in row if is_amount(w)]
    first = row.index(amounts[0]) if amounts else len(row)
    label = " ".join(w.text for w in row[:first])
    tail = " ".join(w.text for w in row[first:] if not is_amount(w))
    return label, amounts, tail


def parse_header(words: list[Word]) -> dict:
    text = {}
    for key, row in rows([w for w in words if w.page == 0 and w.y > BODY_TOP]).items():
        for line in row:
            text[" ".join(w.text for w in line)] = True
    joined = "\n".join(text)
    period = re.search(r"Period Beg/End: (\d\d/\d\d/\d{4}) - (\d\d/\d\d/\d{4})", joined)
    advice = re.search(r"Advice Date: (\d\d/\d\d/\d{4})", joined)
    number = re.search(r"Advice Number: (\d+)", joined)
    if not (period and advice and number):
        raise DataError("Statement header lacks period, advice date or advice number")
    iso = lambda value: f"{value[6:]}-{value[:2]}-{value[3:5]}"
    return {"advice_date": iso(advice.group(1)), "advice_number": number.group(1),
            "period_start": iso(period.group(1)), "period_end": iso(period.group(2))}


def line_record(section: str, label: str, cells: dict[str, int | str]) -> dict:
    record = {"section": section, "label": label.lstrip("* ").strip(),
              "excluded_from_federal_taxable_wages": label.startswith("*"),
              "current_cents": cells.get("current"), "ytd_cents": cells.get("ytd")}
    if "hours" in cells:
        record["hours"] = cells["hours"]
    return record


def assign(amounts: list[Word], columns: dict[str, float], where: str) -> dict:
    cells: dict[str, int | str] = {}
    for word in amounts:
        name = column(word, columns)
        if name is None or name in cells or name in {"rate", "amount"}:
            raise DataError(f"Unassignable printed amount position in {where}")
        cells[name] = word.text if name == "hours" else money(word.text)
    return cells


def body_bottoms(words: list[Word]) -> dict[int, float]:
    """The detachable deposit stub repeats 'Advice Number/Date' near the page foot; the body ends above it."""
    bottoms: dict[int, float] = defaultdict(float)
    for word in words:
        if word.text == "Advice" and word.y < STUB_ZONE:
            bottoms[word.page] = max(bottoms[word.page], word.y + STUB_MARGIN)
    return bottoms


def parse_body(words: list[Word]) -> dict:
    bottoms = body_bottoms(words)
    if 0 not in bottoms:
        raise DataError("Statement deposit stub not found; body boundary is uncertain")
    grouped = rows([w for w in words if bottoms[w.page] < w.y < BODY_TOP + 5])
    lines, deposits, prior, notes, balances = [], [], [], [], []
    taxable: dict[str, int] = {}
    for (page, side), side_rows in grouped.items():
        columns: dict[str, float] = {}
        section, pending, prior_columns, balance_columns = None, None, None, {}
        for row in side_rows:
            label, amounts, tail = split_row(row)
            where = f"page {page + 1} {side} '{label}'"
            if "Year-to-Date" in [w.text for w in row]:
                columns = header_columns(row)
                if side == "left":
                    section = "earnings"
                continue
            if prior_columns is None and label.startswith("Earning Period Hours Rate Amount"):
                prior_columns, section = header_columns(row), "prior_period_earnings"
                continue
            if section == "time_balance" and not amounts and row[0].text == "Description":
                balance_columns = {w.text.lower(): w.right for w in row[1:] if w.font in MONOSPACE}
                continue
            if not amounts:
                if side == "left" and label in LEFT_SECTIONS:
                    section = LEFT_SECTIONS[label]
                elif side == "right" and label in RIGHT_SECTIONS:
                    section = RIGHT_SECTIONS[label]
                elif label.startswith("Federal taxable wages for the "):
                    pending = label.removeprefix("Federal taxable wages for the ").rstrip(":")
                elif (label or tail) and label not in BOILERPLATE:
                    notes.append(" ".join(part for part in (label, tail) if part))
                continue
            if pending is not None:
                if label or len(amounts) != 1:
                    raise DataError(f"Unexpected federal taxable wage row at {where}")
                taxable[pending + "_cents"] = money(amounts[0].text)
                pending = None
                continue
            if section == "prior_period_earnings":
                span = [w.text for w in row if SPAN.fullmatch(w.text)]
                if len(span) != 1 or len(amounts) != 1 or column(amounts[0], prior_columns) != "amount":
                    raise DataError(f"Unrecognized prior-period earnings row at {where}")
                prior.append({"label": label.removesuffix(" " + span[0]), "period": span[0],
                              "amount_cents": money(amounts[0].text)})
                continue
            if side == "right" and label == "Net Pay":
                section = "net"
            if section is None:
                raise DataError(f"Printed amount outside a known section at {where}")
            if section == "deposits":
                cells = assign(amounts, columns, where)
                if set(cells) != {"current"} or not re.fullmatch(r"X+\d{4}", label):
                    raise DataError(f"Unrecognized net pay distribution row at {where}")
                deposits.append({"account_suffix": label[-4:], "account_type": tail or None,
                                 "current_cents": cells["current"]})
            elif section == "time_balance":
                cells = {}
                for word in amounts:
                    name = column(word, balance_columns)
                    if name is None or name in cells:
                        raise DataError(f"Unrecognized time balance row at {where}")
                    cells[name] = word.text
                balances.append({"label": label, **cells})
            else:
                if tail:
                    raise DataError(f"Unexpected trailing text at {where}")
                lines.append(line_record(section, label, assign(amounts, columns, where)))
    if pending is not None:
        raise DataError("Federal taxable wage label without a value")
    return {"lines": lines, "deposits": deposits, "prior_period_earnings": prior,
            "federal_taxable_wages": taxable, "time_balances": balances, "unparsed_text": notes}


def matches(matcher, label: str) -> bool:
    return matcher.fullmatch(label) is not None if isinstance(matcher, re.Pattern) else label == matcher


def normalized_fields(lines: list[dict]) -> tuple[dict, list[str], list[str]]:
    fields, issues, used = {}, [], set()
    for name, (section, matcher, orientation) in FIELDS.items():
        found = [i for i, line in enumerate(lines) if line["section"] == section and matches(matcher, line["label"])]
        if len(found) > 1:
            raise DataError(f"Statement prints {name} more than once")
        if not found:
            fields[name] = {"printed": False, "label": None, "current_cents": None, "ytd_cents": None}
            continue
        used.add(found[0])
        line = lines[found[0]]
        factor = -1 if orientation == "outflow" else 1
        value = lambda raw: None if raw is None else factor * raw
        fields[name] = {"printed": True, "label": line["label"],
                        "current_cents": value(line["current_cents"]), "ytd_cents": value(line["ytd_cents"])}
        if orientation != "signed" and any(v is not None and v < 0 for v in (fields[name]["current_cents"], fields[name]["ytd_cents"])):
            issues.append(f"{name} has an unexpected sign (possible reversal/refund)")
    unmapped = sorted({f"{lines[i]['section']}: {lines[i]['label']}" for i in range(len(lines)) if i not in used})
    return fields, issues, unmapped


def check(name: str, ok: bool | None, detail: str | None = None) -> dict:
    status = "not_applicable" if ok is None else ("ok" if ok else "mismatch")
    return {"check": name, "status": status, **({"detail": detail} if detail and status != "ok" else {})}


def statement_checks(period: dict) -> list[dict]:
    result = []
    by_section = defaultdict(list)
    for line in period["lines"]:
        by_section[line["section"]].append(line)
    totals = {}
    for section, total_label in TOTALS.items():
        total = [l for l in by_section[section] if l["label"] == total_label]
        members = [l for l in by_section[section] if l["label"] != total_label]
        if not total:
            result.append(check(f"{section}_lines_sum_to_total", None if not members else False,
                                "section lines without a printed total" if members else None))
            continue
        totals[section] = total[0]
        for col in ("current_cents", "ytd_cents"):
            expected = sum(l[col] or 0 for l in members)
            result.append(check(f"{section}_lines_sum_to_total_{col.split('_')[0]}",
                                (total[0][col] or 0) == expected, f"difference {(total[0][col] or 0) - expected}"))
    net = [l for l in by_section["net"] if l["label"] == "Net Pay"]
    for col in ("current_cents", "ytd_cents"):
        if not net or "earnings" not in totals:
            result.append(check(f"totals_reconcile_to_net_pay_{col.split('_')[0]}", None if not net else False))
            continue
        expected = sum(t[col] or 0 for t in totals.values())
        result.append(check(f"totals_reconcile_to_net_pay_{col.split('_')[0]}",
                            (net[0][col] or 0) == expected, f"difference {(net[0][col] or 0) - expected}"))
    if period["deposits"] or net:
        deposited = sum(d["current_cents"] for d in period["deposits"])
        result.append(check("deposits_sum_to_net_pay_current", bool(net) and deposited == (net[0]["current_cents"] or 0),
                            f"difference {deposited - (net[0]['current_cents'] or 0) if net else 'no net pay'}"))
    return result


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def archive_origins(root: Path, directory: Path) -> dict[str, list[dict]]:
    origins: dict[str, list[dict]] = defaultdict(list)
    if not directory.is_dir():
        return origins
    for archive in sorted(directory.glob("*.zip")):
        try:
            with ZipFile(archive) as bundle:
                for member in bundle.infolist():
                    if member.is_dir() or not member.filename.lower().endswith(".pdf"):
                        continue
                    digest = hashlib.sha256(bundle.read(member)).hexdigest()
                    origins[digest].append({"archive": archive.relative_to(root).as_posix(),
                                            "archive_sha256": sha256(archive), "member": member.filename})
        except BadZipFile as error:
            raise DataError(f"Unreadable payroll source archive: {archive.name}") from error
    return origins


def recorded_hashes(root: Path) -> dict[str, str]:
    recorded = {}
    for path in sorted(root.glob("exports/*/documents.json")):
        for entry in load_json(path).get("documents", []):
            if isinstance(entry, dict) and "file" in entry and "sha256" in entry:
                recorded[entry["file"]] = entry["sha256"]
    return recorded


def parse_statement(path: Path) -> dict:
    words, pages = pdf_words(path)
    header = parse_header(words)
    body = parse_body(words)
    fields, issues, raw_only = normalized_fields(body["lines"])
    period = {**header, "pages": pages, **body, "fields": fields, "raw_only_labels": raw_only, "issues": issues}
    period["checks"] = statement_checks(period)
    return period


def sequential(periods: list[dict], year: int) -> tuple[list[dict], dict]:
    checks = []
    first, last = periods[0], periods[-1]
    checks.append(check("first_period_starts_jan_1", first["period_start"] == f"{year}-01-01", first["period_start"]))
    checks.append(check("last_period_ends_dec_31", last["period_end"] == f"{year}-12-31", last["period_end"]))
    for previous, current in zip(periods, periods[1:]):
        gap = date.fromisoformat(current["period_start"]) - date.fromisoformat(previous["period_end"])
        checks.append(check(f"period_contiguous_{current['advice_date']}", gap == timedelta(days=1),
                            f"{previous['period_end']} -> {current['period_start']}"))
        checks.append(check(f"advice_number_increases_{current['advice_date']}",
                            int(current["advice_number"]) > int(previous["advice_number"])))
    annual = {}
    for name in FIELDS:
        prior_ytd, printed_sum, ytd_only, mismatches = None, 0, [], []
        seen_before = False
        for index, period in enumerate(periods):
            field = period["fields"][name]
            delta = None
            if field["printed"] and field["ytd_cents"] is not None:
                if index == 0:
                    delta = field["ytd_cents"]
                elif prior_ytd is not None:
                    delta = field["ytd_cents"] - prior_ytd
            field["ytd_delta_cents"] = delta
            if field["current_cents"] is not None:
                printed_sum += field["current_cents"]
            if field["printed"]:
                base = 0 if index == 0 or not seen_before else prior_ytd
                current = field["current_cents"]
                if field["ytd_cents"] is None:
                    mismatches.append(f"{period['advice_date']}: no YTD printed")
                elif base is None:
                    mismatches.append(f"{period['advice_date']}: prior YTD unavailable")
                elif current is None:
                    if field["ytd_cents"] != base:
                        ytd_only.append({"advice_date": period["advice_date"],
                                         "cents": field["ytd_cents"] - base,
                                         "basis": "YTD changed while This Period cell was blank"})
                elif field["ytd_cents"] != base + current:
                    mismatches.append(f"{period['advice_date']}: YTD differs from prior YTD + This Period by "
                                      f"{field['ytd_cents'] - base - current}")
                prior_ytd, seen_before = field["ytd_cents"], True
            elif seen_before:
                mismatches.append(f"{period['advice_date']}: line no longer printed after earlier YTD")
        final = last["fields"][name]
        final_ytd = final["ytd_cents"] if final["printed"] else None
        reconciles = (not seen_before and final_ytd is None) or (
            final_ytd is not None and not mismatches
            and printed_sum + sum(item["cents"] for item in ytd_only) == final_ytd)
        annual[name] = {"ytd_cents": final_ytd, "line_printed_on_final_statement": final["printed"],
                        "sum_printed_current_cents": printed_sum, "ytd_only_increments": ytd_only,
                        "sequential_mismatches": mismatches, "reconciles": reconciles}
        checks.append(check(f"sequential_ytd_{name}", reconciles, "; ".join(mismatches) or None))
    return checks, annual


def rsu_cross_check(root: Path, year: int, annual: dict) -> dict:
    paths = sorted(root.glob("exports/rsu-summary-*.json"))
    if not paths:
        return {"status": "not_available"}
    data = load_json(paths[-1])
    rows = [t for t in data.get("transactions", []) if str(t.get("date", ""))[:4] == str(year)]
    gross = sum(t["gross_cents"] for t in rows)
    withheld = sum(t["withholding_cents"] for t in rows)
    paystub_gross, paystub_offset = annual["rsu_gross_income"]["ytd_cents"], annual["rsu_tax_offset"]["ytd_cents"]
    return {"source_file": paths[-1].relative_to(root).as_posix(), "source_sha256": sha256(paths[-1]),
            "transactions": len(rows),
            "gross_matches_paystub_rsu_income": paystub_gross is not None and gross == paystub_gross,
            "withholding_matches_paystub_rsu_tax_offset": paystub_offset is not None and withheld == paystub_offset,
            "gross_difference_cents": None if paystub_gross is None else gross - paystub_gross,
            "withholding_difference_cents": None if paystub_offset is None else withheld - paystub_offset}


def build(root: Path, source: str, year: int) -> dict:
    directory = inside(root, source)
    paths = sorted(p for p in directory.glob("*.pdf") if p.is_file())
    if not paths:
        raise DataError(f"No payroll statements found in {source}")
    recorded = recorded_hashes(root)
    origins = archive_origins(root, directory.parent / "source-archives")
    periods = []
    for path in paths:
        relative = path.relative_to(root).as_posix()
        digest = sha256(path)
        period = parse_statement(path)
        if period["advice_date"][:4] != str(year):
            raise DataError(f"{path.name} is not a {year} statement")
        named = re.search(r"\d{4}-\d\d-\d\d", path.name)
        if named and named.group() != period["advice_date"]:
            period["issues"].append("file name date differs from printed advice date")
        known = recorded.get(relative)
        period["source"] = {"file": relative, "sha256": digest, "bytes": path.stat().st_size,
                            "documents_json_sha256_match": None if known is None else known == digest,
                            "archive_origins": origins.get(digest, [])}
        if known is not None and known != digest:
            period["issues"].append("SHA-256 differs from documents.json")
        periods.append(period)
    periods.sort(key=lambda p: (p["advice_date"], int(p["advice_number"])))
    if len({p["advice_date"] for p in periods}) != len(periods):
        raise DataError("Duplicate advice dates; off-cycle statements need explicit review")
    checks, annual = sequential(periods, year)
    last = periods[-1]
    failing = [c for p in periods for c in p["checks"] if c["status"] == "mismatch"] + \
              [c for c in checks if c["status"] == "mismatch"]
    uncertainty = sorted({f"{p['advice_date']}: {issue}" for p in periods for issue in p["issues"]})
    uncertainty += [f"{c['check']}: {c.get('detail', '')}" for c in checks if c["status"] == "mismatch"]
    uncertainty += [f"{name}: final YTD includes YTD-only increments on {', '.join(i['advice_date'] for i in v['ytd_only_increments'])}"
                    for name, v in annual.items() if v["ytd_only_increments"]]
    uncertainty += [f"{p['advice_date']}: unrecognized text kept in unparsed_text" for p in periods if p["unparsed_text"]]
    uncertainty += [f"{name}: label not printed on any statement; annual value is null, not zero" for name, v in annual.items()
                    if all(not p["fields"][name]["printed"] for p in periods)]
    return {
        "schema_version": SCHEMA_VERSION,
        "source_kind": "Locally extracted user-provided payroll PDFs",
        "generated_by": "finance/payroll.py",
        "year": year,
        "source_directory": directory.relative_to(root).as_posix(),
        "coverage": {"statements": len(periods), "first_advice_date": periods[0]["advice_date"],
                     "last_advice_date": last["advice_date"],
                     "first_period_start": periods[0]["period_start"], "last_period_end": last["period_end"],
                     "statement_checks_failed": sum(1 for p in periods for c in p["checks"] if c["status"] == "mismatch"),
                     "sequential_checks_failed": sum(1 for c in checks if c["status"] == "mismatch"),
                     "all_checks_passed": not failing},
        "annual": {"basis": "Year-to-Date column of the last statement in the year",
                   "source_advice_date": last["advice_date"], "source_file": last["source"]["file"],
                   "source_sha256": last["source"]["sha256"], "fields": annual},
        "raw_only_labels": {"labels": sorted({label for p in periods for label in p["raw_only_labels"]}),
                            "note": "Printed lines without a normalized field; kept in each period's lines and "
                                    "covered by section-total and net-pay arithmetic checks."},
        "periods": periods,
        "sequential_checks": checks,
        "rsu_export_cross_check": rsu_cross_check(root, year, annual),
        "field_orientation": {name: orientation for name, (_, _, orientation) in FIELDS.items()},
        "uncertainty": uncertainty,
        "limits_and_caveats": CAVEATS,
    }


def run(root: Path, source: str, year: int, output: str) -> tuple[Path, dict]:
    data = build(root, source, year)
    path = inside(root, output)
    write_private(path, json.dumps(data, indent=2, sort_keys=False) + "\n", root)
    return path, data


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--year", type=int, default=2025)
    parser.add_argument("--source", help="statement folder relative to the private root")
    parser.add_argument("--output", help="output JSON relative to the private root")
    parser.add_argument("--private-root", type=Path, default=Path(__file__).resolve().parent / "private")
    args = parser.parse_args()
    source = args.source or f"exports/history-2025-2026/statements/payroll/{args.year}"
    output = args.output or f"exports/history-2025-2026/payroll-{args.year}-reconciliation.json"
    try:
        path, data = run(args.private_root.absolute(), source, args.year, output)
    except (DataError, OSError, ValueError) as error:
        print(f"Payroll extraction failed: {error}", file=sys.stderr)
        return 1
    coverage = data["coverage"]
    print(f"Saved private payroll reconciliation: {path}")
    print(f"Statements: {coverage['statements']} ({coverage['first_advice_date']} to {coverage['last_advice_date']}); "
          f"failed checks: {coverage['statement_checks_failed']} statement, {coverage['sequential_checks_failed']} sequential; "
          f"uncertainty notes: {len(data['uncertainty'])}")
    return 0 if coverage["all_checks_passed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
