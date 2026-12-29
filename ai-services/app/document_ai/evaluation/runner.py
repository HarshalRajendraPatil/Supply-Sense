"""CLI benchmark runner scoring DocumentOcrPipeline against synthetic ground truth.

Usage (from repo root):
    ai-services/.venv/bin/python -m app.document_ai.evaluation.runner --ablation
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import defaultdict
from pathlib import Path
from typing import Any

import pymupdf
from PIL import Image

from app.common.artifacts import atomic_write_json, read_json
from app.core.config import get_settings
from app.document_ai.evaluation.html_report import write_html_inspector
from app.document_ai.evaluation.metrics import DocumentEvalMetrics, evaluate_document_result
from app.document_ai.ocr.preprocess import decode_image_bytes_to_rgb, preprocess_image_for_ocr
from app.document_ai.pdf.renderer import render_pdf_page_to_rgb
from app.document_ai.pipeline import DocumentOcrPipeline
from app.schemas.document_ocr import DocumentOcrResult


def _mean(vals: list[float]) -> float:
    return round(sum(vals) / len(vals), 4) if vals else 0.0


def _percentile(vals: list[float], p: float) -> float:
    if not vals:
        return 0.0
    ordered = sorted(vals)
    idx = min(len(ordered) - 1, max(0, round((p / 100.0) * (len(ordered) - 1))))
    return round(ordered[idx], 2)


def _save_page_previews(
    file_path: Path,
    result: DocumentOcrResult,
    preview_dir: Path,
    doc_id: str,
    *,
    enable_preprocessing: bool,
    max_skew_deg: float,
) -> dict[int, str]:
    """Save lightweight PNG previews matching the coordinate frame of extracted boxes."""
    if result.mime_type in ("text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"):
        return {}
    preview_dir.mkdir(parents=True, exist_ok=True)
    paths: dict[int, str] = {}
    raw = file_path.read_bytes()

    if result.mime_type == "application/pdf":
        doc = pymupdf.open(stream=raw, filetype="pdf")
        try:
            for page_res in result.pages:
                p_idx = page_res.page - 1
                rgb = render_pdf_page_to_rgb(doc[p_idx], dpi=150 if page_res.method == "pymupdf_text" else 220, max_dim=1800)
                if page_res.method == "ocr" and enable_preprocessing:
                    rgb = preprocess_image_for_ocr(rgb, max_skew_deg=max_skew_deg, max_long_side=1800).image_rgb
                out_img = preview_dir / f"{doc_id}_p{page_res.page}.png"
                Image.fromarray(rgb).save(out_img, format="PNG", optimize=True)
                paths[page_res.page] = f"artifacts/pages/{out_img.name}"
        finally:
            doc.close()
    else:
        rgb, rotated = decode_image_bytes_to_rgb(raw)
        if enable_preprocessing:
            rgb = preprocess_image_for_ocr(rgb, max_skew_deg=max_skew_deg, max_long_side=1800, exif_rotated=rotated).image_rgb
        out_img = preview_dir / f"{doc_id}_p1.png"
        Image.fromarray(rgb).save(out_img, format="PNG", optimize=True)
        paths[1] = f"artifacts/pages/{out_img.name}"
    return paths


def _summarize(metrics: list[DocumentEvalMetrics], *, preprocessing_enabled: bool) -> dict[str, Any]:
    by_tier: dict[str, list[DocumentEvalMetrics]] = defaultdict(list)
    by_type: dict[str, list[DocumentEvalMetrics]] = defaultdict(list)
    engines: set[str] = set()
    for m in metrics:
        by_tier[m.evaluation_tier].append(m)
        by_type[m.doc_type].append(m)
        engines.update(m.engines_used)

    latencies = [m.processing_ms for m in metrics]
    inj_docs = [m for m in metrics if m.prompt_injection_expected]

    def group_stats(items: list[DocumentEvalMetrics]) -> dict[str, Any]:
        skew_errs = [i.skew_error_deg for i in items if i.skew_error_deg is not None]
        return {
            "count": len(items),
            "mean_cer": _mean([i.cer for i in items]),
            "mean_cer_no_space": _mean([i.cer_no_space for i in items]),
            "mean_wer": _mean([i.wer for i in items]),
            "mean_token_f1": _mean([i.token_f1 for i in items]),
            "mean_critical_value_recall": _mean([i.critical_value_recall for i in items]),
            "mean_table_row_recall": _mean([i.table_row_recall for i in items]),
            "mean_table_sku_recall": _mean([i.table_cell_sku_recall for i in items]),
            "mean_kv_key_recall": _mean([i.kv_key_recall for i in items]),
            "mean_confidence": _mean([i.avg_confidence for i in items]),
            "mean_skew_error_deg": round(statistics.mean(skew_errs), 2) if skew_errs else None,
            "p50_ms": _percentile([i.processing_ms for i in items], 50),
            "p95_ms": _percentile([i.processing_ms for i in items], 95),
        }

    return {
        "document_count": len(metrics),
        "preprocessing_enabled": preprocessing_enabled,
        "engines": sorted(engines),
        "mean_cer": _mean([m.cer for m in metrics]),
        "mean_cer_no_space": _mean([m.cer_no_space for m in metrics]),
        "mean_wer": _mean([m.wer for m in metrics]),
        "mean_token_f1": _mean([m.token_f1 for m in metrics]),
        "mean_critical_value_recall": _mean([m.critical_value_recall for m in metrics]),
        "mean_table_row_recall": _mean([m.table_row_recall for m in metrics]),
        "mean_table_sku_recall": _mean([m.table_cell_sku_recall for m in metrics]),
        "mean_kv_key_recall": _mean([m.kv_key_recall for m in metrics]),
        "prompt_injection_recall": (
            round(sum(1 for i in inj_docs if i.prompt_injection_flagged) / len(inj_docs), 4)
            if inj_docs
            else None
        ),
        "p50_ms": _percentile(latencies, 50),
        "p95_ms": _percentile(latencies, 95),
        "by_tier": {k: group_stats(v) for k, v in sorted(by_tier.items())},
        "by_doc_type": {k: group_stats(v) for k, v in sorted(by_type.items())},
    }


def _render_markdown_report(summary: dict[str, Any], ablation: dict[str, Any] | None) -> str:
    lines = [
        "# Document OCR & Layout Extraction Benchmark Report",
        "",
        f"- **Documents evaluated:** {summary['document_count']} (synthetic multi-layout dataset)",
        f"- **Engines used:** {', '.join(summary['engines'])}",
        f"- **Preprocessing enabled:** {summary['preprocessing_enabled']}",
        f"- **Mean CER:** {summary['mean_cer'] * 100:.2f}% | **Mean CER (no-space):** {summary['mean_cer_no_space'] * 100:.2f}% | **Mean WER:** {summary['mean_wer'] * 100:.2f}% | **Mean Token F1:** {summary['mean_token_f1'] * 100:.2f}%",
        f"- **Critical Value Recall:** {summary['mean_critical_value_recall'] * 100:.2f}%",
        f"- **Table Row Recall:** {summary['mean_table_row_recall'] * 100:.2f}% | **Table SKU Recall:** {summary['mean_table_sku_recall'] * 100:.2f}%",
        f"- **KV Key Recall:** {summary['mean_kv_key_recall'] * 100:.2f}%",
        f"- **Prompt-Injection Flag Recall:** {summary['prompt_injection_recall']}",
        f"- **Latency:** p50 = {summary['p50_ms']:.0f} ms, p95 = {summary['p95_ms']:.0f} ms",
        "",
        "## Metrics by Evaluation Tier",
        "",
        "| Tier | Docs | Token F1 | CER (raw) | CER (no-space) | Critical Recall | Table Row Recall | Table SKU Recall | KV Recall | Skew Err (deg) | p50 ms |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for tier, s in summary["by_tier"].items():
        skew_txt = f"{s['mean_skew_error_deg']:.2f}" if s["mean_skew_error_deg"] is not None else "—"
        lines.append(
            f"| `{tier}` | {s['count']} | {s['mean_token_f1'] * 100:.1f}% | {s['mean_cer'] * 100:.1f}% | "
            f"{s['mean_cer_no_space'] * 100:.1f}% | {s['mean_critical_value_recall'] * 100:.1f}% | "
            f"{s['mean_table_row_recall'] * 100:.1f}% | {s['mean_table_sku_recall'] * 100:.1f}% | "
            f"{s['mean_kv_key_recall'] * 100:.1f}% | {skew_txt} | {s['p50_ms']:.0f} |"
        )

    lines.extend([
        "",
        "## Metrics by Document Type",
        "",
        "| Document Type | Docs | Token F1 | Critical Recall | Table Row Recall | KV Recall |",
        "|---|---:|---:|---:|---:|---:|",
    ])
    for dtype, s in summary["by_doc_type"].items():
        lines.append(
            f"| `{dtype}` | {s['count']} | {s['mean_token_f1'] * 100:.1f}% | "
            f"{s['mean_critical_value_recall'] * 100:.1f}% | {s['mean_table_row_recall'] * 100:.1f}% | "
            f"{s['mean_kv_key_recall'] * 100:.1f}% |"
        )

    if ablation:
        lines.extend([
            "",
            "## Preprocessing Ablation (Skewed/Noisy Scans)",
            "",
            "| Tier | Mode | Token F1 | CER | Critical Recall |",
            "|---|---|---:|---:|---:|",
        ])
        for row in ablation["rows"]:
            lines.append(
                f"| `{row['tier']}` | {row['mode']} | {row['token_f1'] * 100:.1f}% | "
                f"{row['cer'] * 100:.1f}% | {row['critical_recall'] * 100:.1f}% |"
            )

    lines.append("")
    return "\n".join(lines)


def run_benchmark(
    *,
    sample_docs_dir: Path,
    gt_dir: Path,
    output_dir: Path,
    limit: int | None = None,
    run_ablation: bool = False,
) -> dict[str, Any]:
    settings = get_settings()
    manifest = read_json(sample_docs_dir / "manifest.json")
    docs = manifest["documents"][:limit] if limit else manifest["documents"]

    pipeline = DocumentOcrPipeline(settings=settings, enable_preprocessing=True)
    preview_dir = output_dir / "artifacts" / "pages"
    metrics_list: list[DocumentEvalMetrics] = []
    inspector_docs: list[dict[str, Any]] = []

    for entry in docs:
        doc_path = sample_docs_dir / entry["file_name"]
        gt = read_json(gt_dir / entry["gt_file"])
        result = pipeline.process_file(doc_path, declared_mime=entry["mime_type"])
        m = evaluate_document_result(result, gt)
        metrics_list.append(m)

        previews = _save_page_previews(
            doc_path,
            result,
            preview_dir,
            m.doc_id,
            enable_preprocessing=True,
            max_skew_deg=settings.ocr_max_skew_degrees,
        )

        inspector_docs.append(
            {
                "metrics": m.to_dict(),
                "security_flags": [f.model_dump() for f in result.security_flags],
                "tables": [t.model_dump(exclude={"cells"}) for t in result.tables],
                "key_value_pairs": [kv.model_dump(exclude={"bbox"}) for kv in result.key_value_pairs],
                "pages": [
                    {
                        "page": p.page,
                        "method": p.method,
                        "engine_used": p.engine_used,
                        "skew_angle_deg": p.skew_angle_deg,
                        "raw_text": p.raw_text,
                        "preview_image": previews.get(p.page),
                        "sheet_name": p.tables[0].sheet_name if p.tables and p.tables[0].sheet_name else None,
                        "lines": [
                            {
                                "text": line.text,
                                "confidence": line.confidence,
                                "bbox": line.bbox.model_dump(),
                            }
                            for line in p.lines
                        ],
                        "regions": [
                            {
                                "region_type": r.region_type,
                                "bbox": r.bbox.model_dump(),
                            }
                            for r in p.regions
                        ],
                    }
                    for p in result.pages
                ],
            }
        )

    ablation_summary: dict[str, Any] | None = None
    if run_ablation:
        raw_pipe = DocumentOcrPipeline(settings=settings, enable_preprocessing=False)
        scan_entries = [e for e in docs if e["evaluation_tier"] in ("scan_mild", "scan_heavy")][:8]
        raw_by_tier: dict[str, list[DocumentEvalMetrics]] = defaultdict(list)
        prep_by_tier: dict[str, list[DocumentEvalMetrics]] = defaultdict(list)
        metrics_by_id = {m.doc_id: m for m in metrics_list}
        for entry in scan_entries:
            gt = read_json(gt_dir / entry["gt_file"])
            raw_res = raw_pipe.process_file(sample_docs_dir / entry["file_name"], declared_mime=entry["mime_type"])
            raw_m = evaluate_document_result(raw_res, gt)
            raw_by_tier[entry["evaluation_tier"]].append(raw_m)
            prep_by_tier[entry["evaluation_tier"]].append(metrics_by_id[entry["doc_id"]])
        rows = []
        for tier in sorted(raw_by_tier.keys()):
            for mode, items in (("preprocessing_off", raw_by_tier[tier]), ("preprocessing_on", prep_by_tier[tier])):
                rows.append(
                    {
                        "tier": tier,
                        "mode": mode,
                        "token_f1": _mean([i.token_f1 for i in items]),
                        "cer": _mean([i.cer for i in items]),
                        "critical_recall": _mean([i.critical_value_recall for i in items]),
                    }
                )
        ablation_summary = {"sample_size": len(scan_entries), "rows": rows}

    summary = _summarize(metrics_list, preprocessing_enabled=True)
    report_payload = {
        "summary": summary,
        "ablation": ablation_summary,
        "documents": inspector_docs,
    }

    output_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(
        output_dir / "ocr_benchmark.json",
        {"summary": summary, "ablation": ablation_summary, "per_document": [m.to_dict() for m in metrics_list]},
    )
    (output_dir / "ocr_benchmark.md").write_text(
        _render_markdown_report(summary, ablation_summary),
        encoding="utf-8",
    )
    write_html_inspector(output_dir / "ocr_inspector.html", report_payload)
    return summary


def build_parser() -> argparse.ArgumentParser:
    settings = get_settings()
    parser = argparse.ArgumentParser(description="Benchmark DocumentOcrPipeline on synthetic documents.")
    parser.add_argument("--sample-docs-dir", type=Path, default=settings.datasets_dir / "sample_documents")
    parser.add_argument("--gt-dir", type=Path, default=settings.datasets_dir / "evaluation" / "documents_gt")
    parser.add_argument("--output-dir", type=Path, default=settings.eval_reports_dir)
    parser.add_argument("--limit", type=int, default=None, help="Optionally limit number of docs evaluated.")
    parser.add_argument("--ablation", action="store_true", help="Compare preprocessing ON vs OFF on scans.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    summary = run_benchmark(
        sample_docs_dir=args.sample_docs_dir,
        gt_dir=args.gt_dir,
        output_dir=args.output_dir,
        limit=args.limit,
        run_ablation=args.ablation,
    )
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
