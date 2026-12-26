import hashlib
import importlib.util
import json
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from zipfile import ZipFile

import payroll
from analyze import DataError
from payroll import Word


def words_at(text, x, y, page=0, font="F4", size=7.0):
    result = []
    for part in text.split():
        result.append(Word(page, font, size, x, y, part))
        x += 0.6 * size * (len(part) + 1)
    return result


def amount(text, right, y, page=0, size=7.0):
    return Word(page, "F4", size, right - 0.6 * size * len(text.rstrip("-")), y, text)


def money_text(value, outflow=False):
    text = f"{abs(value) / 100:,.2f}"
    return text + ("-" if outflow or value < 0 else "")


LEFT = {"hours": 178.2, "current": 237.5, "ytd": 301.0}
RIGHT = {"current": 476.0, "ytd": 540.0}


def statement(advice, start, end, number, salary, ytd, *, hsa_er_ytd=None, page2=False, drop=()):
    """Synthetic statement words; `ytd` holds prior YTD cents per line and is updated."""
    def mm(value):
        return f"{value[5:7]}/{value[8:]}/{value[:4]}"
    tax, k401, hsa, espp, offset, match = 1000_00, 500_00, 50_00, 250_00, 0, 125_00
    current = {"salary": salary, "tax": tax, "k401": k401, "hsa": hsa, "espp": espp, "match": match}
    for key, value in current.items():
        ytd[key] = ytd.get(key, 0) + value
    net = salary - tax - k401 - hsa - espp
    ytd["net"] = ytd.get("net", 0) + net
    w = []
    w += words_at(f"Period Beg/End: {mm(start)} - {mm(end)}", 355.2, 730.8, font="F2", size=9)
    w += words_at(f"Advice Date: {mm(advice)}", 355.2, 721.2, font="F2", size=9)
    w += words_at(f"Advice Number: {number}", 355.2, 711.6, font="F2", size=9)
    w += [Word(0, "F5", 8.0, 43.2, 586.3, "Earnings"), Word(0, "F5", 8.0, 116.2, 586.3, "Rate"),
          Word(0, "F5", 8.0, 152.6, 586.3, "Hours"), Word(0, "F5", 8.0, 189.1, 586.3, "This"),
          Word(0, "F5", 8.0, 211.9, 586.3, "Period"), Word(0, "F5", 8.0, 248.4, 586.3, "Year-to-Date"),
          Word(0, "F5", 8.0, 427.9, 586.3, "This"), Word(0, "F5", 8.0, 450.7, 586.3, "Period"),
          Word(0, "F5", 8.0, 491.8, 586.3, "Year-to-Date")]
    left = [("Base Salary", "86.67", salary, ytd["salary"], False),
            ("Total Earnings", None, salary, ytd["salary"], False),
            ("Taxes",), ("Federal Income Tax", None, tax, ytd["tax"], True),
            ("Total Taxes", None, tax, ytd["tax"], True),
            ("Benefits",), ("*HSA EE Contribution", None, hsa, ytd["hsa"], True),
            ("ESPP", None, espp, ytd["espp"], True),
            ("Total Benefits", None, hsa + espp, ytd["hsa"] + ytd["espp"], True)]
    y = 571.9
    for row in left:
        if row[0] in drop:
            continue
        w += words_at(row[0], 43.2, y)
        if len(row) > 1:
            _, hours, cur, total, out = row
            if hours:
                w.append(amount(hours, LEFT["hours"], y))
            w.append(amount(money_text(cur, out), LEFT["current"], y))
            w.append(amount(money_text(total, out), LEFT["ytd"], y))
        y -= 9.6
    right = [("Retirement",), ("*401K Pre Tax", k401, ytd["k401"], True),
             ("Total Retirement", k401, ytd["k401"], True), ("Net Pay", net, ytd["net"], False),
             ("Net Pay Distribution",), ("XXXXXXXX1234", net, None, False),
             ("Other Benefits and Information",), ("401KEmployerMatch", match, ytd["match"], False)]
    if hsa_er_ytd is not None:
        right.append(("HSA ER Lump Sum", None, hsa_er_ytd, False))
    y = 571.9
    for row in right:
        w += words_at(row[0], 350.4, y)
        if len(row) > 1:
            _, cur, total, out = row
            if cur is not None:
                w.append(amount(money_text(cur, out), RIGHT["current"], y))
            if total is not None:
                w.append(amount(money_text(total, out), RIGHT["ytd"], y))
            if row[0].startswith("XXXX"):
                w.append(Word(0, "F4", 7.0, 500.0, y, "Checking"))
        y -= 9.6
    w += words_at("Federal taxable wages for the period:", 350.4, 341.5)
    w.append(amount(money_text(salary - k401 - hsa), 388.2, 331.9))
    w += words_at("Advice Number:", 403.2, 207.6)
    w += words_at("Synthetic Person", 46.8, 124.8)  # check stub area is ignored
    w.append(amount("1.00", 555.6, 125.5))
    if page2:
        w += words_at("Earning Period Hours Rate Amount", 43.2, 523.9, page=1)
        w[-1] = Word(1, "F4", 7.0, 299.9 - 0.6 * 7 * 6, 523.9, "Amount")
        w += words_at("Stock Award Incom 05/21-05/21", 43.2, 514.3, page=1)
        w.append(amount("10.00", 299.9, 514.3, page=1))
    return w


