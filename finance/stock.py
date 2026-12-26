#!/usr/bin/env python3
"""Import a stock-award XLSX export into owner-only, identifier-free RSU context."""

from __future__ import annotations

import argparse
import hashlib
import json
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from analyze import DataError, cents, inside, load_json, write_private


NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def quantity(value: str) -> Decimal:
    if not re.fullmatch(r"\d+(?:\.\d{1,6})?", value):
        raise DataError("Stock share quantities must be nonnegative numbers")
    return Decimal(value)


def share_text(value: Decimal) -> str:
    return format(value, "f").rstrip("0").rstrip(".") if "." in format(value, "f") else str(value)


def rounded(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def workbook_tables(source: Path) -> dict[str, list[dict[str, str]]]:
    if source.suffix.lower() != ".xlsx":
        raise DataError("Use an XLSX stock-award export, not an XLS or macro workbook")
    try:
        with ZipFile(source) as archive:
            strings = []
            if "xl/sharedStrings.xml" in archive.namelist():
                strings = ["".join(node.itertext()) for node in ET.fromstring(
                    archive.read("xl/sharedStrings.xml")).findall("s:si", NS)]
            workbook = ET.fromstring(archive.read("xl/workbook.xml"))
            relationships = {node.get("Id"): node for node in ET.fromstring(
                archive.read("xl/_rels/workbook.xml.rels"))}
            tables = {}
            for sheet in workbook.findall("s:sheets/s:sheet", NS):
                name = sheet.get("name")
                if name not in {"Award Summary", "Vest Schedules", "Transactions"}:
                    continue
                relation = relationships[sheet.get(REL)]
                target = relation.get("Target", "")
                path = posixpath.normpath(target.lstrip("/") if target.startswith("/")
                                         else posixpath.join("xl", target))
                if relation.get("TargetMode") == "External" or not path.startswith("xl/"):
                    raise DataError("Stock workbook worksheet must be internal")
                rows = []
                for row in ET.fromstring(archive.read(path)).findall("s:sheetData/s:row", NS):
                    cells = {}
                    for cell in row.findall("s:c", NS):
                        if cell.find("s:f", NS) is not None:
                            raise DataError("Stock export must contain values, not formulas")
                        value = cell.find("s:v", NS)
                        inline = cell.find("s:is", NS)
                        text = value.text if value is not None else (
                            "".join(inline.itertext()) if inline is not None else "")
                        if cell.get("t") == "s":
                            text = strings[int(text)]
                        column = re.fullmatch(r"([A-Z]+)\d+", cell.get("r", ""))
                        if column is None:
                            raise DataError("Stock workbook cell has an invalid reference")
                        cells[column.group(1)] = (text or "").strip()
                    if any(cells.values()):
                        rows.append(cells)
                if not rows:
                    raise DataError(f"Empty stock worksheet: {name}")
                headers = rows[0]
                if len(set(headers.values())) != len(headers):
                    raise DataError(f"Duplicate stock worksheet headers: {name}")
                tables[name] = [{header: row.get(column, "") for column, header in headers.items()}
                                for row in rows[1:]]
            if set(tables) != {"Award Summary", "Vest Schedules", "Transactions"}:
                raise DataError("Stock workbook requires award, vest-schedule, and transaction sheets")
            return tables
    except DataError:
        raise
    except (BadZipFile, ET.ParseError, KeyError, IndexError, ValueError) as error:
        raise DataError(f"Invalid stock workbook structure: {type(error).__name__}") from error


def required(rows: list[dict], columns: set[str], name: str) -> None:
    if not rows or not columns <= rows[0].keys():
        raise DataError(f"Stock worksheet has missing rows/columns: {name}")
    if any(not row[column] for row in rows for column in columns):
        raise DataError(f"Stock worksheet has empty required values: {name}")


def normalize_stock(source: Path, as_of: str, symbol: str) -> dict:
    observed = date.fromisoformat(as_of)
    if not re.fullmatch(r"[A-Z][A-Z0-9.-]{0,15}", symbol):
        raise DataError("A valid stock symbol must be explicitly supplied")
    sheets = workbook_tables(source)
    required(sheets["Award Summary"], {"Award ID", "Award Date", "Award Type", "Award Price",
             "Awarded", "Vested", "Unvested"}, "Award Summary")
    required(sheets["Vest Schedules"], {"Award ID", "Vest Date", "Vest Shares"}, "Vest Schedules")
    required(sheets["Transactions"], {"Award ID", "Transaction Date", "Transaction Type",
             "Transaction Amt", "Fair Market Value", "Taxable Spread", "Total Taxes",
             "Shares For Taxes", "Net Shares"}, "Transactions")
    awards, grant_ids, scheduled, transactions = [], {}, [], []
    for row in sheets["Award Summary"]:
        identity = row["Award ID"]
        if identity in grant_ids or cents(row["Award Price"]) != 0:
            raise DataError("Duplicate award or unsupported nonzero-price stock award")
        award_date = date.fromisoformat(row["Award Date"])
        if award_date > observed:
            raise DataError("Stock award date is later than its observation")
        awarded, vested, unvested = [quantity(row[key]) for key in ("Awarded", "Vested", "Unvested")]
        if awarded != vested + unvested:
            raise DataError("Awarded shares do not reconcile to vested plus unvested")
        alias = f"Grant {len(awards) + 1}"
        grant_ids[identity] = alias
        awards.append({"grant": alias, "award_date": award_date.isoformat(),
                       "type": row["Award Type"], "awarded_shares": share_text(awarded),
                       "vested_shares": share_text(vested), "unvested_shares": share_text(unvested)})
    seen = set()
    for row in sheets["Vest Schedules"]:
        if row["Award ID"] not in grant_ids:
            raise DataError("Vest schedule refers to an unknown grant")
        grant = grant_ids[row["Award ID"]]
        vest_date = date.fromisoformat(row["Vest Date"])
        shares = quantity(row["Vest Shares"])
        if (grant, vest_date) in seen or shares <= 0:
            raise DataError("Duplicate vest schedule or nonpositive scheduled shares")
        award = next(item for item in awards if item["grant"] == grant)
        if vest_date <= date.fromisoformat(award["award_date"]):
            raise DataError("Vest schedule is not later than its award date")
        seen.add((grant, vest_date))
        scheduled.append({"grant": grant, "date": vest_date.isoformat(), "shares": share_text(shares)})
    seen = set()
    for row in sheets["Transactions"]:
        if row["Transaction Type"] != "Stock Award Vest" or row["Award ID"] not in grant_ids:
            raise DataError("Unsupported stock transaction or unknown grant")
        grant = grant_ids[row["Award ID"]]
        occurred = date.fromisoformat(row["Transaction Date"])
        if occurred > observed or (grant, occurred) in seen:
            raise DataError("Future or duplicate stock vest transaction")
        seen.add((grant, occurred))
        shares, tax_shares, net_shares = [quantity(row[key]) for key in (
            "Transaction Amt", "Shares For Taxes", "Net Shares")]
        price, gross, withholding = [cents(row[key]) for key in (
            "Fair Market Value", "Taxable Spread", "Total Taxes")]
        if shares <= 0 or price <= 0 or shares != tax_shares + net_shares:
            raise DataError("Gross, withheld, and net stock shares do not reconcile")
        if gross != rounded(shares * price) or not 0 <= withholding <= gross:
            raise DataError("Gross stock compensation or withholding does not reconcile")
        if abs(rounded(net_shares * price) - (gross - withholding)) > 1:
            raise DataError("Delivered stock share value does not reconcile to recorded withholding")
        transactions.append({"grant": grant, "date": occurred.isoformat(),
                             "gross_shares": share_text(shares), "withheld_shares": share_text(tax_shares),
                             "net_shares": share_text(net_shares), "price_cents": price,
                             "gross_cents": gross, "withholding_cents": withholding,
                             "net_delivery_value_cents": gross - withholding})
    for award in awards:
        grant = award["grant"]
        vests = [item for item in scheduled if item["grant"] == grant]
        past = sum((quantity(item["shares"]) for item in vests if item["date"] <= as_of), Decimal(0))
        total = sum((quantity(item["shares"]) for item in vests), Decimal(0))
        actual = sum((quantity(item["gross_shares"]) for item in transactions
                      if item["grant"] == grant), Decimal(0))
        if total != quantity(award["awarded_shares"]) or past != quantity(award["vested_shares"]):
            raise DataError("Full vest schedule does not reconcile to the observed award summary")
        if actual != quantity(award["vested_shares"]):
            raise DataError("Actual stock transactions do not reconcile to vested award shares")
    transactions.sort(key=lambda row: (row["date"], row["grant"]))
    scheduled.sort(key=lambda row: (row["date"], row["grant"]))
    latest = transactions[-1]
    return {"version": 1, "as_of": as_of, "symbol": symbol, "awards": awards,
            "schedule": scheduled, "transactions": transactions,
            "reference_price_cents": latest["price_cents"], "reference_price_date": latest["date"],
            "reference_price_basis": "Last actual vesting fair-market value in the export; not a live price"}


def import_stock(source: Path, root: Path, as_of: str, symbol: str) -> Path:
    data = normalize_stock(source, as_of, symbol)
    content = source.read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    relative = f"exports/rsu-source-{as_of}.xlsx"
    copy = inside(root, relative)
    if copy.exists() and copy.read_bytes() != content:
        raise DataError("A different immutable stock export already exists for this date")
    if not copy.exists():
        write_private(copy, content, root)
    data["source_file"], data["source_sha256"] = relative, digest
    output = inside(root, f"exports/rsu-summary-{as_of}.json")
    write_private(output, json.dumps(data, indent=2) + "\n", root)
    return output


def stock_data(root: Path, as_of: str) -> dict | None:
    paths = sorted((root / "exports").glob("rsu-summary-*.json"))
    if not paths:
        return None
    data = load_json(inside(root, str(paths[-1].relative_to(root))))
    if data["as_of"] > as_of:
        raise DataError("Stock observation is later than the dashboard's dated records")
    source = inside(root, data["source_file"])
    if hashlib.sha256(source.read_bytes()).hexdigest() != data["source_sha256"]:
        raise DataError("Original stock export changed after import")
    expected = normalize_stock(source, data["as_of"], data["symbol"])
    if {key: value for key, value in data.items() if key not in {"source_file", "source_sha256"}} != expected:
        raise DataError("Normalized stock summary disagrees with the original export")
    return data


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--as-of", required=True)
    parser.add_argument("--symbol", required=True)
    parser.add_argument("--private-root", type=Path, default=Path(__file__).resolve().parent / "private")
    args = parser.parse_args()
    try:
        output = import_stock(args.source, args.private_root.absolute(), args.as_of, args.symbol)
    except (DataError, OSError, ValueError) as error:
        print(f"Stock import failed: {error}", file=sys.stderr)
        return 1
    print(f"Saved private RSU context: {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
