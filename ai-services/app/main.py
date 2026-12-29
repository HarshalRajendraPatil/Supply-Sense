"""Private FastAPI entrypoint for SupplySense Phase C Document OCR & Layout service.

Start locally (from repo root):
    ai-services/.venv/bin/uvicorn app.main:app --app-dir ai-services --host 127.0.0.1 --port 8001
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import numpy as np
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse

from app import __version__
from app.api.v1.document_ai import router as document_ai_router
from app.core.config import AiServiceSettings, get_settings
from app.core.logging import configure_logging, get_logger
from app.document_ai.ocr.factory import create_ocr_backend
from app.document_ai.pipeline import DocumentOcrPipeline

logger = get_logger(__name__)


def create_app(
    settings: AiServiceSettings | None = None,
    *,
    ocr_pipeline: DocumentOcrPipeline | None = None,
) -> FastAPI:
    """Create a configured FastAPI instance suitable for production or TestClient tests."""
    resolved_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        configure_logging(level=resolved_settings.log_level, json_format=resolved_settings.log_json)
        app.state.settings = resolved_settings

        if ocr_pipeline is not None:
            app.state.ocr_pipeline = ocr_pipeline
            app.state.ocr_engine_name = "injected"
            app.state.ready = True
        else:
            backend_name = "unavailable"
            ready = False
            try:
                backend = create_ocr_backend(resolved_settings.ocr_engine)
                backend_name = backend.name
                pipeline = DocumentOcrPipeline(settings=resolved_settings, ocr_backend=backend)
                if resolved_settings.warmup_on_startup:
                    blank = np.full((64, 64, 3), 255, dtype=np.uint8)
                    backend.run(blank)
                app.state.ocr_pipeline = pipeline
                ready = True
            except Exception as exc:
                logger.error("Failed to initialize OCR backend", extra={"error": str(exc)})
                app.state.ocr_pipeline = DocumentOcrPipeline(settings=resolved_settings)
            app.state.ocr_engine_name = backend_name
            app.state.ready = ready

        logger.info(
            "SupplySense AI Document service ready",
            extra={
                "version": __version__,
                "ocr_engine": app.state.ocr_engine_name,
                "ready": app.state.ready,
                "token_auth_enabled": bool(resolved_settings.service_token.strip()),
            },
        )
        yield

    app = FastAPI(
        title="SupplySense Private AI Service — Document OCR & Layout",
        version=__version__,
        docs_url="/docs" if resolved_settings.env != "production" else None,
        redoc_url=None,
        lifespan=lifespan,
    )
    # Also attach defaults immediately for direct state inspection before lifespan
    app.state.settings = resolved_settings
    app.state.ocr_pipeline = ocr_pipeline or DocumentOcrPipeline(settings=resolved_settings)
    app.state.ocr_engine_name = "initializing"
    app.state.ready = False

    @app.middleware("http")
    async def attach_correlation_id(request: Request, call_next: Any):
        corr_id = (request.headers.get("X-Correlation-Id") or uuid.uuid4().hex)[:128]
        request.state.correlation_id = corr_id
        response = await call_next(request)
        response.headers["X-Correlation-Id"] = corr_id
        return response

    @app.exception_handler(HTTPException)
    async def safe_http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict):
            payload = {"error": exc.detail}
        else:
            payload = {"error": {"code": f"HTTP_{exc.status_code}", "message": str(exc.detail)}}
        return JSONResponse(status_code=exc.status_code, content=payload)

    @app.exception_handler(Exception)
    async def safe_unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        corr_id = getattr(request.state, "correlation_id", "")
        logger.exception("Unhandled AI service error", extra={"correlation_id": corr_id, "error": str(exc)})
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": {
                    "code": "INTERNAL_AI_ERROR",
                    "message": "Unexpected error while processing AI request",
                    "correlationId": corr_id,
                }
            },
        )

    @app.get("/health", tags=["system"])
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "service": "supplysense-ai-document",
            "version": __version__,
        }

    @app.get("/ready", tags=["system"])
    async def ready(request: Request) -> JSONResponse:
        is_ready = bool(getattr(request.app.state, "ready", False))
        payload = {
            "ready": is_ready,
            "service": "supplysense-ai-document",
            "ocr_engine": getattr(request.app.state, "ocr_engine_name", "unknown"),
            "auth_enabled": bool(request.app.state.settings.service_token.strip()),
        }
        return JSONResponse(
            status_code=status.HTTP_200_OK if is_ready else status.HTTP_503_SERVICE_UNAVAILABLE,
            content=payload,
        )

    app.include_router(document_ai_router, prefix="/api/v1")
    return app


app = create_app()
