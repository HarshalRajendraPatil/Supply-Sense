"""ReportLab digital PDF renderer producing clean, multi-layout commercial documents."""

from __future__ import annotations

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas

from app.common.money import format_money
from datasets.generator.documents.templates import DocumentSpec

_PAGE_W, _PAGE_H = A4  # 595.27 x 841.89 pt
_MARGIN = 36.0
_CONTENT_W = _PAGE_W - 2 * _MARGIN

_PALETTES = {
    "classic_grid": {
        "primary": colors.HexColor("#1f2937"),
        "accent": colors.HexColor("#374151"),
        "header_bg": colors.HexColor("#e5e7eb"),
        "header_fg": colors.HexColor("#111827"),
        "stripe": colors.HexColor("#f9fafb"),
        "grid": True,
    },
    "modern_stripe": {
        "primary": colors.HexColor("#0f4c81"),
        "accent": colors.HexColor("#1d6fa5"),
        "header_bg": colors.HexColor("#0f4c81"),
        "header_fg": colors.white,
        "stripe": colors.HexColor("#f1f5f9"),
        "grid": False,
    },
    "compact_industrial": {
        "primary": colors.HexColor("#1e3a2f"),
        "accent": colors.HexColor("#2f6f55"),
        "header_bg": colors.HexColor("#e6f0ec"),
        "header_fg": colors.HexColor("#10251c"),
        "stripe": colors.HexColor("#f5faf8"),
        "grid": True,
    },
}


def _col_layout(doc_type: str) -> list[tuple[str, float, str]]:
    """Return column (label, width, alignment) definitions summing to _CONTENT_W."""
    if doc_type == "delivery_receipt":
        specs = [
            ("Line", 34, "left"),
            ("SKU", 86, "left"),
            ("Description", 230, "left"),
            ("Qty", 45, "right"),
            ("Unit", 48, "left"),
            ("Status", _CONTENT_W - 443, "left"),
        ]
    else:
        specs = [
            ("Line", 28, "left"),
            ("SKU", 74, "left"),
            ("Description", 168, "left"),
            ("Qty", 36, "right"),
            ("Unit", 36, "left"),
            ("Unit Price", 68, "right"),
            ("Tax %", 38, "right"),
            ("Amount", _CONTENT_W - 448, "right"),
        ]
    return specs


def _wrap_text(text: str, max_chars: int) -> list[str]:
    words = text.split()
    if not words:
        return [""]
    lines: list[str] = []
    current = words[0]
    for word in words[1:]:
        if len(current) + 1 + len(word) <= max_chars:
            current = f"{current} {word}"
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines


