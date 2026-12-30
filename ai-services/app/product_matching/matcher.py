"""Vectorized Hybrid Product Matcher combining `all-MiniLM-L6-v2` + attributes."""

from __future__ import annotations

import time

import numpy as np

from app.product_matching.attributes import evaluate_attributes
from app.product_matching.embedder import (
    DEFAULT_MODEL_NAME,
    EmbedderUnavailableError,
    SentenceTransformerEmbedder,
)
from app.product_matching.scoring import (
    DEFAULT_THRESHOLDS,
    ScoringThresholds,
    build_match_reasoning,
    classify_match,
    compute_composite_score,
)
from app.product_matching.text_builder import (
    build_product_text,
    build_query_text,
    compute_token_similarity,
)
from app.product_matching.trainer import (
    build_feature_vector,
    predict_reranker_probability,
)
from app.schemas.product_matching import (
    CatalogProductInput,
    MatchBatchResponse,
    MatchCandidateResult,
    MatchingEngineName,
    MatchQueryInput,
    ProductEmbeddingUpdate,
    QueryMatchResult,
    RerankerWeightsPayload,
)


def _cosine_matrix(query_vecs: np.ndarray, catalog_vecs: np.ndarray) -> np.ndarray:
    """Compute clipped 0..1 cosine similarity matrix assuming L2-normalized rows."""
    # Re-normalize defensively in case cached vectors drifted slightly
    q_norm = np.linalg.norm(query_vecs, axis=1, keepdims=True)
    c_norm = np.linalg.norm(catalog_vecs, axis=1, keepdims=True)
    q_unit = query_vecs / np.maximum(q_norm, 1e-8)
    c_unit = catalog_vecs / np.maximum(c_norm, 1e-8)
    sims = q_unit @ c_unit.T
    return np.clip(sims, 0.0, 1.0)


