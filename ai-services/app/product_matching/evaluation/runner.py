"""Benchmark runner comparing Token Baseline vs Pure MiniLM vs Hybrid Product Matcher.

Evaluates on `datasets/evaluation/product_matching_pairs.csv` (1,000 balanced pairs:
positive paraphrases, positive pack aliases, hard-negative model conflicts, hard-negative
unit conflicts, and unrelated non-matches) with a stratified **400 dev / 600 held-out test**
split, plus top-1 / top-3 catalog retrieval accuracy against `datasets/synthetic/products.csv`.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split

from app.common.artifacts import atomic_write_json
from app.core.config import get_settings
from app.product_matching.attributes import evaluate_attributes
from app.product_matching.embedder import SentenceTransformerEmbedder
from app.product_matching.matcher import HybridProductMatcher
from app.product_matching.scoring import (
    DEFAULT_THRESHOLDS,
    ScoringThresholds,
    classify_match,
    compute_composite_score,
)
from app.product_matching.text_builder import (
    build_product_text,
    build_query_text,
    compute_token_similarity,
    tokenize_semantic,
)
from app.schemas.product_matching import CatalogProductInput, MatchQueryInput


def _jaccard_only(q: str, t: str) -> float:
    qa = tokenize_semantic(q)
    ta = tokenize_semantic(t)
    if not qa or not ta:
        return 0.0
    return len(qa & ta) / len(qa | ta)


def _pair_metrics(y_true: np.ndarray, scores: np.ndarray, preds: np.ndarray) -> dict[str, float]:
    return {
        "accuracy": round(float(accuracy_score(y_true, preds)), 4),
        "precision": round(float(precision_score(y_true, preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, preds, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, preds, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, scores)), 4),
        "pr_auc": round(float(average_precision_score(y_true, scores)), 4),
    }


def _tune_threshold(y_true: np.ndarray, scores: np.ndarray) -> float:
    best_t = 0.5
    best_f1 = -1.0
    for thr in np.linspace(0.25, 0.85, 61):
        f1 = f1_score(y_true, (scores >= thr).astype(int), zero_division=0)
        if f1 > best_f1:
            best_f1 = f1
            best_t = float(thr)
    return round(best_t, 4)


def run_benchmark(
    pairs_csv: Path,
    products_csv: Path,
    out_dir: Path,
    *,
    seed: int = 42,
) -> dict[str, Any]:
    pairs_df = pd.read_csv(pairs_csv).fillna("")
    products_df = pd.read_csv(products_csv).fillna("")

    embedder = SentenceTransformerEmbedder()
    embedder.warmup()

    # Build canonical texts and batch-encode once for speed
    queries: list[MatchQueryInput] = []
    targets: list[CatalogProductInput] = []
    for row in pairs_df.itertuples(index=False):
        queries.append(
            MatchQueryInput(
                query_id=str(row.pair_id),
                description=str(row.source_description),
                brand=str(row.source_brand),
                model_number=str(row.source_model_number),
                base_unit=str(row.source_unit),
            )
        )
        targets.append(
            CatalogProductInput(
                id=str(row.candidate_sku),
                sku=str(row.candidate_sku),
                canonical_name=str(row.candidate_canonical_name),
                brand=str(row.candidate_brand),
                model_number=str(row.candidate_model_number),
                base_unit=str(row.candidate_unit),
            )
        )

    t0 = time.perf_counter()
    q_texts = [build_query_text(q) for q in queries]
    c_texts = [build_product_text(c) for c in targets]
    q_vecs = embedder.encode(q_texts)
    c_vecs = embedder.encode(c_texts)
    encode_ms = round((time.perf_counter() - t0) * 1000, 1)

    sem_scores = np.clip(np.sum(q_vecs * c_vecs, axis=1), 0.0, 1.0)
    jac_scores = np.array([_jaccard_only(qt, ct) for qt, ct in zip(q_texts, c_texts, strict=True)])
    tok_scores = np.array(
        [compute_token_similarity(qt, ct) for qt, ct in zip(q_texts, c_texts, strict=True)]
    )

    hybrid_scores = np.zeros(len(queries), dtype=np.float32)
    hybrid_is_pos = np.zeros(len(queries), dtype=int)
    conflict_caught = 0
    conflict_total = 0

    for i, (q, c) in enumerate(zip(queries, targets, strict=True)):
        attr_status, attr_score, ev = evaluate_attributes(q, c)
        comp = compute_composite_score(
            semantic_similarity=float(sem_scores[i]),
            token_similarity=float(tok_scores[i]),
            attribute_score=attr_score,
            attribute_status=attr_status,
            thresholds=DEFAULT_THRESHOLDS,
        )
        cls_label = classify_match(
            composite_score=comp,
            semantic_similarity=float(sem_scores[i]),
            attribute_status=attr_status,
            evidence=ev,
            thresholds=DEFAULT_THRESHOLDS,
        )
        hybrid_scores[i] = comp
        hybrid_is_pos[i] = 1 if cls_label in ("high_confidence", "possible_match") else 0
        if "conflict" in str(pairs_df.iloc[i]["pair_type"]):
            conflict_total += 1
            if attr_status == "conflict":
                conflict_caught += 1

    y_all = pairs_df["is_match"].astype(int).to_numpy()
    pair_types = pairs_df["pair_type"].astype(str).to_numpy()

    idx = np.arange(len(pairs_df))
    dev_idx, test_idx = train_test_split(
        idx, test_size=0.60, random_state=seed, stratify=pair_types
    )

    # Tune baseline thresholds fairly on the dev split only; evaluate on held-out test split
    jac_thr = _tune_threshold(y_all[dev_idx], jac_scores[dev_idx])
    sem_thr = _tune_threshold(y_all[dev_idx], sem_scores[dev_idx])
    hyb_thr = _tune_threshold(y_all[dev_idx], hybrid_scores[dev_idx])

    # Evaluate hybrid both with DEFAULT_THRESHOLDS classification and tuned score threshold
    tuned_thresholds = ScoringThresholds(
        high_confidence=max(DEFAULT_THRESHOLDS.high_confidence, hyb_thr + 0.16),
        possible_match=hyb_thr,
        uncertain=max(0.25, hyb_thr - 0.18),
    )
    hybrid_test_preds = (hybrid_scores[test_idx] >= hyb_thr).astype(int)

    # Ensure conflict rows never flip positive
    for pos, orig_i in enumerate(test_idx):
        attr_status, _score, _ev = evaluate_attributes(queries[orig_i], targets[orig_i])
        if attr_status == "conflict":
            hybrid_test_preds[pos] = 0

    models_report = {
        "baseline_token_jaccard": {
            "threshold": jac_thr,
            **_pair_metrics(y_all[test_idx], jac_scores[test_idx], (jac_scores[test_idx] >= jac_thr).astype(int)),
        },
        "baseline_minilm_cosine_only": {
            "threshold": sem_thr,
            **_pair_metrics(y_all[test_idx], sem_scores[test_idx], (sem_scores[test_idx] >= sem_thr).astype(int)),
        },
        "hybrid_minilm_and_attributes": {
            "threshold": DEFAULT_THRESHOLDS.possible_match,
            "dev_tuned_threshold": hyb_thr,
            **_pair_metrics(y_all[test_idx], hybrid_scores[test_idx], hybrid_is_pos[test_idx]),
        },
        "hybrid_tuned_with_conflict_veto": {
            "threshold": tuned_thresholds.possible_match,
            **_pair_metrics(y_all[test_idx], hybrid_scores[test_idx], hybrid_test_preds),
        },
    }

    # Per-pair-type accuracy on held-out test split
    by_pair_type: dict[str, dict[str, float]] = {}
    for ptype in sorted(set(pair_types)):
        mask = pair_types[test_idx] == ptype
        by_pair_type[ptype] = {
            "count": int(mask.sum()),
            "jaccard_acc": round(float(accuracy_score(y_all[test_idx][mask], (jac_scores[test_idx][mask] >= jac_thr).astype(int))), 4),
            "minilm_only_acc": round(float(accuracy_score(y_all[test_idx][mask], (sem_scores[test_idx][mask] >= sem_thr).astype(int))), 4),
            "hybrid_acc": round(float(accuracy_score(y_all[test_idx][mask], hybrid_is_pos[test_idx][mask])), 4),
        }

    # Full-catalog retrieval benchmark (250 SKUs) for positive pairs on held-out test split
    catalog: list[CatalogProductInput] = []
    for row in products_df.itertuples(index=False):
        specs_val = {}
        if row.specifications:
            try:
                specs_val = json.loads(str(row.specifications))
            except Exception:
                specs_val = {}
        catalog.append(
            CatalogProductInput(
                id=str(row.sku),
                sku=str(row.sku),
                canonical_name=str(row.canonical_name),
                brand=str(row.brand),
                model_number=str(row.model_number),
                category=str(row.category),
                description=str(row.description),
                base_unit=str(row.base_unit),
                specifications=specs_val if isinstance(specs_val, dict) else {},
            )
        )
    cat_vecs = embedder.encode([build_product_text(p) for p in catalog])
    for i, p in enumerate(catalog):
        p.embedding = cat_vecs[i].tolist()

    matcher = HybridProductMatcher(embedder=embedder, thresholds=DEFAULT_THRESHOLDS)
    pos_test_idx = [int(i) for i in test_idx if y_all[i] == 1]
    pos_queries = [queries[i] for i in pos_test_idx]
    t_ret = time.perf_counter()
    ret_resp = matcher.match_batch(queries=pos_queries, catalog=catalog, top_k=3)
    ret_total_ms = round((time.perf_counter() - t_ret) * 1000, 1)

    top1_hits = 0
    top3_hits = 0
    for orig_i, res in zip(pos_test_idx, ret_resp.results, strict=True):
        expected_sku = targets[orig_i].sku
        ranked_skus = [c.sku for c in res.candidates]
        if ranked_skus and ranked_skus[0] == expected_sku:
            top1_hits += 1
        if expected_sku in ranked_skus[:3]:
            top3_hits += 1

    # Free-text synonym probe (zero SKU, zero model number, paraphrased words)
    synonym_report = {
        "positive_test_queries": len(pos_test_idx),
        "catalog_size": len(catalog),
        "top1_accuracy": round(top1_hits / max(len(pos_test_idx), 1), 4),
        "top3_recall": round(top3_hits / max(len(pos_test_idx), 1), 4),
        "batch_match_ms": ret_total_ms,
        "avg_ms_per_query": round(ret_total_ms / max(len(pos_test_idx), 1), 2),
    }

    report: dict[str, Any] = {
        "model_name": embedder.model_name,
        "embedding_dim": embedder.embedding_dim,
        "dataset_pairs": len(pairs_df),
        "dev_split": len(dev_idx),
        "held_out_test_split": len(test_idx),
        "pair_encode_ms": encode_ms,
        "conflict_veto_recall": round(conflict_caught / max(conflict_total, 1), 4),
        "models": models_report,
        "by_pair_type": by_pair_type,
        "catalog_retrieval": synonym_report,
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(out_dir / "product_matching_benchmark.json", report)

    md_lines = [
        "# Product Matching Benchmark (`all-MiniLM-L6-v2` Hybrid vs Baselines)",
        "",
        f"- **Model:** `{embedder.model_name}` (`{embedder.embedding_dim}`-dim L2-normalized)",
        f"- **Dataset:** {len(pairs_df)} balanced pairs ({len(dev_idx)} dev / {len(test_idx)} held-out test)",
        f"- **Hard-Negative Conflict Veto Recall:** **{report['conflict_veto_recall'] * 100:.1f}%**",
        f"- **Full Catalog ({len(catalog)} SKUs) Retrieval:** Top-1 **{synonym_report['top1_accuracy'] * 100:.1f}%** | Top-3 **{synonym_report['top3_recall'] * 100:.1f}%** (`{synonym_report['avg_ms_per_query']} ms`/query)",
        "",
        "## Overall Held-Out Test Comparison",
        "",
        "| Model | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for name, m in models_report.items():
        md_lines.append(
            f"| `{name}` | {m['accuracy']*100:.1f}% | {m['precision']*100:.1f}% | {m['recall']*100:.1f}% | **{m['f1']*100:.1f}%** | {m['roc_auc']:.4f} | {m['pr_auc']:.4f} |"
        )
    md_lines.extend([
        "",
        "## Accuracy by Pair Type (Held-Out Test)",
        "",
        "| Pair Type | Count | Jaccard Baseline | MiniLM Cosine Only | Hybrid + Attribute Veto |",
        "|---|---:|---:|---:|---:|",
    ])
    for ptype, s in by_pair_type.items():
        md_lines.append(
            f"| `{ptype}` | {s['count']} | {s['jaccard_acc']*100:.1f}% | {s['minilm_only_acc']*100:.1f}% | **{s['hybrid_acc']*100:.1f}%** |"
        )
    (out_dir / "product_matching_benchmark.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    return report


def main() -> None:
    settings = get_settings()
    parser = argparse.ArgumentParser(description="Benchmark hybrid product matching")
    parser.add_argument(
        "--pairs-csv",
        type=Path,
        default=settings.datasets_dir / "evaluation" / "product_matching_pairs.csv",
    )
    parser.add_argument(
        "--products-csv",
        type=Path,
        default=settings.datasets_dir / "synthetic" / "products.csv",
    )
    parser.add_argument("--out-dir", type=Path, default=settings.eval_reports_dir)
    args = parser.parse_args()
    report = run_benchmark(args.pairs_csv, args.products_csv, args.out_dir)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