def _draw_header(
    canvas: Canvas,
    spec: DocumentSpec,
    page_num: int,
    total_pages: int,
    pal: dict[str, object],
    page_lines: list[str],
) -> float:
    y = _PAGE_H - _MARGIN
    primary = pal["primary"]
    accent = pal["accent"]

    if spec.layout_variant == "modern_stripe":
        canvas.setFillColor(primary)
        canvas.rect(0, _PAGE_H - 78, _PAGE_W, 78, stroke=0, fill=1)
        canvas.setFillColor(colors.white)
        canvas.setFont("Helvetica-Bold", 18)
        canvas.drawString(_MARGIN, _PAGE_H - 42, spec.title)
        canvas.setFont("Helvetica", 10)
        canvas.drawString(_MARGIN, _PAGE_H - 60, f"{spec.supplier_name} ({spec.supplier_code})")
        canvas.setFont("Helvetica-Bold", 10)
        canvas.drawRightString(_PAGE_W - _MARGIN, _PAGE_H - 42, f"{spec.number_label}: {spec.doc_number}")
        canvas.setFont("Helvetica", 9)
        canvas.drawRightString(_PAGE_W - _MARGIN, _PAGE_H - 58, f"Page {page_num} of {total_pages}")
        page_lines.append(f"{spec.title} {spec.number_label}: {spec.doc_number}")
        page_lines.append(f"{spec.supplier_name} ({spec.supplier_code}) Page {page_num} of {total_pages}")
        y = _PAGE_H - 98
    else:
        canvas.setFillColor(primary)
        canvas.setFont("Helvetica-Bold", 18)
        canvas.drawString(_MARGIN, y - 16, spec.title)
        canvas.setFont("Helvetica-Bold", 11)
        canvas.drawRightString(_PAGE_W - _MARGIN, y - 14, spec.supplier_name)
        canvas.setFont("Helvetica", 9)
        canvas.setFillColor(colors.HexColor("#4b5563"))
        canvas.drawRightString(_PAGE_W - _MARGIN, y - 28, spec.supplier_address)
        canvas.drawString(_MARGIN, y - 32, f"Page {page_num} of {total_pages} | SYNTHETIC DEMO DOCUMENT")
        canvas.setStrokeColor(accent)
        canvas.setLineWidth(1.5)
        canvas.line(_MARGIN, y - 40, _PAGE_W - _MARGIN, y - 40)
        page_lines.append(f"{spec.title} {spec.supplier_name}")
        page_lines.append(f"Page {page_num} of {total_pages} | SYNTHETIC DEMO DOCUMENT {spec.supplier_address}")
        y -= 58

    if page_num == 1:
        # Parties section
        canvas.setFillColor(colors.HexColor("#111827"))
        canvas.setFont("Helvetica-Bold", 9)
        canvas.drawString(_MARGIN, y, "SUPPLIER")
        canvas.drawString(_MARGIN + 275, y, "BILL TO / SHIP TO")
        page_lines.append("SUPPLIER BILL TO / SHIP TO")
        y -= 13
        canvas.setFont("Helvetica", 9)
        supplier_block = [
            spec.supplier_name,
            spec.supplier_address,
            f"Supplier Code: {spec.supplier_code}",
            f"Supplier Tax ID: {spec.supplier_tax_id}",
        ]
        buyer_block = [
            spec.buyer_name,
            spec.buyer_address,
            f"Warehouse: {spec.warehouse_name}",
            f"Buyer Tax ID: {spec.buyer_tax_id}",
        ]
        for s_txt, b_txt in zip(supplier_block, buyer_block, strict=True):
            canvas.drawString(_MARGIN, y, s_txt[:48])
            canvas.drawString(_MARGIN + 275, y, b_txt[:48])
            page_lines.append(f"{s_txt[:48]} {b_txt[:48]}")
            y -= 12

        y -= 6
        # Metadata grid box
        meta_rows = [
            (f"{spec.number_label}: {spec.doc_number}", f"{spec.date_label}: {spec.doc_date}"),
            (f"Currency: {spec.currency}", f"Payment Terms: {spec.payment_terms}"),
        ]
        if spec.secondary_date_label and spec.secondary_date:
            meta_rows.append(
                (
                    f"{spec.secondary_date_label}: {spec.secondary_date}",
                    f"PO Reference: {spec.po_reference}" if spec.po_reference else (
                        f"Lead Time: {spec.lead_time_days} days" if spec.lead_time_days is not None else "Status: Issued"
                    ),
                )
            )
        elif spec.po_reference:
            meta_rows.append((f"PO Reference: {spec.po_reference}", "Inspection: Required"))

        box_h = len(meta_rows) * 16 + 10
        canvas.setFillColor(colors.HexColor("#f3f4f6"))
        canvas.setStrokeColor(colors.HexColor("#d1d5db"))
        canvas.setLineWidth(0.75)
        canvas.rect(_MARGIN, y - box_h, _CONTENT_W, box_h, stroke=1, fill=1)
        canvas.setFillColor(colors.HexColor("#111827"))
        canvas.setFont("Helvetica", 9)
        my = y - 14
        for left, right in meta_rows:
            canvas.drawString(_MARGIN + 8, my, left)
            canvas.drawString(_MARGIN + 275, my, right)
            page_lines.append(f"{left} {right}")
            my -= 16
        y -= box_h + 16
    else:
        y -= 6
        continuation = f"{spec.number_label}: {spec.doc_number} (continued)"
        canvas.setFillColor(colors.HexColor("#374151"))
        canvas.setFont("Helvetica-Bold", 9)
        canvas.drawString(_MARGIN, y, continuation)
        page_lines.append(continuation)
        y -= 18

    return y


def _draw_table_header(
    canvas: Canvas,
    y: float,
    cols: list[tuple[str, float, str]],
    pal: dict[str, object],
    page_lines: list[str],
) -> float:
    row_h = 20.0
    canvas.setFillColor(pal["header_bg"])
    canvas.rect(_MARGIN, y - row_h, _CONTENT_W, row_h, stroke=1 if pal["grid"] else 0, fill=1)
    canvas.setFillColor(pal["header_fg"])
    canvas.setFont("Helvetica-Bold", 8.5)
    x = _MARGIN
    header_parts: list[str] = []
    for label, width, align in cols:
        if align == "right":
            canvas.drawRightString(x + width - 4, y - 13, label)
        else:
            canvas.drawString(x + 4, y - 13, label)
        if pal["grid"]:
            canvas.setStrokeColor(colors.HexColor("#9ca3af"))
            canvas.setLineWidth(0.5)
            canvas.line(x, y, x, y - row_h)
        header_parts.append(label)
        x += width
    if pal["grid"]:
        canvas.line(_PAGE_W - _MARGIN, y, _PAGE_W - _MARGIN, y - row_h)
    page_lines.append(" ".join(header_parts))
    return y - row_h


