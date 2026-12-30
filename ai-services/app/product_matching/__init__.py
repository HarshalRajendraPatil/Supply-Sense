"""Chunk 3: Hybrid Semantic (`all-MiniLM-L6-v2`) + Structured Attribute Product Matching."""

from app.product_matching.matcher import HybridProductMatcher
from app.product_matching.text_builder import build_product_text, build_query_text

__all__ = ["HybridProductMatcher", "build_product_text", "build_query_text"]
