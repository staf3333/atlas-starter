import copy
import json
import stat
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

from analyze import DataError
from stock import import_stock, normalize_stock, stock_data


TABLES = {
    "Award Summary": [
        {"Award ID": "synthetic-id", "Award Date": "2025-01-01", "Award Type": "Example grant",
         "Award Price": "0", "Awarded": "4", "Vested": "2", "Unvested": "2",
         "First Name": "Synthetic-person"}],
    "Vest Schedules": [
        {"Award ID": "synthetic-id", "Vest Date": "2026-03-15", "Vest Shares": "2"},
        {"Award ID": "synthetic-id", "Vest Date": "2026-11-15", "Vest Shares": "2"}],
    "Transactions": [
        {"Award ID": "synthetic-id", "Transaction Date": "2026-03-16",
         "Transaction Type": "Stock Award Vest", "Transaction Amt": "2",
         "Fair Market Value": "100.00", "Taxable Spread": "200.00",
         "Total Taxes": "40.00", "Shares For Taxes": "0.4", "Net Shares": "1.6"}],
}


def workbook(path: Path, tables: dict) -> None:
    namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    book = ET.Element("workbook", xmlns=namespace)
    sheets = ET.SubElement(book, "sheets")
    relationships = ET.Element("Relationships", xmlns="http://schemas.openxmlformats.org/package/2006/relationships")
    with ZipFile(path, "w") as archive:
        for index, (name, records) in enumerate(tables.items(), 1):
            identity = f"rId{index}"
            ET.SubElement(sheets, "sheet", name=name, sheetId=str(index),
                          attrib={"{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id": identity})
            ET.SubElement(relationships, "Relationship", Id=identity,
                          Target=f"worksheets/sheet{index}.xml")
            sheet = ET.Element("worksheet", xmlns=namespace)
            data = ET.SubElement(sheet, "sheetData")
            columns = list(records[0])
            for number, record in enumerate([dict(zip(columns, columns)), *records], 1):
                row = ET.SubElement(data, "row", r=str(number))
                for column, key in enumerate(columns):
                    cell = ET.SubElement(row, "c", r=f"{chr(65 + column)}{number}", t="inlineStr")
                    ET.SubElement(ET.SubElement(cell, "is"), "t").text = record[key]
            archive.writestr(f"xl/worksheets/sheet{index}.xml", ET.tostring(sheet))
        archive.writestr("xl/workbook.xml", ET.tostring(book))
        archive.writestr("xl/_rels/workbook.xml.rels", ET.tostring(relationships))


class StockTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name) / "private"
        self.source = Path(self.directory.name) / "example.xlsx"
        workbook(self.source, TABLES)

    def test_normalizes_actual_net_value_and_keeps_identifiers_out(self):
        data = normalize_stock(self.source, "2026-09-30", "EXAMPLE")
        transaction = data["transactions"][0]
        self.assertEqual(transaction["gross_cents"], 20000)
        self.assertEqual(transaction["withholding_cents"], 4000)
        self.assertEqual(transaction["net_delivery_value_cents"], 16000)
        self.assertEqual(transaction["net_shares"], "1.6")
        self.assertEqual(data["schedule"][0]["date"], "2026-03-15")
        self.assertEqual(transaction["date"], "2026-03-16")
        self.assertNotIn("synthetic-id", json.dumps(data))
        self.assertNotIn("Synthetic-person", json.dumps(data))

    def test_rejects_inconsistent_shares_values_dates_and_transaction_types(self):
        cases = [
            ("Award Summary", 0, "Unvested", "3"),
            ("Award Summary", 0, "Award Price", "1.00"),
            ("Vest Schedules", 1, "Vest Shares", "3"),
            ("Transactions", 0, "Net Shares", "1.5"),
            ("Transactions", 0, "Taxable Spread", "199.99"),
            ("Transactions", 0, "Total Taxes", "201.00"),
            ("Transactions", 0, "Total Taxes", "80.00"),
            ("Transactions", 0, "Transaction Date", "2027-01-01"),
            ("Transactions", 0, "Transaction Type", "Stock Sale"),
        ]
        for sheet, index, field, value in cases:
            with self.subTest(field=field):
                tables = copy.deepcopy(TABLES)
                tables[sheet][index][field] = value
                workbook(self.source, tables)
                with self.assertRaises(DataError):
                    normalize_stock(self.source, "2026-09-30", "EXAMPLE")

    def test_duplicate_vests_and_incomplete_transaction_history_fail(self):
        tables = copy.deepcopy(TABLES)
        tables["Vest Schedules"].append(dict(tables["Vest Schedules"][0]))
        workbook(self.source, tables)
        with self.assertRaises(DataError):
            normalize_stock(self.source, "2026-09-30", "EXAMPLE")
        tables = copy.deepcopy(TABLES)
        tables["Transactions"][0].update({"Transaction Amt": "1", "Net Shares": "0.6",
                                          "Taxable Spread": "100.00"})
        workbook(self.source, tables)
        with self.assertRaises(DataError):
            normalize_stock(self.source, "2026-09-30", "EXAMPLE")

    def test_source_copy_is_immutable_owner_only_and_verified_on_load(self):
        original = self.source.read_bytes()
        output = import_stock(self.source, self.root, "2026-09-30", "EXAMPLE")
        raw = self.root / "exports/rsu-source-2026-09-30.xlsx"
        self.assertEqual(self.source.read_bytes(), original)
        self.assertEqual(raw.read_bytes(), original)
        self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(raw.stat().st_mode), 0o600)
        self.assertEqual(stock_data(self.root, "2026-09-30")["symbol"], "EXAMPLE")
        raw.write_bytes(original + b"changed")
        with self.assertRaises(DataError):
            stock_data(self.root, "2026-09-30")
        with self.assertRaises(DataError):
            import_stock(self.source, self.root, "2026-09-30", "EXAMPLE")

    def test_tampered_summary_future_observation_and_missing_input(self):
        self.assertIsNone(stock_data(self.root, "2026-09-30"))
        output = import_stock(self.source, self.root, "2026-09-30", "EXAMPLE")
        with self.assertRaises(DataError):
            stock_data(self.root, "2026-08-31")
        data = json.loads(output.read_text())
        data["transactions"][0]["gross_cents"] = 1
        output.write_text(json.dumps(data))
        with self.assertRaises(DataError):
            stock_data(self.root, "2026-09-30")


if __name__ == "__main__":
    unittest.main()