def _draw_totals_and_notes(
    canvas: Canvas,
    y: float,
    spec: DocumentSpec,
    page_lines: list[str],
) -> None:
    y -= 16
    if spec.doc_type != "delivery_receipt":
        summary_x = _PAGE_W - _MARGIN - 205
        rows = [
            ("Subtotal:", format_money(spec.subtotal_minor, spec.currency)),
            ("Discount:", format_money(spec.discount_minor, spec.currency)),
            ("Tax:", format_money(spec.tax_minor, spec.currency)),
            ("Grand Total:", format_money(spec.total_minor, spec.currency)),
        ]
        for idx, (lbl, val) in enumerate(rows):
            is_total = idx == len(rows) - 1
            if is_total:
                canvas.setFillColor(colors.HexColor("#e5e7eb"))
                canvas.rect(summary_x - 6, y - 5, 211, 18, stroke=0, fill=1)
                canvas.setFont("Helvetica-Bold", 10)
            else:
                canvas.setFont("Helvetica", 9)
            canvas.setFillColor(colors.HexColor("#111827"))
            canvas.drawString(summary_x, y, lbl)
            canvas.drawRightString(_PAGE_W - _MARGIN - 4, y, val)
            page_lines.append(f"{lbl} {val}")
            y -= 18

    y -= 10
    canvas.setFont("Helvetica-Bold", 8.5)
    canvas.setFillColor(colors.HexColor("#374151"))
    canvas.drawString(_MARGIN, y, "Notes & Terms:")
    page_lines.append("Notes & Terms:")
    y -= 12
    canvas.setFont("Helvetica", 8)
    for note_line in _wrap_text(spec.notes, 92):
        canvas.drawString(_MARGIN, y, note_line)
        page_lines.append(note_line)
        y -= 11

    footer = "Generated synthetically for SupplySense Phase C OCR & layout evaluation."
    canvas.setFont("Helvetica-Oblique", 7.5)
    canvas.setFillColor(colors.HexColor("#6b7280"))
    canvas.drawString(_MARGIN, 22, footer)
    page_lines.append(footer)


def render_digital_pdf(spec: DocumentSpec, output_path: Path) -> list[str]:
    """Render ``spec`` to a clean digital PDF and return exact ground-truth page texts."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pal = _PALETTES[spec.layout_variant]
    cols = _col_layout(spec.doc_type)
    table_rows = spec.expected_table_rows()

    # Paginate cleanly so headers repeat and totals never overlap footer
    first_page_cap = 14
    other_page_cap = 26
    chunks: list[list[list[str]]] = []
    if len(table_rows) <= first_page_cap:
        chunks.append(table_rows)
    else:
        chunks.append(table_rows[:first_page_cap])
        rest = table_rows[first_page_cap:]
        for start in range(0, len(rest), other_page_cap):
            chunks.append(rest[start : start + other_page_cap])

    canvas = Canvas(str(output_path), pagesize=A4)
    canvas.setTitle(f"{spec.title} - {spec.doc_number}")
    canvas.setAuthor(spec.supplier_name)

    page_texts: list[str] = []
    total_pages = len(chunks)
    row_h = 20.0

    for page_idx, rows_on_page in enumerate(chunks, start=1):
        page_lines: list[str] = []
        y = _draw_header(canvas, spec, page_idx, total_pages, pal, page_lines)
        y = _draw_table_header(canvas, y, cols, pal, page_lines)

        canvas.setFont("Helvetica", 8)
        for r_i, row_vals in enumerate(rows_on_page):
            if r_i % 2 == 1:
                canvas.setFillColor(pal["stripe"])
                canvas.rect(_MARGIN, y - row_h, _CONTENT_W, row_h, stroke=0, fill=1)
            canvas.setStrokeColor(colors.HexColor("#d1d5db"))
            canvas.setLineWidth(0.5)
            canvas.line(_MARGIN, y - row_h, _PAGE_W - _MARGIN, y - row_h)

            x = _MARGIN
            canvas.setFillColor(colors.HexColor("#111827"))
            for val, (_lbl, width, align) in zip(row_vals, cols, strict=True):
                clipped = val[:34] if len(val) > 34 else val
                if align == "right":
                    canvas.drawRightString(x + width - 4, y - 13, clipped)
                else:
                    canvas.drawString(x + 4, y - 13, clipped)
                if pal["grid"]:
                    canvas.line(x, y, x, y - row_h)
                x += width
            if pal["grid"]:
                canvas.line(_PAGE_W - _MARGIN, y, _PAGE_W - _MARGIN, y - row_h)
            page_lines.append(" ".join(val[:34] if len(val) > 34 else val for val in row_vals))
            y -= row_h

        if page_idx == total_pages:
            _draw_totals_and_notes(canvas, y, spec, page_lines)
        else:
            cont = f"Continued on page {page_idx + 1}..."
            canvas.setFont("Helvetica-Oblique", 8)
            canvas.setFillColor(colors.HexColor("#6b7280"))
            canvas.drawRightString(_PAGE_W - _MARGIN, 28, cont)
            page_lines.append(cont)

        page_texts.append("\n".join(page_lines))
        canvas.showPage()

    canvas.save()
    return page_texts
