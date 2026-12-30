"""Structured attribute extraction and hard-conflict veto logic.

Pure cosine similarity on `all-MiniLM-L6-v2` embeddings excels at paraphrases and
synonyms, but struggles on industrial hard negatives such as:
- Same product family, **different model number** (`VO-ELC500STD` vs `PO-ELC737A`)
- Identical description, **different unit** (`pcs` vs `roll`)
- Nearly identical text, **different voltage / size / IP rating** (`12V` vs `24V`, `1/2"` vs `3/4"`)

This module extracts structured attributes both from explicit fields AND embedded
text tokens so hard conflicts are caught reliably even on raw invoice strings.
"""

from __future__ import annotations

import re

from app.product_matching.text_builder import extract_pack_quantity
from app.schemas.product_matching import (
    AttributeEvidence,
    AttributeMatchStatus,
    CatalogProductInput,
    MatchQueryInput,
)

# Matches industrial model codes like VO-SEN688X, PO-ELC737A, 6205-2RS, LO-PLC802HD, PT100
_EMBEDDED_MODEL_RE = re.compile(
    r"\b([A-Z]{2,4}-[A-Z]{2,4}\d{2,5}[A-Z0-9]*|\d{4}-[A-Z0-9]{2,4}|[A-Z]{2,4}-\d{3,4}-[A-Z0-9]{2,4})\b"
)

_UNIT_ALIAS_MAP: dict[str, str] = {
    "u": "unit",
    "unit": "unit",
    "units": "unit",
    "ea": "unit",
    "each": "unit",
    "pc": "pcs",
    "pcs": "pcs",
    "piece": "pcs",
    "pieces": "pcs",
    "nos": "pcs",
    "no": "pcs",
    "box": "box",
    "boxes": "box",
    "bx": "box",
    "pack": "pack",
    "packs": "pack",
    "pkt": "pack",
    "pk": "pack",
    "kg": "kg",
    "kgs": "kg",
    "g": "g",
    "gm": "g",
    "gms": "g",
    "l": "litre",
    "ltr": "litre",
    "liter": "litre",
    "litre": "litre",
    "liters": "litre",
    "litres": "litre",
    "ml": "ml",
    "m": "meter",
    "mtr": "meter",
    "meter": "meter",
    "metre": "meter",
    "roll": "roll",
    "rolls": "roll",
    "pallet": "pallet",
    "pallets": "pallet",
    "set": "set",
    "sets": "set",
}

_NUMERIC_SPEC_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("voltage", re.compile(r"\b(\d+(?:\.\d+)?)\s*v(?:\s*dc|\s*ac)?\b", re.IGNORECASE)),
    ("current", re.compile(r"\b(\d+(?:\.\d+)?)\s*a\b", re.IGNORECASE)),
    ("ip_rating", re.compile(r"\b(ip\d{2})\b", re.IGNORECASE)),
    ("pipe_size", re.compile(r"\b(\d+/\d+)\s*(?:\"|in|inch)?\b", re.IGNORECASE)),
    ("ply", re.compile(r"\b(\d+)\s*-?\s*ply\b", re.IGNORECASE)),
    ("channels", re.compile(r"\b(\d+)\s*-?\s*(?:ch|channel)\b", re.IGNORECASE)),
    ("thread_m", re.compile(r"\b(m\d{1,2})\b", re.IGNORECASE)),
    ("dimension_mm", re.compile(r"\b(\d+(?:\.\d+)?)\s*mm\b", re.IGNORECASE)),
)


