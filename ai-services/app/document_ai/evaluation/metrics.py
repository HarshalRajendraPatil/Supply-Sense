"""Pure evaluation metrics for OCR, layout, tables, and key-value extraction (PRD §15.1)."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import asdict, dataclass
from typing import Any

from app.common.normalize import normalize_whitespace
from app.schemas.document_ocr import DocumentOcrResult

_ALNUM_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:[./-][A-Za-z0-9]+)*")


def _edit_distance(ref: list[str] | str, hyp: list[str] | str) -> int:
    """Memory-efficient Levenshtein distance for strings or word sequences."""
    n = len(ref)
    m = len(hyp)
    if n == 0:
        return m
    if m == 0:
        return n
    if n < m:
        ref, hyp = hyp, ref
        n, m = m, n

    prev = list(range(m + 1))
    for i in range(1, n + 1):
        curr = [i] + [0] * m
        r_item = ref[i - 1]
        for j in range(1, m + 1):
            cost = 0 if r_item == hyp[j - 1] else 1
            curr[j] = min(
                prev[j] + 1,      # deletion
                curr[j - 1] + 1,  # insertion
                prev[j - 1] + cost,
            )
        prev = curr
    return prev[m]


def character_error_rate(reference: str, hypothesis: str) -> float:
    """Compute whitespace-normalized Character Error Rate (clamped only against 0-div)."""
    ref = normalize_whitespace(reference).lower()
    hyp = normalize_whitespace(hypothesis).lower()
    if not ref:
        return 0.0 if not hyp else 1.0
    return round(_edit_distance(ref, hyp) / len(ref), 4)


def compact_character_error_rate(reference: str, hypothesis: str) -> float:
    """Compute whitespace-stripped alphanumeric CER (isolates character errors from spacing)."""
    ref = re.sub(r"[^a-z0-9]", "", reference.lower())
    hyp = re.sub(r"[^a-z0-9]", "", hypothesis.lower())
    if not ref:
        return 0.0 if not hyp else 1.0
    return round(_edit_distance(ref, hyp) / len(ref), 4)


def word_error_rate(reference: str, hypothesis: str) -> float:
    """Compute whitespace-normalized Word Error Rate."""
    ref_words = normalize_whitespace(reference).lower().split()
    hyp_words = normalize_whitespace(hypothesis).lower().split()
    if not ref_words:
        return 0.0 if not hyp_words else 1.0
    return round(_edit_distance(ref_words, hyp_words) / len(ref_words), 4)


def token_bag_f1(reference: str, hypothesis: str) -> dict[str, float]:
    """Order-invariant token F1 (isolates OCR accuracy from PDF column-ordering differences)."""
    ref_counts = Counter(_ALNUM_TOKEN_RE.findall(reference.lower()))
    hyp_counts = Counter(_ALNUM_TOKEN_RE.findall(hypothesis.lower()))
    if not ref_counts and not hyp_counts:
        return {"precision": 1.0, "recall": 1.0, "f1": 1.0}
    if not ref_counts or not hyp_counts:
        return {"precision": 0.0, "recall": 0.0, "f1": 0.0}

    overlap = sum((ref_counts & hyp_counts).values())
    precision = overlap / sum(hyp_counts.values())
    recall = overlap / sum(ref_counts.values())
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
    }


def _norm_compact(text: str) -> str:
    """Compact lowercase alphanumeric representation for fuzzy value-presence checks."""
    return re.sub(r"[^a-z0-9]", "", text.lower())


@dataclass(frozen=True, slots=True)
class DocumentEvalMetrics:
    """Full evaluation scorecard for a single processed sample document."""

    doc_id: str
    file_name: str
    doc_type: str
    layout_variant: str
    delivery_format: str
    evaluation_tier: str
    currency: str
    page_count_expected: int
    page_count_actual: int
    cer: float
    cer_no_space: float
    wer: float
    token_precision: float
    token_recall: float
    token_f1: float
    critical_values_found: int
    critical_values_total: int
    critical_value_recall: float
    table_rows_expected: int
    table_rows_extracted: int
    table_row_recall: float
    table_cell_sku_recall: float
    kv_key_recall: float
    avg_confidence: float
    skew_applied_deg: float
    skew_detected_deg: float
    skew_error_deg: float | None
    prompt_injection_expected: bool
    prompt_injection_flagged: bool
    processing_ms: float
    engines_used: list[str]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def evaluate_document_result(
    result: DocumentOcrResult,
    ground_truth: dict[str, Any],
) -> DocumentEvalMetrics:
    """Score one ``DocumentOcrResult`` against its separate ground-truth JSON."""
    ref_text = str(ground_truth.get("expected_full_text", ""))
    hyp_text = result.raw_text
    hyp_compact = _norm_compact(hyp_text)

    cer = character_error_rate(ref_text, hyp_text)
    cer_ns = compact_character_error_rate(ref_text, hyp_text)
    wer = word_error_rate(ref_text, hyp_text)
    bag = token_bag_f1(ref_text, hyp_text)

    # Critical value recall: doc number, tax ID, currency totals, and every SKU code.
    expected_kv: dict[str, str] = ground_truth.get("expected_kv_pairs", {})
    critical_values: list[str] = []
    for k, v in expected_kv.items():
        if k in ("Invoice No", "PO Number", "Quotation No", "Receipt No", "Supplier Tax ID", "Grand Total"):
            critical_values.append(str(v))
    expected_rows: list[list[str]] = ground_truth.get("expected_table_rows", [])
    expected_skus = [str(row[1]) for row in expected_rows if len(row) > 1]
    critical_values.extend(expected_skus)

    # For tabular CSV docs without summary sheet, only evaluate SKUs present in the file.
    if ground_truth.get("delivery_format") == "csv":
        critical_values = expected_skus

    crit_found = sum(1 for val in critical_values if _norm_compact(val) in hyp_compact)
    crit_total = len(critical_values)
    crit_recall = round(crit_found / crit_total, 4) if crit_total else 1.0

    # Table row & SKU presence inside reconstructed tables (excluding XLSX metadata KV sheet).
    item_tables = [t for t in result.tables if (t.sheet_name or "").lower() != "summary"]
    extracted_rows = sum(len(t.rows) for t in item_tables)
    row_recall = (
        round(min(1.0, extracted_rows / len(expected_rows)), 4) if expected_rows else 1.0
    )
    table_text_compact = _norm_compact(" ".join(" ".join(r) for t in item_tables for r in t.rows))
    skus_in_tables = sum(1 for sku in expected_skus if _norm_compact(sku) in table_text_compact)
    sku_table_recall = round(skus_in_tables / len(expected_skus), 4) if expected_skus else 1.0

    # KV key recall (skip CSV files which are pure line-item tables)
    if ground_truth.get("delivery_format") == "csv":
        kv_recall = 1.0
    else:
        found_keys_compact = {_norm_compact(kv.key) for kv in result.key_value_pairs}
        # XLSX Summary sheet uses "Supplier" / doc number / etc.
        target_keys = (
            [k for k in expected_kv if k in ("Invoice No", "PO Number", "Quotation No", "Receipt No", "Supplier Tax ID", "Currency", "Grand Total")]
            if ground_truth.get("delivery_format") == "xlsx"
            else list(expected_kv.keys())
        )
        kv_hits = sum(
            1
            for k in target_keys
            if _norm_compact(k) in found_keys_compact
            or any(_norm_compact(k) in fk or fk in _norm_compact(k) for fk in found_keys_compact if fk)
        )
        kv_recall = round(kv_hits / len(target_keys), 4) if target_keys else 1.0

    skew_applied = float(ground_truth.get("skew_applied_deg", 0.0))
    skew_detected = 0.0
    if result.pages:
        ocr_pages = [p for p in result.pages if p.method == "ocr"]
        if ocr_pages:
            skew_detected = float(ocr_pages[0].skew_angle_deg)
    skew_error = (
        round(abs(abs(skew_applied) - abs(skew_detected)), 2)
        if any(p.method == "ocr" for p in result.pages) and abs(skew_applied) >= 0.3
        else None
    )

    inj_expected = bool(ground_truth.get("contains_prompt_injection", False))
    inj_flagged = any(f.code.startswith("prompt_injection_") for f in result.security_flags)

    return DocumentEvalMetrics(
        doc_id=str(ground_truth["doc_id"]),
        file_name=result.file_name,
        doc_type=str(ground_truth["doc_type"]),
        layout_variant=str(ground_truth["layout_variant"]),
        delivery_format=str(ground_truth["delivery_format"]),
        evaluation_tier=str(ground_truth["evaluation_tier"]),
        currency=str(ground_truth["currency"]),
        page_count_expected=int(ground_truth.get("page_count", 1)),
        page_count_actual=result.page_count,
        cer=cer,
        cer_no_space=cer_ns,
        wer=wer,
        token_precision=bag["precision"],
        token_recall=bag["recall"],
        token_f1=bag["f1"],
        critical_values_found=crit_found,
        critical_values_total=crit_total,
        critical_value_recall=crit_recall,
        table_rows_expected=len(expected_rows),
        table_rows_extracted=extracted_rows,
        table_row_recall=row_recall,
        table_cell_sku_recall=sku_table_recall,
        kv_key_recall=kv_recall,
        avg_confidence=result.avg_confidence,
        skew_applied_deg=skew_applied,
        skew_detected_deg=skew_detected,
        skew_error_deg=skew_error,
        prompt_injection_expected=inj_expected,
        prompt_injection_flagged=inj_flagged,
        processing_ms=result.total_processing_ms,
        engines_used=sorted(result.engine_summary.keys()),
    )
