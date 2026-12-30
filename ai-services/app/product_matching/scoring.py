"""Calibrated hybrid scoring & classification for Product Matching."""

from __future__ import annotations

from dataclasses import dataclass

from app.schemas.product_matching import (
    AttributeEvidence,
    AttributeMatchStatus,
    MatchClassification,
)


@dataclass(frozen=True, slots=True)
class ScoringThresholds:
    """Decision thresholds calibrated against held-out matching evaluation splits."""

    high_confidence: float = 0.78
    possible_match: float = 0.52
    uncertain: float = 0.34
    semantic_weight: float = 0.58
    token_weight: float = 0.42
    fallback_token_weight: float = 0.85


DEFAULT_THRESHOLDS = ScoringThresholds()


def compute_composite_score(
    *,
    semantic_similarity: float | None,
    token_similarity: float,
    attribute_score: float,
    attribute_status: AttributeMatchStatus,
    thresholds: ScoringThresholds = DEFAULT_THRESHOLDS,
) -> float:
    """Combine semantic cosine, token similarity, and structured attribute score into `0..1`."""
    if semantic_similarity is not None:
        base = (
            thresholds.semantic_weight * semantic_similarity
            + thresholds.token_weight * token_similarity
        )
    else:
        base = thresholds.fallback_token_weight * token_similarity

    # Hard conflict caps composite score below `possible_match` so reviewers always inspect it
    combined = max(0.0, min(1.0, base + attribute_score))
    if attribute_status == "conflict":
        combined = min(combined, thresholds.possible_match - 0.08)
    return round(combined, 4)


def classify_match(
    *,
    composite_score: float,
    semantic_similarity: float | None,
    attribute_status: AttributeMatchStatus,
    evidence: AttributeEvidence,
    thresholds: ScoringThresholds = DEFAULT_THRESHOLDS,
) -> MatchClassification:
    """Classify candidate match strictly honoring structured conflict vetoes."""
    if attribute_status == "conflict":
        sem = semantic_similarity if semantic_similarity is not None else 0.0
        # Keep high-similarity conflicts surfaced as `uncertain` so humans notice them
        return "uncertain" if (sem >= 0.45 or composite_score >= 0.30) else "no_match"

    if evidence.sku_match and not evidence.unit_conflict and not evidence.numeric_spec_conflicts:
        return "high_confidence"

    if composite_score >= thresholds.high_confidence:
        return "high_confidence"
    if composite_score >= thresholds.possible_match:
        return "possible_match"
    if composite_score >= thresholds.uncertain:
        return "uncertain"
    return "no_match"


def build_match_reasoning(
    *,
    semantic_similarity: float | None,
    token_similarity: float,
    attribute_status: AttributeMatchStatus,
    evidence: AttributeEvidence,
) -> str:
    """Return a concise, human-readable explanation for reviewers."""
    parts: list[str] = []
    if semantic_similarity is not None:
        parts.append(f"Semantic {round(semantic_similarity * 100)}%")
    parts.append(f"Token {round(token_similarity * 100)}%")

    if evidence.sku_match:
        parts.append("exact SKU match")
    if evidence.model_match:
        parts.append("model match")
    if evidence.brand_match:
        parts.append("brand match")
    if evidence.unit_match:
        parts.append("unit match")
    if evidence.spec_matches:
        parts.append(f"specs matched ({', '.join(evidence.spec_matches[:3])})")
    if evidence.pack_quantity_detected:
        qty = int(evidence.pack_quantity_detected) if evidence.pack_quantity_detected.is_integer() else evidence.pack_quantity_detected
        parts.append(f"pack qty {qty} detected")

    if attribute_status == "conflict":
        reasons: list[str] = []
        if evidence.model_conflict:
            reasons.append("model conflict")
        if evidence.unit_conflict:
            reasons.append("unit conflict")
        if evidence.numeric_spec_conflicts:
            reasons.append(f"spec mismatch ({', '.join(evidence.numeric_spec_conflicts[:2])})")
        if reasons:
            parts.append(f"CONFLICT: {', '.join(reasons)}")

    return " · ".join(parts)
