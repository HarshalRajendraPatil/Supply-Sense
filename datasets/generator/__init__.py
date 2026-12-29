"""Deterministic synthetic data and sample document generator for SupplySense."""

from datasets.generator.config import PROFILES, GeneratorConfig, get_config
from datasets.generator.generate import generate_dataset

__all__ = ["PROFILES", "GeneratorConfig", "generate_dataset", "get_config"]