class StreamTests(unittest.TestCase):
    def test_tokenizer_reads_fonts_positions_escapes_and_drops_overlays(self):
        data = (b"/F4 1 Tf \n7 0 0 7 43.2 571.9 Tm \n[(Base)] TJ \n7 0 0 7 66 571.9 Tm \n[(A\\(B\\))] TJ\n"
                b"/F1 1 Tf 6 0 0 6 1007.8 783.6 Tm [(RSVP\x00\x00)] TJ\n"
                b"/F4 1 Tf 7 0 0 7 43.2 571.9 Tm [(Base)] TJ")
        words = payroll.stream_words(data, 0)
        self.assertEqual([w.text for w in words], ["Base", "A(B)"])
        self.assertEqual(words[0], Word(0, "F4", 7.0, 43.2, 571.9, "Base"))

    def test_text_before_position_is_rejected(self):
        with self.assertRaises(DataError):
            payroll.stream_words(b"[(x)] TJ", 0)

    def test_amount_right_edge_ignores_trailing_minus(self):
        self.assertAlmostEqual(amount("1,234.00-", 300.0, 1).right, 300.0)


class StatementTests(unittest.TestCase):
    def parse(self, words):
        header = payroll.parse_header(words)
        body = payroll.parse_body(words)
        fields, issues, raw_only = payroll.normalized_fields(body["lines"])
        period = {**header, **body, "fields": fields, "issues": issues, "raw_only_labels": raw_only}
        period["checks"] = payroll.statement_checks(period)
        return period

    def test_synthetic_statement_assigns_columns_and_reconciles(self):
        period = self.parse(statement("2025-01-15", "2025-01-01", "2025-01-15", "100", 5000_00, {},
                                      hsa_er_ytd=500_00))
        self.assertEqual((period["advice_date"], period["period_start"], period["period_end"]),
                         ("2025-01-15", "2025-01-01", "2025-01-15"))
        salary = [l for l in period["lines"] if l["label"] == "Base Salary"][0]
        self.assertEqual(salary["hours"], "86.67")
        f = period["fields"]
        self.assertEqual(f["base_salary"]["current_cents"], 5000_00)
        self.assertEqual(f["employee_401k_pretax"]["current_cents"], 500_00)
        self.assertEqual(f["espp_contributions"]["ytd_cents"], 250_00)
        self.assertEqual(f["employee_hsa"]["current_cents"], 50_00)
        self.assertEqual(f["employer_401k_match"]["current_cents"], 125_00)
        self.assertIsNone(f["employer_hsa"]["current_cents"])
        self.assertEqual(f["employer_hsa"]["ytd_cents"], 500_00)
        self.assertFalse(f["rsu_gross_income"]["printed"])
        self.assertIsNone(f["rsu_gross_income"]["ytd_cents"])
        self.assertEqual(f["net_pay"]["current_cents"], 5000_00 - 1000_00 - 500_00 - 50_00 - 250_00)
        self.assertEqual(period["deposits"], [{"account_suffix": "1234", "account_type": "Checking",
                                               "current_cents": f["net_pay"]["current_cents"]}])
        self.assertIn("period_cents", period["federal_taxable_wages"])
        self.assertTrue(all(c["status"] in {"ok", "not_applicable"} for c in period["checks"]), period["checks"])
        self.assertIn("taxes: Federal Income Tax", period["raw_only_labels"])
        self.assertTrue([l for l in period["lines"] if l["label"] == "401K Pre Tax"][0]
                        ["excluded_from_federal_taxable_wages"])

    def test_total_mismatch_is_reported_not_hidden(self):
        words = statement("2025-01-15", "2025-01-01", "2025-01-15", "100", 5000_00, {})
        row_y = next(w.y for w in words if w.text == "Federal" and w.x < 340)
        words = [amount("999.00-", LEFT["current"], w.y) if w.y == row_y and w.x > 200 and w.right < 260 else w
                 for w in words]
        period = self.parse(words)
        self.assertEqual([l["current_cents"] for l in period["lines"] if l["label"] == "Federal Income Tax"], [-999_00])
        self.assertIn("mismatch", {c["status"] for c in period["checks"]})

    def test_ambiguous_column_position_fails_closed(self):
        words = statement("2025-01-15", "2025-01-01", "2025-01-15", "100", 5000_00, {})
        words.append(amount("1.00", 270.0, 571.9))
        with self.assertRaises(DataError):
            payroll.parse_body(words)

    def test_prior_period_detail_is_kept_separately(self):
        period = self.parse(statement("2025-01-15", "2025-01-01", "2025-01-15", "100", 5000_00, {}, page2=True))
        self.assertEqual(period["prior_period_earnings"],
                         [{"label": "Stock Award Incom", "period": "05/21-05/21", "amount_cents": 1000}])

    def test_missing_deposit_stub_boundary_fails(self):
        words = [w for w in statement("2025-01-15", "2025-01-01", "2025-01-15", "100", 5000_00, {})
                 if w.y > 300]
        with self.assertRaises(DataError):
            payroll.parse_body(words)

    def test_missing_header_fails(self):
        with self.assertRaises(DataError):
            payroll.parse_header(words_at("Earnings Statement", 355.2, 760.1))


