"""Canonical catalog, warehouse, and hidden demand-archetype generator."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from app.common.money import to_minor_units

_WAREHOUSE_TEMPLATES = [
    ("MUM-01", "Mumbai Central Depot", "Bhiwandi, Maharashtra", 120_000),
    ("BLR-01", "Bengaluru Tech Hub", "Peenya Industrial Area, Bengaluru", 95_000),
    ("DEL-01", "Delhi North Logistics", "Manesar, Gurugram", 110_000),
    ("PNQ-01", "Pune Chakan Fulfillment", "Chakan MIDC, Pune", 85_000),
    ("MAA-01", "Chennai Port Warehouse", "Sriperumbudur, Chennai", 100_000),
]

_CATEGORIES: list[dict[str, Any]] = [
    {
        "category": "Sensors",
        "prefix": "SEN",
        "brands": ["VoltEdge", "ThermoCore", "OptiSense", "InduProbe"],
        "nouns": [
            "Proximity Sensor",
            "RTD Temperature Probe",
            "Photoelectric Switch",
            "Pressure Transmitter",
            "Ultrasonic Level Sensor",
        ],
        "unit": "unit",
        "price_range": (220, 2400),
        "specs": {"voltage": ["12V DC", "24V DC", "230V AC"], "ip_rating": ["IP65", "IP67", "IP68"]},
    },
    {
        "category": "Automation",
        "prefix": "PLC",
        "brands": ["LogicGrid", "ServoMax", "ControlAxis", "ModuTech"],
        "nouns": [
            "Digital I/O Module",
            "Analog Input Card",
            "Compact PLC CPU",
            "HMI Touch Panel",
            "Industrial Gateway",
        ],
        "unit": "pcs",
        "price_range": (1800, 14500),
        "specs": {"channels": ["8CH", "16CH", "32CH"], "protocol": ["Modbus", "Profinet", "EtherNet/IP"]},
    },
    {
        "category": "Electrical",
        "prefix": "ELC",
        "brands": ["VoltEdge", "LogicGrid", "PowerBridge", "AmpShield"],
        "nouns": [
            "DIN-Rail Power Supply",
            "Solid State Relay",
            "MCB Circuit Breaker",
            "AC Contactor",
            "Surge Protection Device",
        ],
        "unit": "unit",
        "price_range": (380, 4600),
        "specs": {"current": ["5A", "10A", "25A", "40A"], "mount": ["DIN-Rail", "Panel"]},
    },
    {
        "category": "Cables",
        "prefix": "CBL",
        "brands": ["CopperLine", "ShieldFlex", "WireCore", "TerraLink"],
        "nouns": [
            "Shielded Control Cable",
            "Armored Power Cable",
            "Cat6A Industrial Ethernet",
            "Silicone High-Temp Lead",
            "Instrumentation Pair Cable",
        ],
        "unit": "roll",
        "price_range": (1400, 8200),
        "specs": {"length_m": [50, 100, 200], "cores": ["2-Core", "4-Core", "8-Core"]},
    },
    {
        "category": "Mechanical",
        "prefix": "MCH",
        "brands": ["SpinTech", "MotionGrip", "TorquePro", "AxisBear"],
        "nouns": [
            "Deep Groove Ball Bearing",
            "Tapered Roller Bearing",
            "Linear Guide Carriage",
            "Shaft Coupling",
            "V-Belt Industrial",
        ],
        "unit": "pcs",
        "price_range": (120, 2200),
        "specs": {"bore_mm": [15, 20, 25, 35, 50], "seal": ["2RS", "ZZ", "Open"]},
    },
    {
        "category": "Hydraulics",
        "prefix": "HYD",
        "brands": ["FlowGuard", "HydroPeak", "ValveCraft", "PressuCore"],
        "nouns": [
            "Solenoid Valve",
            "Brass Ball Valve",
            "Pneumatic Cylinder",
            "Check Valve Non-Return",
            "Hydraulic Hose Assembly",
        ],
        "unit": "unit",
        "price_range": (450, 5400),
        "specs": {"port_size": ['1/4"', '1/2"', '3/4"', '1"'], "body": ["Brass", "SS304", "SS316"]},
    },
    {
        "category": "Packaging",
        "prefix": "PKG",
        "brands": ["PackShield", "WrapMaster", "CorruBox", "SealRight"],
        "nouns": [
            "Corrugated Export Carton",
            "Industrial Stretch Film",
            "Strapping Roll PP",
            "Void Fill Cushion Pack",
            "Heavy-Duty Sealing Tape",
        ],
        "unit": "pack",
        "price_range": (180, 1450),
        "specs": {"ply": ["3-Ply", "5-Ply", "7-Ply"], "size": ["Small", "Medium", "Large"]},
    },
    {
        "category": "Safety",
        "prefix": "SAF",
        "brands": ["SafeHands", "ArmorGear", "GuardPro", "ClearVis"],
        "nouns": [
            "Nitrile Safety Gloves",
            "Cut-Resistant Work Gloves",
            "Safety Goggles Anti-Fog",
            "High-Vis Reflective Vest",
            "Ear Protection Muff",
        ],
        "unit": "box",
        "price_range": (160, 1200),
        "specs": {"size": ["M", "L", "XL"], "standard": ["EN388", "ANSI Z87", "ISO 20471"]},
    },
    {
        "category": "Thermal",
        "prefix": "THM",
        "brands": ["AirFlowX", "CoolGrid", "HeatSinkPro", "ThermEdge"],
        "nouns": [
            "Enclosure Cooling Fan",
            "Filter Fan Grille",
            "Cabinet Heater",
            "Thermal Interface Pad",
            "Digital Thermostat",
        ],
        "unit": "unit",
        "price_range": (240, 3200),
        "specs": {"size_mm": [80, 120, 172], "voltage": ["24V DC", "230V AC"]},
    },
    {
        "category": "Fasteners",
        "prefix": "FST",
        "brands": ["BoltLock", "SteelGrip", "HexCore", "AnchorPro"],
        "nouns": [
            "Hex Socket Cap Screw",
            "Flange Nut Serrated",
            "Spring Washer Pack",
            "Wedge Anchor Bolt",
            "Threaded Rod Stud",
        ],
        "unit": "box",
        "price_range": (95, 920),
        "specs": {"thread": ["M6", "M8", "M10", "M12"], "material": ["SS304", "SS316", "Zinc 8.8"]},
    },
]

_ARCHETYPES = ("stable", "seasonal", "growing", "intermittent")
_ARCHETYPE_PROBS = (0.30, 0.30, 0.22, 0.18)


@dataclass(frozen=True, slots=True)
class GeneratedCatalog:
    """Generated warehouses, canonical products, and separate hidden demand parameters."""

    warehouses: list[dict[str, Any]]
    products: list[dict[str, Any]]
    product_hidden_params: list[dict[str, Any]]


def generate_catalog(
    num_products: int,
    num_warehouses: int,
    rng: np.random.Generator,
) -> GeneratedCatalog:
    """Create deterministic warehouses, canonical products, and hidden demand labels."""
    warehouses: list[dict[str, Any]] = []
    for idx in range(num_warehouses):
        if idx < len(_WAREHOUSE_TEMPLATES):
            code, name, location, capacity = _WAREHOUSE_TEMPLATES[idx]
        else:
            code = f"WH-{idx + 1:02d}"
            name = f"Regional Warehouse {idx + 1}"
            location = "India Industrial Corridor"
            capacity = 80_000
        warehouses.append(
            {
                "warehouse_code": code,
                "name": name,
                "location": location,
                "capacity_units": capacity,
                "is_default": idx == 0,
                "status": "active",
            }
        )

    products: list[dict[str, Any]] = []
    hidden_params: list[dict[str, Any]] = []
    used_skus: set[str] = set()

    for idx in range(num_products):
        cat = _CATEGORIES[idx % len(_CATEGORIES)]
        brand = str(rng.choice(cat["brands"]))
        noun = str(rng.choice(cat["nouns"]))
        series = int(rng.integers(100, 999))
        suffix_code = str(rng.choice(["A", "B", "S", "X", "HD", "PRO", "STD"]))
        model_number = f"{brand[:2].upper()}-{cat['prefix']}{series}{suffix_code}"

        sku = f"{cat['prefix']}-{series}-{idx + 1:03d}"
        while sku in used_skus:
            sku = f"{cat['prefix']}-{int(rng.integers(100, 999))}-{idx + 1:03d}"
        used_skus.add(sku)

        specs: dict[str, Any] = {"grade": "Industrial"}
        for spec_key, choices in cat["specs"].items():
            chosen = choices[int(rng.integers(0, len(choices)))]
            specs[spec_key] = chosen

        spec_tag = " ".join(str(v) for v in list(specs.values())[1:3])
        canonical_name = f"{noun} {spec_tag} ({brand} {model_number})"

        lo, hi = cat["price_range"]
        base_cost_major = round(float(rng.uniform(lo, hi)), 2)
        standard_cost_minor = to_minor_units(base_cost_major, "INR")

        archetype = str(rng.choice(_ARCHETYPES, p=_ARCHETYPE_PROBS))
        base_daily_demand = float(rng.uniform(2.5, 22.0))
        if archetype == "intermittent":
            base_daily_demand = float(rng.uniform(1.5, 9.0))
        season_phase = float(rng.uniform(0.0, 2.0 * np.pi))
        season_amp = float(rng.uniform(0.28, 0.58)) if archetype == "seasonal" else float(rng.uniform(0.05, 0.14))
        growth_annual = float(rng.uniform(0.18, 0.45)) if archetype == "growing" else float(rng.uniform(-0.04, 0.06))
        zero_prob = float(rng.uniform(0.55, 0.78)) if archetype == "intermittent" else 0.0

        est_lead_days = 8.0
        default_safety = max(5, int(np.ceil(base_daily_demand * 5.0)))
        default_rop = max(12, int(np.ceil(base_daily_demand * est_lead_days + default_safety)))
        default_max = int(np.ceil(default_rop * float(rng.uniform(2.8, 4.2))))

        products.append(
            {
                "sku": sku,
                "canonical_name": canonical_name,
                "category": cat["category"],
                "brand": brand,
                "model_number": model_number,
                "description": f"{brand} {noun}, model {model_number}, industrial grade specification.",
                "specifications": specs,
                "base_unit": cat["unit"],
                "default_reorder_point": default_rop,
                "default_safety_stock": default_safety,
                "default_max_stock": default_max,
                "standard_cost_minor": standard_cost_minor,
                "currency": "INR",
                "status": "active",
            }
        )
        hidden_params.append(
            {
                "sku": sku,
                "demand_archetype": archetype,
                "base_daily_demand": round(base_daily_demand, 4),
                "seasonality_amplitude": round(season_amp, 4),
                "seasonality_phase_rad": round(season_phase, 4),
                "annual_growth_rate": round(growth_annual, 4),
                "intermittent_zero_prob": round(zero_prob, 4),
                "noise_cv": round(float(rng.uniform(0.18, 0.36)), 4),
            }
        )

    return GeneratedCatalog(
        warehouses=warehouses,
        products=products,
        product_hidden_params=hidden_params,
    )
