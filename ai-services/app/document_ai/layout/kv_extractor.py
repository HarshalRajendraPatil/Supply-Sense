"""Raw layout-level key-value pair extraction (pre-NLP entity normalization)."""

from __future__ import annotations

import re

from app.schemas.document_ocr import KeyValuePair, OcrLine

# Matches explicit "Label: Value" pairs while avoiding URLs ("http://") or bare clock times ("12:30").
_KV_PAIR_RE = re.compile(
    r"([A-Za-z][A-Za-z0-9 &/()#-]{1,34}?)\s*:\s*([^:\n]{1,80}?)(?=(?:\s{2,}|\s+[A-Za-z][A-Za-z0-9 &/()-]{1,28}\s*:|$))"
)

_IGNORED_KEYS = frozenset({"http", "https", "note", "notes", "notes & terms"})
_PAYMENT_TERMS_VAL_RE = re.compile(
    r"^(?:net\s*-?\s*\d+|due\s+on|cod\b|prepaid\b|advance\b|\d+\s*days?\b)",
    re.IGNORECASE,
)


def extract_key_value_pairs(lines: list[OcrLine], *, page: int) -> list[KeyValuePair]:
    """Extract raw ``Key: Value`` pairs from header/parties/metadata/totals regions."""
    pairs: list[KeyValuePair] = []
    seen: set[tuple[str, str]] = set()

    for line in lines:
        if line.region_type == "table":
            continue
        if ":" not in line.text:
            continue

        for match in _KV_PAIR_RE.finditer(line.text):
            raw_key = match.group(1).strip(" |-")
            raw_val = match.group(2).strip(" |-")
            if not raw_key or not raw_val:
                continue
            low_key = raw_key.lower()
            if low_key in _IGNORED_KEYS:
                continue
            if low_key == "terms" and not _PAYMENT_TERMS_VAL_RE.match(raw_val):
                continue
            # Ignore clock times like "10:30" or bare numeric keys.
            if raw_key.isdigit():
                continue
            if len(raw_key) > 35:
                continue
            dedupe_key = (raw_key.lower(), raw_val)
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)
            pairs.append(
                KeyValuePair(
                    key=raw_key,
                    value=raw_val,
                    page=page,
                    region_type=line.region_type,
                    bbox=line.bbox,
                    confidence=line.confidence,
                )
            )
    return pairs
