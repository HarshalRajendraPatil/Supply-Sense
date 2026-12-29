"""Labeled product-matching pair generator (positives, hard negatives, no-match)."""

from __future__ import annotations

from typing import Any

import numpy as np

_SYNONYMS = {
    "Industrial": ["Ind.", "Heavy-Duty", "Commercial", "Factory"],
    "Proximity Sensor": ["Prox Sensor", "Inductive Sensor", "Proximity Switch"],
    "Temperature Probe": ["Temp Sensor", "Thermal Probe", "RTD Probe"],
    "Power Supply": ["PSU", "Power Unit", "SMPS"],
    "Ball Bearing": ["Deep-Groove Bearing", "Radial Bearing"],
    "Corrugated Export Carton": ["5-Ply Shipping Box", "Export Corrugated Box"],
    "Safety Gloves": ["Protective Gloves", "Work Gloves"],
    "Solenoid Valve": ["Electric Solenoid Valve", "Actuated Valve"],
}


def _paraphrase(name: str, rng: np.random.Generator) -> str:
    text = name
    for src, alts in _SYNONYMS.items():
        if src in text and float(rng.random()) < 0.7:
            text = text.replace(src, str(rng.choice(alts)))
    words = text.replace("(", "").replace(")", "").split()
    if len(words) > 4 and float(rng.random()) < 0.45:
        cut = int(rng.integers(1, min(3, len(words) - 2)))
        words = words[cut:] + words[:cut]
    return " ".join(words)


def generate_matching_pairs(
    products: list[dict[str, Any]],
    num_pairs: int,
    rng: np.random.Generator,
) -> list[dict[str, Any]]:
    """Build balanced evaluation pairs including hard attribute-conflict negatives."""
    pairs: list[dict[str, Any]] = []
    by_category: dict[str, list[dict[str, Any]]] = {}
    for p in products:
        by_category.setdefault(p["category"], []).append(p)

    units = ["unit", "pcs", "box", "pack", "roll", "kg", "litre"]

    for idx in range(num_pairs):
        product = products[idx % len(products)]
        bucket = idx % 5
        if bucket in (0, 1):
            # Positive match (40%) — paraphrased, pack-alias, or abbreviated
            desc = _paraphrase(product["canonical_name"], rng)
            if bucket == 1:
                desc = f"{product['brand']} {desc} [Pk/10]"
            pairs.append(
                {
                    "pair_id": f"PM-{idx + 1:05d}",
                    "source_description": desc,
                    "source_brand": product["brand"] if float(rng.random()) < 0.8 else "",
                    "source_model_number": product["model_number"] if float(rng.random()) < 0.65 else "",
                    "source_unit": product["base_unit"],
                    "candidate_sku": product["sku"],
                    "candidate_canonical_name": product["canonical_name"],
                    "candidate_brand": product["brand"],
                    "candidate_model_number": product["model_number"],
                    "candidate_unit": product["base_unit"],
                    "is_match": 1,
                    "pair_type": "positive_paraphrase" if bucket == 0 else "positive_pack_alias",
                }
            )
        elif bucket == 2:
            # Hard negative: same category & similar name, DIFFERENT model number
            same_cat = [p for p in by_category[product["category"]] if p["sku"] != product["sku"]]
            other = same_cat[int(rng.integers(0, len(same_cat)))] if same_cat else product
            fake_model = f"{other['model_number']}-V2" if other["sku"] == product["sku"] else other["model_number"]
            pairs.append(
                {
                    "pair_id": f"PM-{idx + 1:05d}",
                    "source_description": f"{product['canonical_name'].replace(product['model_number'], fake_model)}",
                    "source_brand": other["brand"],
                    "source_model_number": fake_model,
                    "source_unit": product["base_unit"],
                    "candidate_sku": product["sku"],
                    "candidate_canonical_name": product["canonical_name"],
                    "candidate_brand": product["brand"],
                    "candidate_model_number": product["model_number"],
                    "candidate_unit": product["base_unit"],
                    "is_match": 0,
                    "pair_type": "hard_negative_model_conflict",
                }
            )
        elif bucket == 3:
            # Hard negative: unit mismatch
            wrong_unit = str(rng.choice([u for u in units if u != product["base_unit"]]))
            pairs.append(
                {
                    "pair_id": f"PM-{idx + 1:05d}",
                    "source_description": f"{product['brand']} {product['model_number']} bulk {wrong_unit}",
                    "source_brand": product["brand"],
                    "source_model_number": product["model_number"],
                    "source_unit": wrong_unit,
                    "candidate_sku": product["sku"],
                    "candidate_canonical_name": product["canonical_name"],
                    "candidate_brand": product["brand"],
                    "candidate_model_number": product["model_number"],
                    "candidate_unit": product["base_unit"],
                    "is_match": 0,
                    "pair_type": "hard_negative_unit_conflict",
                }
            )
        else:
            # Clear negative: unrelated category item
            other_cats = [c for c in by_category if c != product["category"]]
            other_cat = str(rng.choice(other_cats)) if other_cats else product["category"]
            other = by_category[other_cat][int(rng.integers(0, len(by_category[other_cat])))]
            pairs.append(
                {
                    "pair_id": f"PM-{idx + 1:05d}",
                    "source_description": other["canonical_name"],
                    "source_brand": other["brand"],
                    "source_model_number": other["model_number"],
                    "source_unit": other["base_unit"],
                    "candidate_sku": product["sku"],
                    "candidate_canonical_name": product["canonical_name"],
                    "candidate_brand": product["brand"],
                    "candidate_model_number": product["model_number"],
                    "candidate_unit": product["base_unit"],
                    "is_match": 0,
                    "pair_type": "no_match_unrelated",
                }
            )

    return pairs