class HybridProductMatcher:
    """Stateless matcher reusing precomputed catalog embeddings when available."""

    def __init__(
        self,
        *,
        embedder: SentenceTransformerEmbedder | None = None,
        model_name: str = DEFAULT_MODEL_NAME,
        thresholds: ScoringThresholds = DEFAULT_THRESHOLDS,
    ) -> None:
        self.embedder = embedder or SentenceTransformerEmbedder(model_name=model_name)
        self.thresholds = thresholds

    def embed_texts(self, texts: list[str]) -> tuple[list[list[float]], int, float]:
        t0 = time.perf_counter()
        matrix = self.embedder.encode(texts)
        dim = int(matrix.shape[1]) if matrix.ndim == 2 else 0
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return matrix.tolist(), dim, elapsed_ms

    def match_batch(
        self,
        *,
        queries: list[MatchQueryInput],
        catalog: list[CatalogProductInput],
        top_k: int = 5,
        include_missing_embeddings: bool = False,
        min_score: float = 0.0,
        reranker: RerankerWeightsPayload | None = None,
    ) -> MatchBatchResponse:
        t0 = time.perf_counter()
        if not catalog:
            return MatchBatchResponse(
                matching_engine="hybrid_minilm_v2_and_attributes",
                model_name=self.embedder.model_name,
                embedding_dim=self.embedder.embedding_dim,
                results=[
                    QueryMatchResult(query_id=q.query_id, source_description=q.description, candidates=[])
                    for q in queries
                ],
                missing_embeddings=[],
                processing_ms=round((time.perf_counter() - t0) * 1000, 2),
            )

        query_texts = [build_query_text(q) for q in queries]
        catalog_texts = [build_product_text(p) for p in catalog]

        engine_name: MatchingEngineName = "hybrid_minilm_v2_and_attributes"
        sim_matrix: np.ndarray | None = None
        missing_updates: list[ProductEmbeddingUpdate] = []
        embedding_dim = 0

        try:
            q_vecs = self.embedder.encode(query_texts)
            embedding_dim = int(q_vecs.shape[1])

            # Reuse precomputed embeddings from MongoDB; only encode missing/mismatched rows
            c_rows: list[np.ndarray | None] = [None] * len(catalog)
            missing_idx: list[int] = []
            missing_texts: list[str] = []
            for idx, prod in enumerate(catalog):
                if prod.embedding and len(prod.embedding) == embedding_dim:
                    c_rows[idx] = np.asarray(prod.embedding, dtype=np.float32)
                else:
                    missing_idx.append(idx)
                    missing_texts.append(catalog_texts[idx])

            if missing_texts:
                computed = self.embedder.encode(missing_texts)
                for pos, orig_idx in enumerate(missing_idx):
                    vec = computed[pos]
                    c_rows[orig_idx] = vec
                    if include_missing_embeddings:
                        missing_updates.append(
                            ProductEmbeddingUpdate(
                                product_id=catalog[orig_idx].id,
                                embedding=[round(float(x), 6) for x in vec.tolist()],
                            )
                        )

            c_vecs = np.vstack([r for r in c_rows if r is not None]).astype(np.float32)
            sim_matrix = _cosine_matrix(q_vecs, c_vecs)
        except EmbedderUnavailableError:
            engine_name = "token_and_attributes_fallback"
            sim_matrix = None

        results: list[QueryMatchResult] = []
        for qi, query in enumerate(queries):
            q_text = query_texts[qi]
            scored_candidates: list[MatchCandidateResult] = []

            for ci, prod in enumerate(catalog):
                sem_sim = round(float(sim_matrix[qi, ci]), 4) if sim_matrix is not None else None
                tok_sim = compute_token_similarity(q_text, catalog_texts[ci])
                attr_status, attr_score, evidence = evaluate_attributes(query, prod)
                heuristic_composite = compute_composite_score(
                    semantic_similarity=sem_sim,
                    token_similarity=tok_sim,
                    attribute_score=attr_score,
                    attribute_status=attr_status,
                    thresholds=self.thresholds,
                )

                model_prob: float | None = None
                composite = heuristic_composite
                if reranker is not None:
                    f_vec = build_feature_vector(
                        semantic_similarity=sem_sim,
                        token_similarity=tok_sim,
                        attribute_score=attr_score,
                        evidence=evidence,
                    )
                    model_prob = predict_reranker_probability(f_vec, reranker)
                    if model_prob is not None:
                        # Blend learned probability smoothly with heuristic score; grow trust as feedback grows
                        ml_weight = min(0.70, 0.35 + 0.015 * min(reranker.feedback_count, 24))
                        blended = (1.0 - ml_weight) * heuristic_composite + ml_weight * model_prob
                        if attr_status == "conflict":
                            # Hard safety veto ALWAYS stays enforced regardless of ML probability
                            blended = min(blended, self.thresholds.possible_match - 0.08)
                        composite = round(max(0.0, min(1.0, blended)), 4)

                classification = classify_match(
                    composite_score=composite,
                    semantic_similarity=sem_sim,
                    attribute_status=attr_status,
                    evidence=evidence,
                    thresholds=self.thresholds,
                )
                if composite < min_score and not evidence.sku_match and attr_status != "conflict":
                    continue
                reasoning = build_match_reasoning(
                    semantic_similarity=sem_sim,
                    token_similarity=tok_sim,
                    attribute_status=attr_status,
                    evidence=evidence,
                )
                if model_prob is not None:
                    reasoning = f"{reasoning} · ML {round(model_prob * 100)}%"
                scored_candidates.append(
                    MatchCandidateResult(
                        product_id=prod.id,
                        sku=prod.sku,
                        canonical_name=prod.canonical_name,
                        semantic_similarity=sem_sim,
                        token_similarity=tok_sim,
                        attribute_score=attr_score,
                        composite_score=composite,
                        attribute_match_status=attr_status,
                        attribute_evidence=evidence,
                        match_classification=classification,
                        model_probability=model_prob,
                        reasoning=reasoning,
                    )
                )

            scored_candidates.sort(
                key=lambda c: (
                    c.match_classification == "high_confidence",
                    c.attribute_match_status != "conflict",
                    c.composite_score,
                    c.semantic_similarity or 0.0,
                ),
                reverse=True,
            )
            results.append(
                QueryMatchResult(
                    query_id=query.query_id,
                    source_description=query.description,
                    candidates=scored_candidates[:top_k],
                )
            )

        return MatchBatchResponse(
            matching_engine=engine_name,
            model_name=self.embedder.model_name if sim_matrix is not None else "fallback_deterministic",
            embedding_dim=embedding_dim,
            results=results,
            missing_embeddings=missing_updates,
            processing_ms=round((time.perf_counter() - t0) * 1000, 2),
        )
