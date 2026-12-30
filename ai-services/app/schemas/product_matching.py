"""Pydantic v2 contracts for Chunk 3: Hybrid Semantic Product Matching (`all-MiniLM-L6-v2`).

Strictly stateless and tenant-agnostic: Node.js supplies each organization's active
catalog slice (with optional cached 384-dim embeddings) and persists match candidates
and updated embeddings in MongoDB.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

AttributeMatchStatus = Literal["matched", "partial", "conflict", "unknown"]
MatchClassification = Literal["high_confidence", "possible_match", "uncertain", "no_match"]
MatchingEngineName = Literal["hybrid_minilm_v2_and_attributes", "token_and_attributes_fallback"]


class CatalogProductInput(BaseModel):
    """Tenant-scoped canonical catalog product passed from Node for matching."""

    id: str = Field(min_length=1)
    sku: str = ""
    canonical_name: str = ""
    brand: str = ""
    model_number: str = ""
    category: str = ""
    description: str = ""
    base_unit: str = ""
    specifications: dict[str, Any] = Field(default_factory=dict)
    embedding: list[float] | None = None


class MatchQueryInput(BaseModel):
    """Incoming supplier line-item description and optional structured hints."""

    query_id: str | None = None
    description: str = Field(min_length=1, max_length=500)
    sku: str = ""
    brand: str = ""
    model_number: str = ""
    base_unit: str = ""
    pack_quantity: float | None = Field(default=None, gt=0)


class AttributeEvidence(BaseModel):
    """Structured attribute checks explaining boosts and conflict vetoes."""

    model_config = ConfigDict(frozen=True)

    sku_match: bool = False
    sku_conflict: bool = False
    model_match: bool = False
    model_conflict: bool = False
    brand_match: bool = False
    brand_conflict: bool = False
    unit_match: bool = False
    unit_conflict: bool = False
    spec_matches: list[str] = Field(default_factory=list)
    spec_conflicts: list[str] = Field(default_factory=list)
    numeric_spec_conflicts: list[str] = Field(default_factory=list)
    extracted_models: list[str] = Field(default_factory=list)
    pack_quantity_detected: float | None = None


class MatchCandidateResult(BaseModel):
    """Scored canonical SKU candidate with transparent multi-signal breakdown."""

    product_id: str
    sku: str
    canonical_name: str = ""
    semantic_similarity: float | None = Field(default=None, ge=0, le=1)
    token_similarity: float = Field(ge=0, le=1)
    attribute_score: float = Field(ge=-1, le=1)
    composite_score: float = Field(ge=0, le=1)
    attribute_match_status: AttributeMatchStatus = "unknown"
    attribute_evidence: AttributeEvidence = Field(default_factory=AttributeEvidence)
    match_classification: MatchClassification = "no_match"
    model_probability: float | None = Field(default=None, ge=0, le=1)
    reasoning: str = ""


class QueryMatchResult(BaseModel):
    """Ranked candidate list for a single query description."""

    query_id: str | None = None
    source_description: str
    candidates: list[MatchCandidateResult] = Field(default_factory=list)


class EmbedRequest(BaseModel):
    """Batch text embedding request for product catalog backfill or updates."""

    texts: list[str] = Field(min_length=1, max_length=512)


class EmbedResponse(BaseModel):
    """L2-normalized embeddings suitable for cosine dot-product similarity."""

    model_name: str
    embedding_dim: int = Field(ge=1)
    embeddings: list[list[float]]
    processing_ms: float = Field(ge=0)


class ProductEmbeddingUpdate(BaseModel):
    """Newly computed vector returned so Node can cache it on `Product.embedding`."""

    product_id: str
    embedding: list[float]


class RerankerWeightsPayload(BaseModel):
    """Stateless per-tenant calibrated LogisticRegression weights stored in MongoDB."""

    feature_names: list[str] = Field(min_length=1)
    coef: list[float] = Field(min_length=1)
    intercept: float = 0.0
    scaler_mean: list[float] = Field(default_factory=list)
    scaler_scale: list[float] = Field(default_factory=list)
    version: int = Field(default=1, ge=1)
    feedback_count: int = Field(default=0, ge=0)


class FeedbackTrainingSample(BaseModel):
    """One human-reviewed product match feedback example exported by Node."""

    label: Literal[0, 1]
    semantic_similarity: float = Field(default=0.0, ge=0, le=1)
    token_similarity: float = Field(default=0.0, ge=0, le=1)
    attribute_score: float = Field(default=0.0, ge=-1, le=1)
    sku_match: float = Field(default=0.0, ge=0, le=1)
    model_match: float = Field(default=0.0, ge=0, le=1)
    model_conflict: float = Field(default=0.0, ge=0, le=1)
    brand_match: float = Field(default=0.0, ge=0, le=1)
    unit_match: float = Field(default=0.0, ge=0, le=1)
    unit_conflict: float = Field(default=0.0, ge=0, le=1)
    numeric_spec_conflict_count: float = Field(default=0.0, ge=0, le=10)
    weight: float = Field(default=4.0, gt=0, le=20)


class TrainRerankerRequest(BaseModel):
    """Request to fit a calibrated logistic reranker on tenant feedback + optional prior."""

    feedback_samples: list[FeedbackTrainingSample] = Field(min_length=1, max_length=5000)
    include_synthetic_prior: bool = True


class TrainRerankerResponse(BaseModel):
    """Returned stateless JSON weights + CV evaluation metrics persisted by Node per org."""

    model_type: str = "logistic_reranker_v1"
    reranker_weights: RerankerWeightsPayload
    feedback_count: int = Field(ge=0)
    positive_count: int = Field(ge=0)
    negative_count: int = Field(ge=0)
    baseline_rows_used: int = Field(ge=0)
    metrics: dict[str, float | int | str] = Field(default_factory=dict)
    processing_ms: float = Field(ge=0)


class MatchBatchRequest(BaseModel):
    """Match 1 or more supplier descriptions against a tenant catalog."""

    queries: list[MatchQueryInput] = Field(min_length=1, max_length=200)
    catalog: list[CatalogProductInput] = Field(max_length=5000)
    top_k: int = Field(default=5, ge=1, le=20)
    include_missing_embeddings: bool = False
    min_score: float = Field(default=0.0, ge=0, le=1)
    reranker: RerankerWeightsPayload | None = None


class MatchBatchResponse(BaseModel):
    """Batch semantic + attribute matching response."""

    matching_engine: MatchingEngineName
    model_name: str
    embedding_dim: int = Field(default=0, ge=0)
    results: list[QueryMatchResult] = Field(default_factory=list)
    missing_embeddings: list[ProductEmbeddingUpdate] = Field(default_factory=list)
    processing_ms: float = Field(ge=0)
