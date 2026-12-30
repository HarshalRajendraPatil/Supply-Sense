"""Stateless supervised reranker trainer for Product Matching active learning.

Combines optional baseline synthetic pair features (cached in memory after first
build for sub-20ms retrains) with real human-reviewed feedback samples passed from
MongoDB (`sample_weight=4.0` for Confirm/Correct/Reject, `2.5` for document approvals).

Returns tiny JSON weights (`StandardScaler` + `LogisticRegression`, ~31 floats) so
Python stays strictly stateless and tenant-isolated — Node persists weights per org
inside MongoDB `ProductMatchModelState`.
"""

from __future__ import annotations

import threading
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler

from app.product_matching.attributes import evaluate_attributes
from app.product_matching.embedder import SentenceTransformerEmbedder
from app.product_matching.text_builder import (
    build_product_text,
    build_query_text,
    compute_token_similarity,
)
from app.schemas.product_matching import (
    AttributeEvidence,
    CatalogProductInput,
    FeedbackTrainingSample,
    MatchQueryInput,
    RerankerWeightsPayload,
    TrainRerankerResponse,
)

FEATURE_NAMES: tuple[str, ...] = (
    "semantic_similarity",
    "token_similarity",
    "attribute_score",
    "sku_match",
    "model_match",
    "model_conflict",
    "brand_match",
    "unit_match",
    "unit_conflict",
    "numeric_spec_conflict_count",
)

_PRIOR_LOCK = threading.Lock()
_CACHED_PRIOR: tuple[Path, np.ndarray, np.ndarray] | None = None


def build_feature_vector(
    *,
    semantic_similarity: float | None,
    token_similarity: float,
    attribute_score: float,
    evidence: AttributeEvidence,
) -> np.ndarray:
    """Build the ordered 10-element feature vector for inference or training."""
    return np.array(
        [
            float(semantic_similarity if semantic_similarity is not None else token_similarity),
            float(token_similarity),
            float(attribute_score),
            1.0 if evidence.sku_match else 0.0,
            1.0 if evidence.model_match else 0.0,
            1.0 if evidence.model_conflict else 0.0,
            1.0 if evidence.brand_match else 0.0,
            1.0 if evidence.unit_match else 0.0,
            1.0 if evidence.unit_conflict else 0.0,
            float(len(evidence.numeric_spec_conflicts)),
        ],
        dtype=np.float32,
    )


def _sample_to_vector(sample: FeedbackTrainingSample) -> np.ndarray:
    return np.array(
        [
            sample.semantic_similarity,
            sample.token_similarity,
            sample.attribute_score,
            sample.sku_match,
            sample.model_match,
            sample.model_conflict,
            sample.brand_match,
            sample.unit_match,
            sample.unit_conflict,
            sample.numeric_spec_conflict_count,
        ],
        dtype=np.float32,
    )


def predict_reranker_probability(
    vec: np.ndarray,
    reranker: RerankerWeightsPayload | None,
) -> float | None:
    """Evaluate sigmoid(z · coef + intercept) safely using stateless JSON weights."""
    if reranker is None or len(reranker.coef) != len(FEATURE_NAMES):
        return None
    if list(reranker.feature_names) != list(FEATURE_NAMES):
        return None
    x = vec.astype(np.float64)
    if len(reranker.scaler_mean) == len(FEATURE_NAMES) and len(reranker.scaler_scale) == len(FEATURE_NAMES):
        mean = np.asarray(reranker.scaler_mean, dtype=np.float64)
        scale = np.maximum(np.asarray(reranker.scaler_scale, dtype=np.float64), 1e-6)
        x = (x - mean) / scale
    coef = np.asarray(reranker.coef, dtype=np.float64)
    logit = float(np.clip(np.dot(x, coef) + float(reranker.intercept), -20.0, 20.0))
    return round(1.0 / (1.0 + float(np.exp(-logit))), 4)


