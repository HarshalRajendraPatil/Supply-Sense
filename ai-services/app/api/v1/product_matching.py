"""Private FastAPI endpoints for Chunk 3: Semantic Product Matching (`all-MiniLM-L6-v2`).

Stateless & tenant-agnostic: Node supplies each tenant's catalog slice (with optional
cached 384-dim vectors) and persists updated embeddings & match candidates in MongoDB.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from starlette.concurrency import run_in_threadpool

from app.api.v1.document_ai import verify_service_token
from app.core.logging import get_logger
from app.product_matching.embedder import EmbedderUnavailableError
from app.product_matching.matcher import HybridProductMatcher
from app.product_matching.trainer import train_logistic_reranker
from app.schemas.product_matching import (
    EmbedRequest,
    EmbedResponse,
    MatchBatchRequest,
    MatchBatchResponse,
    TrainRerankerRequest,
    TrainRerankerResponse,
)

logger = get_logger(__name__)
router = APIRouter(prefix="/product-matching", tags=["product-matching"])


def get_product_matcher(request: Request) -> HybridProductMatcher:
    return request.app.state.product_matcher


@router.post(
    "/embed",
    response_model=EmbedResponse,
    dependencies=[Depends(verify_service_token)],
    summary="Compute L2-normalized all-MiniLM-L6-v2 embeddings for a batch of texts",
)
async def embed_texts_endpoint(
    request: Request,
    payload: EmbedRequest,
    matcher: Annotated[HybridProductMatcher, Depends(get_product_matcher)],
) -> EmbedResponse:
    correlation_id = getattr(request.state, "correlation_id", "")
    try:
        vectors, dim, elapsed_ms = await run_in_threadpool(matcher.embed_texts, payload.texts)
    except EmbedderUnavailableError as exc:
        logger.error("Embedding model unavailable", extra={"correlation_id": correlation_id, "error": str(exc)})
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "EMBEDDER_UNAVAILABLE", "message": "Semantic embedding model is unavailable"},
        ) from exc

    logger.info(
        "Product texts embedded",
        extra={"correlation_id": correlation_id, "count": len(vectors), "dim": dim, "processing_ms": elapsed_ms},
    )
    return EmbedResponse(
        model_name=matcher.embedder.model_name,
        embedding_dim=dim,
        embeddings=vectors,
        processing_ms=elapsed_ms,
    )


@router.post(
    "/match",
    response_model=MatchBatchResponse,
    dependencies=[Depends(verify_service_token)],
    summary="Match 1 or more supplier descriptions against a tenant catalog",
)
async def match_products_endpoint(
    request: Request,
    payload: MatchBatchRequest,
    matcher: Annotated[HybridProductMatcher, Depends(get_product_matcher)],
) -> MatchBatchResponse:
    correlation_id = getattr(request.state, "correlation_id", "")
    response = await run_in_threadpool(
        matcher.match_batch,
        queries=payload.queries,
        catalog=payload.catalog,
        top_k=payload.top_k,
        include_missing_embeddings=payload.include_missing_embeddings,
        min_score=payload.min_score,
        reranker=payload.reranker,
    )
    logger.info(
        "Product matching completed",
        extra={
            "correlation_id": correlation_id,
            "engine": response.matching_engine,
            "queries": len(payload.queries),
            "catalog_size": len(payload.catalog),
            "missing_backfilled": len(response.missing_embeddings),
            "reranker_used": payload.reranker is not None,
            "processing_ms": response.processing_ms,
        },
    )
    return response


@router.post(
    "/train",
    response_model=TrainRerankerResponse,
    dependencies=[Depends(verify_service_token)],
    summary="Train stateless calibrated LogisticRegression reranker on tenant feedback",
)
async def train_reranker_endpoint(
    request: Request,
    payload: TrainRerankerRequest,
    matcher: Annotated[HybridProductMatcher, Depends(get_product_matcher)],
) -> TrainRerankerResponse:
    correlation_id = getattr(request.state, "correlation_id", "")
    settings = request.app.state.settings
    pairs_csv = settings.datasets_dir / "evaluation" / "product_matching_pairs.csv"
    try:
        response = await run_in_threadpool(
            train_logistic_reranker,
            feedback_samples=payload.feedback_samples,
            embedder=matcher.embedder,
            pairs_csv=pairs_csv if payload.include_synthetic_prior else None,
            include_synthetic_prior=payload.include_synthetic_prior,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "INSUFFICIENT_TRAINING_DATA", "message": str(exc)},
        ) from exc
    except EmbedderUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "EMBEDDER_UNAVAILABLE", "message": "Embedding model unavailable for prior encoding"},
        ) from exc

    logger.info(
        "Product match reranker trained",
        extra={
            "correlation_id": correlation_id,
            "feedback_count": response.feedback_count,
            "baseline_rows_used": response.baseline_rows_used,
            "processing_ms": response.processing_ms,
        },
    )
    return response