def write_fake_private(root: Path, statements: dict[str, list]) -> dict[Path, list]:
    folder = root / "exports" / "history" / "statements" / "payroll" / "2025"
    folder.mkdir(parents=True)
    mapping, documents = {}, []
    archive = folder.parent / "source-archives"
    archive.mkdir()
    with ZipFile(archive / "bundle.zip", "w") as bundle:
        for name, words in statements.items():
            path = folder / name
            path.write_bytes(name.encode())
            bundle.writestr(name, name.encode())
            mapping[path.name] = words
            documents.append({"file": path.relative_to(root).as_posix(), "kind": "payroll statement",
                              "sha256": hashlib.sha256(name.encode()).hexdigest()})
    (root / "exports" / "history" / "documents.json").write_text(json.dumps({"documents": documents}))
    return mapping


class BuildTests(unittest.TestCase):
    def run_build(self, specs, **kwargs):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "private"
            root.mkdir(mode=0o700)
            mapping = write_fake_private(root, specs)
            with mock.patch.object(payroll, "pdf_words", lambda path: (mapping[path.name], 1)):
                path, data = payroll.run(root, "exports/history/statements/payroll/2025", 2025,
                                         "exports/history/payroll-2025-reconciliation.json")
            mode = stat.S_IMODE(path.stat().st_mode)
            saved = json.loads(path.read_text())
        return data, saved, mode

    def year(self, count=24, last_drop=(), **kwargs):
        ytd, specs, number = {}, {}, 100
        days = []
        for month in range(1, 13):
            end = 31 if month in {1, 3, 5, 7, 8, 10, 12} else 30 if month != 2 else 28
            days += [(f"2025-{month:02}-01", f"2025-{month:02}-15"), (f"2025-{month:02}-16", f"2025-{month:02}-{end}")]
        for index, (start, end) in enumerate(days[:count]):
            hsa_er = None if index < 3 else 500_00
            drop = last_drop if index == count - 1 else ()
            specs[f"Pay Date {end}.pdf"] = statement(end, start, end, str(number + index), 5000_00, ytd,
                                                     hsa_er_ytd=hsa_er, drop=drop, **kwargs)
        return specs

    def test_full_year_reconciles_and_saves_owner_only(self):
        data, saved, mode = self.run_build(self.year())
        self.assertEqual(mode, 0o600)
        self.assertEqual(saved, data)
        self.assertEqual(data["coverage"]["statements"], 24)
        self.assertTrue(data["coverage"]["all_checks_passed"], data["uncertainty"])
        annual = data["annual"]["fields"]
        self.assertEqual(data["annual"]["source_advice_date"], "2025-12-31")
        self.assertEqual(annual["base_salary"]["ytd_cents"], 24 * 5000_00)
        self.assertEqual(annual["base_salary"]["sum_printed_current_cents"], 24 * 5000_00)
        self.assertEqual(annual["employer_hsa"]["ytd_only_increments"],
                         [{"advice_date": "2025-02-28", "cents": 500_00,
                           "basis": "YTD changed while This Period cell was blank"}])
        self.assertTrue(annual["employer_hsa"]["reconciles"])
        self.assertIsNone(annual["rsu_gross_income"]["ytd_cents"])
        self.assertTrue(any("rsu_gross_income" in note for note in data["uncertainty"]))
        self.assertTrue(any("employer_hsa" in note and "YTD-only" in note for note in data["uncertainty"]))
        source = data["periods"][0]["source"]
        self.assertTrue(source["documents_json_sha256_match"])
        self.assertEqual(source["archive_origins"][0]["member"], "Pay Date 2025-01-15.pdf")
        self.assertEqual(data["periods"][1]["fields"]["base_salary"]["ytd_delta_cents"], 5000_00)
        self.assertEqual(data["rsu_export_cross_check"], {"status": "not_available"})

    def test_missing_statement_breaks_sequence(self):
        specs = self.year()
        del specs["Pay Date 2025-06-30.pdf"]
        data, _, _ = self.run_build(specs)
        self.assertFalse(data["coverage"]["all_checks_passed"])
        failed = {c["check"] for c in data["sequential_checks"] if c["status"] == "mismatch"}
        self.assertIn("period_contiguous_2025-07-15", failed)
        self.assertIn("sequential_ytd_base_salary", failed)

    def test_partial_year_is_flagged(self):
        data, _, _ = self.run_build(self.year(count=6))
        self.assertIn("last_period_ends_dec_31",
                      {c["check"] for c in data["sequential_checks"] if c["status"] == "mismatch"})

    def test_disappearing_line_is_flagged(self):
        data, _, _ = self.run_build(self.year(last_drop=("ESPP",)))
        self.assertFalse(data["coverage"]["all_checks_passed"])
        self.assertIsNone(data["annual"]["fields"]["espp_contributions"]["ytd_cents"])
        self.assertTrue(any("no longer printed" in m for m in
                            data["annual"]["fields"]["espp_contributions"]["sequential_mismatches"]))

    def test_output_must_stay_private(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "private"
            root.mkdir()
            with self.assertRaises(DataError):
                payroll.run(root, "../elsewhere", 2025, "out.json")


PRIVATE = Path(__file__).resolve().parent / "private"
PAYSTUBS = PRIVATE / "exports" / "history-2025-2026" / "statements" / "payroll" / "2025"


@unittest.skipUnless(PAYSTUBS.is_dir() and importlib.util.find_spec("pypdf"), "private 2025 paystubs unavailable")
class PrivatePaystubTests(unittest.TestCase):
    def test_private_2025_statements_parse_and_reconcile_without_changing_sources(self):
        before = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in PAYSTUBS.glob("*.pdf")}
        data = payroll.build(PRIVATE.absolute(), PAYSTUBS.relative_to(PRIVATE).as_posix(), 2025)
        after = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in PAYSTUBS.glob("*.pdf")}
        self.assertEqual(before, after)
        self.assertEqual(data["coverage"]["statements"], len(before))
        self.assertTrue(data["coverage"]["all_checks_passed"], data["uncertainty"])
        self.assertTrue(all(p["source"]["documents_json_sha256_match"] is not False for p in data["periods"]))
        self.assertTrue(all(p["source"]["sha256"] == before[Path(p["source"]["file"]).name] for p in data["periods"]))
        for name in ("base_salary", "employee_401k_total", "espp_contributions", "employee_hsa",
                     "employer_401k_match", "net_pay"):
            self.assertIsNotNone(data["annual"]["fields"][name]["ytd_cents"], name)


if __name__ == "__main__":
    unittest.main()