def _load_or_build_prior(
    pairs_csv: Path,
    embedder: SentenceTransformerEmbedder,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute and cache feature matrix from the baseline 1,000-pair dataset."""
    global _CACHED_PRIOR
    resolved = pairs_csv.resolve()
    with _PRIOR_LOCK:
        if _CACHED_PRIOR is not None and _CACHED_PRIOR[0] == resolved:
            return _CACHED_PRIOR[1], _CACHED_PRIOR[2]

    df = pd.read_csv(resolved).fillna("")
    queries = [
        MatchQueryInput(
            query_id=str(row.pair_id),
            description=str(row.source_description),
            brand=str(row.source_brand),
            model_number=str(row.source_model_number),
            base_unit=str(row.source_unit),
        )
        for row in df.itertuples(index=False)
    ]
    targets = [
        CatalogProductInput(
            id=str(row.candidate_sku),
            sku=str(row.candidate_sku),
            canonical_name=str(row.candidate_canonical_name),
            brand=str(row.candidate_brand),
            model_number=str(row.candidate_model_number),
            base_unit=str(row.candidate_unit),
        )
        for row in df.itertuples(index=False)
    ]

    q_texts = [build_query_text(q) for q in queries]
    c_texts = [build_product_text(c) for c in targets]
    q_vecs = embedder.encode(q_texts)
    c_vecs = embedder.encode(c_texts)
    sem_scores = np.clip(np.sum(q_vecs * c_vecs, axis=1), 0.0, 1.0)

    rows: list[np.ndarray] = []
    for i, (q, c) in enumerate(zip(queries, targets, strict=True)):
        tok = compute_token_similarity(q_texts[i], c_texts[i])
        _status, attr_score, ev = evaluate_attributes(q, c)
        rows.append(
            build_feature_vector(
                semantic_similarity=float(sem_scores[i]),
                token_similarity=tok,
                attribute_score=attr_score,
                evidence=ev,
            )
        )
    X_prior = np.vstack(rows).astype(np.float32)
    y_prior = df["is_match"].astype(int).to_numpy()

    with _PRIOR_LOCK:
        _CACHED_PRIOR = (resolved, X_prior, y_prior)
    return X_prior, y_prior


def train_logistic_reranker(
    *,
    feedback_samples: list[FeedbackTrainingSample],
    embedder: SentenceTransformerEmbedder,
    pairs_csv: Path | None = None,
    include_synthetic_prior: bool = True,
) -> TrainRerankerResponse:
    """Fit a regularized LogisticRegression reranker and report CV + train metrics."""
    t0 = time.perf_counter()

    X_fb = np.vstack([_sample_to_vector(s) for s in feedback_samples]).astype(np.float32)
    y_fb = np.array([int(s.label) for s in feedback_samples], dtype=int)
    w_fb = np.array([float(s.weight) for s in feedback_samples], dtype=np.float32)

    pos_count = int(np.sum(y_fb == 1))
    neg_count = int(np.sum(y_fb == 0))
    baseline_rows_used = 0

    use_prior = bool(include_synthetic_prior and pairs_csv is not None and pairs_csv.exists())
    if use_prior and pairs_csv is not None:
        X_prior, y_prior = _load_or_build_prior(pairs_csv, embedder)
        w_prior = np.ones(len(y_prior), dtype=np.float32)
        X_all = np.vstack([X_prior, X_fb])
        y_all = np.concatenate([y_prior, y_fb])
        w_all = np.concatenate([w_prior, w_fb])
        baseline_rows_used = len(y_prior)
    else:
        X_all = X_fb
        y_all = y_fb
        w_all = w_fb

    if len(np.unique(y_all)) < 2:
        raise ValueError("Training requires at least one positive and one negative example (or synthetic prior).")

    # Fit final scaler + classifier
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X_all)
    clf = LogisticRegression(C=1.5, max_iter=500, random_state=42)
    clf.fit(X_scaled, y_all, sample_weight=w_all)

    train_preds = clf.predict(X_scaled)
    train_acc = round(float(accuracy_score(y_all, train_preds)), 4)
    train_f1 = round(float(f1_score(y_all, train_preds, zero_division=0)), 4)

    # Stratified 3-fold CV when both classes have >= 3 rows
    cv_acc: float | None = None
    cv_f1: float | None = None
    min_class = int(min(np.sum(y_all == 0), np.sum(y_all == 1)))
    if min_class >= 3:
        skf = StratifiedKFold(n_splits=3, shuffle=True, random_state=42)
        oof_preds = np.zeros_like(y_all)
        for tr_idx, va_idx in skf.split(X_all, y_all):
            s_fold = StandardScaler()
            X_tr = s_fold.fit_transform(X_all[tr_idx])
            X_va = s_fold.transform(X_all[va_idx])
            m_fold = LogisticRegression(C=1.5, max_iter=500, random_state=42)
            m_fold.fit(X_tr, y_all[tr_idx], sample_weight=w_all[tr_idx])
            oof_preds[va_idx] = m_fold.predict(X_va)
        cv_acc = round(float(accuracy_score(y_all, oof_preds)), 4)
        cv_f1 = round(float(f1_score(y_all, oof_preds, zero_division=0)), 4)

    # Feedback fit check (how well calibrated model aligns with human decisions)
    fb_scaled = scaler.transform(X_fb)
    fb_preds = clf.predict(fb_scaled)
    fb_acc = round(float(accuracy_score(y_fb, fb_preds)), 4)

    weights = RerankerWeightsPayload(
        feature_names=list(FEATURE_NAMES),
        coef=[round(float(c), 6) for c in clf.coef_[0].tolist()],
        intercept=round(float(clf.intercept_[0]), 6),
        scaler_mean=[round(float(m), 6) for m in scaler.mean_.tolist()],
        scaler_scale=[round(float(s), 6) for s in scaler.scale_.tolist()],
        version=1,
        feedback_count=len(feedback_samples),
    )

    metrics: dict[str, float | int | str] = {
        "train_accuracy": train_acc,
        "train_f1": train_f1,
        "feedback_fit_accuracy": fb_acc,
        "training_mode": "feedback_plus_prior" if baseline_rows_used > 0 else "feedback_only",
    }
    if cv_acc is not None and cv_f1 is not None:
        metrics["cv_accuracy"] = cv_acc
        metrics["cv_f1"] = cv_f1

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return TrainRerankerResponse(
        model_type="logistic_reranker_v1",
        reranker_weights=weights,
        feedback_count=len(feedback_samples),
        positive_count=pos_count,
        negative_count=neg_count,
        baseline_rows_used=baseline_rows_used,
        metrics=metrics,
        processing_ms=elapsed_ms,
    )
