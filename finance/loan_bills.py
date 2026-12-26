#!/usr/bin/env python3
"""Extract the printed last-payment observation from each private Loan Servicer bill."""

import hashlib
import json
import logging
import re
import sys
from datetime import datetime
from pathlib import Path

from analyze import DataError, cents, inside, load_json, write_private

PAYMENT = re.compile(
    r"Last Payment\s*\(Effective\s*(\d{1,2}/\d{1,2}/\d{4})\)\s*\$?([\d,]+\.\d{2})",
    re.IGNORECASE,
)


def collect(root: Path) -> dict:
    try:
        from pypdf import PdfReader
    except ImportError as error:
        raise DataError("Loan Servicer bill extraction requires the optional pypdf package") from error
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    documents = load_json(inside(root, "exports/history-2025-2026/documents.json"))["documents"]
    bills = [row for row in documents if row["kind"] == "Loan Servicer statement"]
    if not bills:
        raise DataError("No indexed Loan Servicer statements")
    observations = []
    for row in bills:
        file = inside(root, row["file"])
        if hashlib.sha256(file.read_bytes()).hexdigest() != row["sha256"]:
            raise DataError(f"Statement hash changed: {row['file']}")
        matches = PAYMENT.findall(PdfReader(file).pages[0].extract_text())
        if len(matches) != 1:
            raise DataError(f"Expected exactly one dated last payment: {row['file']}")
        day = datetime.strptime(matches[0][0], "%m/%d/%Y").date().isoformat()
        observations.append({"effective_date": day, "amount_cents": cents(matches[0][1]),
                             "statement_file": row["file"], "statement_sha256": row["sha256"]})
    if len({(row["effective_date"], row["amount_cents"]) for row in observations}) != len(observations):
        raise DataError("Two statements repeat or ambiguously report a last payment")
    result = {"version": 1, "observation_kind": "Last Payment on billing statement; not full payment history or principal split",
              "observations": observations}
    write_private(inside(root, "exports/history-2025-2026/loan-last-payments.json"),
                  json.dumps(result, indent=2) + "\n", root)
    return result


if __name__ == "__main__":
    try:
        result = collect(Path(__file__).resolve().parent / "private")
    except (DataError, OSError, ValueError) as error:
        print(f"Loan Servicer bill extraction failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
    print(f"Indexed {len(result['observations'])} private last-payment observations")