def _norm_code(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def _norm_unit(value: str) -> str:
    cleaned = re.sub(r"[^a-z]", "", str(value or "").strip().lower())
    return _UNIT_ALIAS_MAP.get(cleaned, cleaned)


def _norm_brand(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").strip().lower())


def extract_model_codes(text: str, explicit_model: str = "") -> list[str]:
    """Extract normalized candidate model codes from explicit input + description text."""
    found: list[str] = []
    seen: set[str] = set()
    if explicit_model and _norm_code(explicit_model):
        key = _norm_code(explicit_model)
        seen.add(key)
        found.append(explicit_model.strip().upper())
    for match in _EMBEDDED_MODEL_RE.finditer(str(text or "").upper()):
        code = match.group(1).upper()
        key = _norm_code(code)
        if key and key not in seen:
            seen.add(key)
            found.append(code)
    return found


def extract_numeric_specs(text: str) -> dict[str, set[str]]:
    """Extract critical numeric ratings (voltage, current, IP rating, pipe size, ply, etc.)."""
    specs: dict[str, set[str]] = {}
    for name, rx in _NUMERIC_SPEC_PATTERNS:
        vals = {m.group(1).lower() for m in rx.finditer(str(text or ""))}
        if vals:
            specs[name] = vals
    return specs


def evaluate_attributes(
    query: MatchQueryInput,
    product: CatalogProductInput,
) -> tuple[AttributeMatchStatus, float, AttributeEvidence]:
    """Evaluate structured matches and hard conflicts between query and catalog product.

    Returns ``(status, attribute_score_delta, evidence)``.
    """
    q_sku = _norm_code(query.sku)
    p_sku = _norm_code(product.sku)
    sku_match = bool(q_sku and p_sku and q_sku == p_sku)
    sku_conflict = False  # Different vendor SKU does NOT imply a conflict (vendor aliases differ!)

    q_explicit_model = _norm_code(query.model_number)
    p_explicit_model = _norm_code(product.model_number)
    q_models = extract_model_codes(query.description, query.model_number)
    p_models = extract_model_codes(
        f"{product.canonical_name} {product.model_number} {product.sku}",
        product.model_number,
    )
    q_model_norms = {_norm_code(m) for m in q_models}
    p_model_norms = {_norm_code(m) for m in p_models}

    # Model match/conflict logic:
    # 1. Explicit model vs explicit model (strongest signal)
    # 2. Embedded full model code vs target explicit model (catches PO-ELC737A vs VO-ELC500STD!)
    model_match = False
    model_conflict = False
    if q_explicit_model and p_explicit_model:
        if q_explicit_model == p_explicit_model:
            model_match = True
        else:
            model_conflict = True
    elif q_explicit_model and p_model_norms:
        # Compare ignoring SKU itself if SKU matches
        if q_explicit_model in p_model_norms or sku_match:
            model_match = True
        else:
            model_conflict = True
    elif q_model_norms and p_explicit_model:
        non_sku_q = {m for m in q_model_norms if m != p_sku}
        if p_explicit_model in q_model_norms:
            model_match = True
        elif non_sku_q:
            # Query contains explicit model code(s) that disagree with catalog model number
            model_conflict = True

    q_brand = _norm_brand(query.brand)
    p_brand = _norm_brand(product.brand)
    brand_match = bool(q_brand and p_brand and q_brand == p_brand)
    # Brand conflict when explicit query brand disagrees with product brand AND neither model matches
    brand_conflict = bool(q_brand and p_brand and q_brand != p_brand and not model_match)

    q_unit = _norm_unit(query.base_unit)
    p_unit = _norm_unit(product.base_unit)
    unit_match = bool(q_unit and p_unit and q_unit == p_unit)
    unit_conflict = bool(q_unit and p_unit and q_unit != p_unit)

    # Critical numeric specs (voltage, current, IP rating, pipe size, ply, channels, M-thread, mm)
    # Include structured `product.specifications` entries so specs like {"voltage": "24V"} participate in conflict vetoes.
    p_spec_map_text = " ".join(
        f"{k} {v}" for k, v in sorted((product.specifications or {}).items()) if v not in (None, "")
    )
    q_specs = extract_numeric_specs(f"{query.description} {query.model_number}")
    p_specs = extract_numeric_specs(
        f"{product.canonical_name} {product.description} {product.model_number} {p_spec_map_text}"
    )
    spec_matches: list[str] = []
    spec_conflicts: list[str] = []
    numeric_spec_conflicts: list[str] = []
    for spec_name, q_vals in q_specs.items():
        p_vals = p_specs.get(spec_name)
        if not p_vals:
            continue
        if q_vals & p_vals:
            shared = sorted(q_vals & p_vals)[0]
            spec_matches.append(f"{spec_name}:{shared}")
        else:
            qv = sorted(q_vals)[0]
            pv = sorted(p_vals)[0]
            label = f"{spec_name}:{qv}≠{pv}"
            spec_conflicts.append(label)
            numeric_spec_conflicts.append(label)

    # Pack quantity hint (informational; e.g. `[Pk/10]` still matches canonical product!)
    pack_qty = query.pack_quantity or extract_pack_quantity(query.description)

    has_hard_conflict = bool(model_conflict or unit_conflict or numeric_spec_conflicts)

    if has_hard_conflict:
        status: AttributeMatchStatus = "conflict"
    elif sku_match or (model_match and (brand_match or unit_match or not q_brand)):
        status = "matched"
    elif brand_match or unit_match or spec_matches:
        status = "partial"
    else:
        status = "unknown"

    # Attribute score delta fed into hybrid composite scoring
    score = 0.0
    if sku_match:
        score += 0.35
    if model_match:
        score += 0.28
    if brand_match:
        score += 0.08
    if unit_match:
        score += 0.06
    if spec_matches:
        score += min(0.10, 0.04 * len(spec_matches))

    if model_conflict:
        score -= 0.45
    if unit_conflict:
        score -= 0.40
    if numeric_spec_conflicts:
        score -= min(0.35, 0.20 * len(numeric_spec_conflicts))
    if brand_conflict:
        score -= 0.12

    score = round(max(-1.0, min(1.0, score)), 4)

    evidence = AttributeEvidence(
        sku_match=sku_match,
        sku_conflict=sku_conflict,
        model_match=model_match,
        model_conflict=model_conflict,
        brand_match=brand_match,
        brand_conflict=brand_conflict,
        unit_match=unit_match,
        unit_conflict=unit_conflict,
        spec_matches=spec_matches,
        spec_conflicts=spec_conflicts,
        numeric_spec_conflicts=numeric_spec_conflicts,
        extracted_models=q_models[:5],
        pack_quantity_detected=pack_qty,
    )
    return status, score, evidence
