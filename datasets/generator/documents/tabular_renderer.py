"""CSV and XLSX sample commercial document renderers."""

from __future__ import annotations

import csv
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font

from app.common.money import format_money
from datasets.generator.documents.templates import DocumentSpec


def render_csv_document(spec: DocumentSpec, output_path: Path) -> list[str]:
    """Write a supplier CSV document and return its expected canonical page text."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    headers = spec.expected_table_headers()
    rows = spec.expected_table_rows()

    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)
        writer.writerows(rows)

    lines = [" ".join(headers), *(" ".join(r) for r in rows)]
    return ["\n".join(lines)]


def render_xlsx_document(spec: DocumentSpec, output_path: Path) -> list[str]:
    """Write a multi-sheet XLSX document (metadata sheet + line items sheet)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()

    ws_items = wb.active
    ws_items.title = "LineItems"
    headers = spec.expected_table_headers()
    rows = spec.expected_table_rows()
    ws_items.append(headers)
    for cell in ws_items[1]:
        cell.font = Font(bold=True)
    for row in rows:
        ws_items.append(row)

    ws_meta = wb.create_sheet(title="Summary")
    ws_meta.append(["Field", "Value"])
    for cell in ws_meta[1]:
        cell.font = Font(bold=True)
    ws_meta.append([spec.number_label, spec.doc_number])
    ws_meta.append([spec.date_label, spec.doc_date])
    ws_meta.append(["Supplier", spec.supplier_name])
    ws_meta.append(["Supplier Tax ID", spec.supplier_tax_id])
    ws_meta.append(["Currency", spec.currency])
    ws_meta.append(["Grand Total", format_money(spec.total_minor, spec.currency)])

    wb.save(str(output_path))
    items_text = "\n".join([" ".join(headers), *(" ".join(r) for r in rows)])
    summary_text = "\n".join(
        [
            "Field Value",
            f"{spec.number_label} {spec.doc_number}",
            f"{spec.date_label} {spec.doc_date}",
            f"Supplier {spec.supplier_name}",
            f"Supplier Tax ID {spec.supplier_tax_id}",
            f"Currency {spec.currency}",
            f"Grand Total {format_money(spec.total_minor, spec.currency)}",
        ]
    )
    return [items_text, summary_text]
