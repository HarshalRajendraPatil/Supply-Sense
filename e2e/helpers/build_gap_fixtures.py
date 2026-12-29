"""Generate realistic demo-org fixtures for full 4-type + Quick-Add + English OCR E2E testing."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import pymupdf

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from datasets.generator.documents.scan_degrader import create_hybrid_pdf, degrade_pdf_to_images  # noqa: E402


def _draw_header(page: pymupdf.Page, title: str, supplier: str, sup_code: str, doc_label: str, doc_no: str, page_str: str) -> None:
    page.draw_rect(pymupdf.Rect(0, 0, 595, 72), color=(0.06, 0.25, 0.22), fill=(0.06, 0.25, 0.22))
    page.insert_text((36, 36), title, fontsize=19, color=(1, 1, 1), fontname="helv")
    page.insert_text((36, 56), f"{supplier} ({sup_code})" if sup_code else supplier, fontsize=10, color=(0.85, 0.95, 0.92))
    page.insert_text((390, 38), f"{doc_label}: {doc_no}", fontsize=9.8, color=(1, 1, 1))
    page.insert_text((390, 55), page_str, fontsize=9, color=(0.85, 0.95, 0.92))


def _draw_parties(page: pymupdf.Page, supplier: str, sup_code: str, sup_tax: str) -> None:
    page.insert_text((36, 102), "SUPPLIER", fontsize=8, color=(0.35, 0.4, 0.45))
    page.insert_text((36, 118), supplier, fontsize=10, color=(0.1, 0.1, 0.12))
    if sup_code:
        page.insert_text((36, 134), f"Supplier Code: {sup_code}", fontsize=9, color=(0.2, 0.2, 0.25))
    if sup_tax:
        page.insert_text((36, 149), f"Supplier Tax ID: {sup_tax}", fontsize=9, color=(0.2, 0.2, 0.25))
    page.insert_text((310, 102), "BILL TO / SHIP TO", fontsize=8, color=(0.35, 0.4, 0.45))
    page.insert_text((310, 118), "Meridian Industrial Supply Pvt Ltd", fontsize=10, color=(0.1, 0.1, 0.12))
    page.insert_text((310, 134), "Buyer Tax ID: 27AABCM1029K1Z4", fontsize=9, color=(0.2, 0.2, 0.25))


def _draw_table(page: pymupdf.Page, headers: list[str], xs: list[int], rows: list[tuple[str, ...]], y0: int = 246) -> int:
    page.draw_rect(pymupdf.Rect(36, y0, 559, y0 + 22), color=(0.1, 0.3, 0.27), fill=(0.1, 0.3, 0.27))
    for i, h in enumerate(headers):
        page.insert_text((xs[i] + 4, y0 + 14), h, fontsize=8.4, color=(1, 1, 1))
    y = y0 + 22
    for row in rows:
        page.draw_rect(pymupdf.Rect(36, y, 559, y + 22), color=(0.82, 0.85, 0.88))
        for i, val in enumerate(row):
            page.insert_text((xs[i] + 4, y + 14), str(val), fontsize=8.1, color=(0.1, 0.1, 0.12))
        y += 22
    return y


def build_hybrid_quotation(out_path: Path, run_id: str) -> None:
    tmp = out_path.with_name("_tmp_qtn.pdf")
    doc = pymupdf.open()
    # Page 1: digital
    p1 = doc.new_page(width=595, height=842)
    qno = f"QTN-E2E-{run_id}"
    _draw_header(p1, "SUPPLIER QUOTATION", "Velocity Motion Systems", "SUP-VMS", "Quotation No", qno, "Page 1 of 2")
    _draw_parties(p1, "Velocity Motion Systems", "SUP-VMS", "24AAACV4321D1Z1")
    p1.draw_rect(pymupdf.Rect(36, 170, 559, 224), color=(0.82, 0.85, 0.88), fill=(0.96, 0.97, 0.98))
    p1.insert_text((46, 190), f"Quotation No: {qno}", fontsize=9)
    p1.insert_text((46, 208), "Currency: INR", fontsize=9)
    p1.insert_text((220, 190), "Quotation Date: 2026-12-29", fontsize=9)
    p1.insert_text((220, 208), "Payment Terms: Net 30", fontsize=9)
    p1.insert_text((400, 190), "Valid Until: 2027-02-15", fontsize=9)
    p1.insert_text((400, 208), "Lead Time: 10 days", fontsize=9)
    xs = [36, 66, 152, 330, 368, 405, 468, 505, 559]
    _draw_table(
        p1,
        ["Line", "SKU", "Description", "Qty", "Unit", "Unit Price", "Tax %", "Amount"],
        xs,
        [("1", "BRG-6205-2RS", "Deep Groove Ball Bearing 6205-2RS", "12", "pcs", "INR 260.00", "18%", "INR 3,681.60")],
    )
    # Page 2: converted to mild scan inside create_hybrid_pdf
    p2 = doc.new_page(width=595, height=842)
    _draw_header(p2, "SUPPLIER QUOTATION", "Velocity Motion Systems", "SUP-VMS", "Quotation No", qno, "Page 2 of 2")
    y_end = _draw_table(
        p2,
        ["Line", "SKU", "Description", "Qty", "Unit", "Unit Price", "Tax %", "Amount"],
        xs,
        [("2", "SEN-IND-500", "Industrial Proximity Sensor X500", "5", "unit", "INR 290.00", "18%", "INR 1,711.00")],
        y0=110,
    )
    p2.insert_text((380, y_end + 32), "Subtotal: INR 4,570.00", fontsize=9.5)
    p2.insert_text((380, y_end + 50), "Tax: INR 822.60", fontsize=9.5)
    p2.insert_text((380, y_end + 70), "Grand Total: INR 5,392.60", fontsize=10.5)
    doc.save(str(tmp))
    doc.close()
    create_hybrid_pdf(tmp, out_path, np.random.default_rng(11), dpi=180)
    tmp.unlink()


def build_scanned_delivery_receipt(out_path: Path, run_id: str, po_number: str) -> None:
    tmp = out_path.with_name("_tmp_dr.pdf")
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    dno = f"DC-E2E-{run_id}"
    _draw_header(p, "DELIVERY RECEIPT", "Bharat Electronics Corp", "SUP-BEC", "Receipt No", dno, "Page 1 of 1")
    _draw_parties(p, "Bharat Electronics Corp", "SUP-BEC", "27AAACB1234F1Z5")
    p.draw_rect(pymupdf.Rect(36, 170, 559, 224), color=(0.82, 0.85, 0.88), fill=(0.96, 0.97, 0.98))
    p.insert_text((46, 190), f"Receipt No: {dno}", fontsize=9)
    p.insert_text((46, 208), "Currency: INR", fontsize=9)
    p.insert_text((240, 190), "Delivery Date: 2026-12-29", fontsize=9)
    p.insert_text((240, 208), f"PO Reference: {po_number}", fontsize=9)
    xs = [36, 70, 165, 395, 465, 559]
    _draw_table(
        p,
        ["Line", "SKU", "Description", "Qty", "Unit"],
        xs,
        [("1", "PLC-IO-16CH", "16-Channel Digital I/O Module", "6", "pcs")],
    )
    p.insert_text((36, 330), "Received in good condition at Mumbai Central Depot.", fontsize=9, color=(0.25, 0.3, 0.35))
    doc.save(str(tmp))
    doc.close()
    degrade_pdf_to_images(tmp, out_path, "PNG", "mild", np.random.default_rng(19), dpi=200)
    tmp.unlink()


def build_new_vendor_sku_invoice(out_path: Path, run_id: str) -> None:
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    sup_name = f"Kestrel Automation {run_id}"
    sup_code = f"SUP-K{run_id}"
    sku = f"KST-{run_id}-01"
    inv_no = f"INV-NEW-{run_id}"
    _draw_header(p, "TAX INVOICE", sup_name, sup_code, "Invoice No", inv_no, "Page 1 of 1")
    _draw_parties(p, sup_name, sup_code, "27AAACK9999K1Z5")
    p.draw_rect(pymupdf.Rect(36, 170, 559, 224), color=(0.82, 0.85, 0.88), fill=(0.96, 0.97, 0.98))
    p.insert_text((46, 190), f"Invoice No: {inv_no}", fontsize=9)
    p.insert_text((46, 208), "Currency: INR", fontsize=9)
    p.insert_text((220, 190), "Invoice Date: 2026-12-29", fontsize=9)
    p.insert_text((220, 208), "Payment Terms: Net 15", fontsize=9)
    xs = [36, 66, 152, 330, 368, 405, 468, 505, 559]
    y_end = _draw_table(
        p,
        ["Line", "SKU", "Description", "Qty", "Unit", "Unit Price", "Tax %", "Amount"],
        xs,
        [("1", sku, "Precision Servo Coupler 24mm", "3", "pcs", "INR 1,500.00", "18%", "INR 5,310.00")],
    )
    p.insert_text((380, y_end + 30), "Subtotal: INR 4,500.00", fontsize=9.5)
    p.insert_text((380, y_end + 48), "Tax: INR 810.00", fontsize=9.5)
    p.insert_text((380, y_end + 68), "Grand Total: INR 5,310.00", fontsize=10.5)
    doc.save(str(out_path))
    doc.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--po-number", required=True)
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    build_hybrid_quotation(args.out_dir / f"DEMO_QTN_velocity_hybrid_{args.run_id}.pdf", args.run_id)
    build_scanned_delivery_receipt(
        args.out_dir / f"DEMO_DR_bharat_scanned_{args.run_id}.png",
        args.run_id,
        args.po_number,
    )
    build_new_vendor_sku_invoice(args.out_dir / f"DEMO_INV_new_vendor_sku_{args.run_id}.pdf", args.run_id)
    print(f"Generated 3 gap-fix fixtures for run_id={args.run_id}")


if __name__ == "__main__":
    main()
