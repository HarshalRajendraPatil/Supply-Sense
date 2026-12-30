"""Canonical text normalization and representation builders for embedding & token matching.

Expands common procurement abbreviations, preserves critical technical units/specs
(`24V`, `1/2"`, `IP68`, `5-Ply`), and extracts pack tags like `[Pk/10]` or `(Box/100)`
so semantic queries stay focused on the underlying physical item.
"""

from __future__ import annotations

import re
from typing import Any

from app.schemas.product_matching import CatalogProductInput, MatchQueryInput

_MULTI_SPACE_RE = re.compile(r"\s+")
_PACK_TAG_RE = re.compile(
    r"[\[(]\s*(?:pk|pack|box|bx|case|cs|bag|set|roll|carton|ctn)\s*(?:/|of|\s)?\s*(\d+(?:\.\d+)?)\s*[\])]",
    re.IGNORECASE,
)
_INLINE_PACK_RE = re.compile(
    r"\b(?:pack|pk|box|carton|case)\s+(?:of\s+)?(\d{1,5})\b",
    re.IGNORECASE,
)
_ABBREV_MAP: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bblk\b", re.IGNORECASE), "black"),
    (re.compile(r"\bss\s*304\b", re.IGNORECASE), "SS304 stainless steel"),
    (re.compile(r"\bss\s*316\b", re.IGNORECASE), "SS316 stainless steel"),
    (re.compile(r"(?<=\d)\s*ch\b|\bch\b", re.IGNORECASE), " channel"),
    (re.compile(r"\bdia\b", re.IGNORECASE), "diameter"),
    (re.compile(r"\bqty\b", re.IGNORECASE), ""),
    (re.compile(r"\bhd\b", re.IGNORECASE), "heavy duty"),
    (re.compile(r"\bmm\b", re.IGNORECASE), "mm"),
    (re.compile(r"\bltr\b|\blitre\b|\bliter\b", re.IGNORECASE), "litre"),
    (re.compile(r"\bpcs\b|\bpc\b|\bpieces?\b|\bnos\b", re.IGNORECASE), "pcs"),
)
_TOKEN_SPLIT_RE = re.compile(r"[^a-z0-9]+")
_NOISE_TOKENS = frozenset({"the", "and", "for", "with", "bulk", "std", "standard", "item", "supply"})


def extract_pack_quantity(text: str) -> float | None:
    """Detect pack multiplier annotations such as ``[Pk/10]``, ``(Box/100)``, or ``pack of 25``."""
    raw = str(text or "")
    for rx in (_PACK_TAG_RE, _INLINE_PACK_RE):
        match = rx.search(raw)
        if match:
            try:
                val = float(match.group(1))
                if val > 0:
                    return val
            except ValueError:
                continue
    return None


def strip_pack_tags(text: str) -> str:
    """Remove bracketed pack tags so `[Pk/10]` does not dilute embedding semantics."""
    return _MULTI_SPACE_RE.sub(" ", _PACK_TAG_RE.sub(" ", str(text or ""))).strip()


def expand_procurement_text(text: str) -> str:
    """Normalize punctuation & expand common B2B procurement shorthand."""
    cleaned = strip_pack_tags(text)
    for rx, replacement in _ABBREV_MAP:
        cleaned = rx.sub(replacement, cleaned)
    return _MULTI_SPACE_RE.sub(" ", cleaned).strip()


def tokenize_semantic(text: str) -> set[str]:
    """Extract normalized alphanumeric tokens (len >= 2) excluding stop/noise words."""
    tokens = _TOKEN_SPLIT_RE.split(expand_procurement_text(text).lower())
    return {t for t in tokens if len(t) >= 2 and t not in _NOISE_TOKENS}


def dice_bigrams(a: str, b: str) -> float:
    """Character bigram Dice similarity (0..1) resilient to OCR typos & hyphens."""
    s1 = _TOKEN_SPLIT_RE.sub("", str(a or "").lower())
    s2 = _TOKEN_SPLIT_RE.sub("", str(b or "").lower())
    if not s1 or not s2:
        return 0.0
    if s1 == s2:
        return 1.0
    if len(s1) < 2 or len(s2) < 2:
        return 0.0
    counts: dict[str, int] = {}
    for i in range(len(s1) - 1):
        bg = s1[i : i + 2]
        counts[bg] = counts.get(bg, 0) + 1
    overlap = 0
    for i in range(len(s2) - 1):
        bg = s2[i : i + 2]
        left = counts.get(bg, 0)
        if left > 0:
            overlap += 1
            counts[bg] = left - 1
    return (2.0 * overlap) / (len(s1) - 1 + len(s2) - 1)


def compute_token_similarity(query_text: str, target_text: str) -> float:
    """Blend token Jaccard, containment, and bigram Dice similarity into a 0..1 score."""
    q_toks = tokenize_semantic(query_text)
    t_toks = tokenize_semantic(target_text)
    if not q_toks or not t_toks:
        return round(dice_bigrams(query_text, target_text), 4)
    intersection = len(q_toks & t_toks)
    union = len(q_toks | t_toks)
    jaccard = intersection / union if union else 0.0
    containment = intersection / min(len(q_toks), len(t_toks))
    dice = dice_bigrams(query_text, target_text)
    return round(min(1.0, max(0.0, 0.45 * jaccard + 0.30 * containment + 0.25 * dice)), 4)


def _format_specs(specs: dict[str, Any]) -> str:
    if not specs:
        return ""
    parts = [f"{k}: {v}" for k, v in sorted(specs.items()) if v not in (None, "")]
    return " ".join(parts[:12])


def build_product_text(product: CatalogProductInput) -> str:
    """Build deterministic canonical text sent to `all-MiniLM-L6-v2` for a catalog SKU."""
    segments = [
        product.canonical_name,
        f"Brand {product.brand}" if product.brand else "",
        f"Model {product.model_number}" if product.model_number else "",
        f"SKU {product.sku}" if product.sku else "",
        product.category,
        product.description,
        _format_specs(product.specifications),
        f"Unit {product.base_unit}" if product.base_unit else "",
    ]
    return expand_procurement_text(" | ".join(s.strip() for s in segments if s and s.strip()))


def build_query_text(query: MatchQueryInput) -> str:
    """Build normalized text sent to `all-MiniLM-L6-v2` for an incoming description."""
    segments = [
        query.description,
        f"Brand {query.brand}" if query.brand else "",
        f"Model {query.model_number}" if query.model_number else "",
        f"SKU {query.sku}" if query.sku else "",
        f"Unit {query.base_unit}" if query.base_unit else "",
    ]
    return expand_procurement_text(" | ".join(s.strip() for s in segments if s and s.strip()))
