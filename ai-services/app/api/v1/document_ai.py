"""Private FastAPI endpoints for Document OCR & Layout Extraction.

Only Node.js BullMQ workers invoke these routes over a private network with
``X-Service-Token``. Python never accesses MongoDB, Redis, or object storage.
"""

from __future__ import annotations

import hmac
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from app.core.config import AiServiceSettings
from app.core.logging import get_logger
from app.document_ai.extraction import extract_document_entities
from app.document_ai.ocr.base import OcrBackendError
from app.document_ai.pipeline import DocumentOcrPipeline
from app.document_ai.validation import DocumentValidationError
from app.schemas.document_extraction import DocumentCategory, DocumentEntityExtraction
from app.schemas.document_ocr import DocumentOcrResult

logger = get_logger(__name__)
router = APIRouter(prefix="/document-ai", tags=["document-ai"])

_VALIDATION_STATUS_MAP: dict[str, int] = {
    "FILE_EMPTY": status.HTTP_400_BAD_REQUEST,
    "FILE_TOO_LARGE": status.HTTP_413_CONTENT_TOO_LARGE,
    "UNSUPPORTED_MIME_TYPE": status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
    "UNSUPPORTED_EXTENSION": status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
    "INVALID_FILE_SIGNATURE": status.HTTP_422_UNPROCESSABLE_CONTENT,
    "CORRUPT_PDF": status.HTTP_422_UNPROCESSABLE_CONTENT,
    "EMPTY_PDF": status.HTTP_422_UNPROCESSABLE_CONTENT,
    "CORRUPT_IMAGE": status.HTTP_422_UNPROCESSABLE_CONTENT,
    "TOO_MANY_PAGES": status.HTTP_422_UNPROCESSABLE_CONTENT,
}


class ExtractEntitiesRequest(BaseModel):
    """Request body for re-running Chunk 2 NLP extraction against stored OCR output."""

    ocr: DocumentOcrResult
    document_type: DocumentCategory = "invoice"


class OcrAndExtractResponse(BaseModel):
    """Combined Chunk 1 + Chunk 2 payload returned by ``POST /ocr-and-extract``."""

    ocr: DocumentOcrResult
    entities: DocumentEntityExtraction


def get_app_settings(request: Request) -> AiServiceSettings:
    return request.app.state.settings


def get_ocr_pipeline(request: Request) -> DocumentOcrPipeline:
    return request.app.state.ocr_pipeline


def verify_service_token(
    settings: Annotated[AiServiceSettings, Depends(get_app_settings)],
    x_service_token: Annotated[str | None, Header(alias="X-Service-Token")] = None,
) -> None:
    """Enforce constant-time service-to-service token auth when configured."""
    expected = settings.service_token.strip()
    if not expected:
        if settings.require_service_token or settings.env == "production":
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "SERVICE_TOKEN_MISSING", "message": "AI service auth token is not configured"},
            )
        return

    provided = (x_service_token or "").strip()
    if not provided or not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "UNAUTHORIZED_SERVICE", "message": "Invalid or missing X-Service-Token header"},
        )


@router.post(
    "/ocr",
    response_model=DocumentOcrResult,
    dependencies=[Depends(verify_service_token)],
    summary="Extract text, OCR boxes, semantic regions, tables, and KV pairs",
)
async def extract_document_ocr(
    request: Request,
    pipeline: Annotated[DocumentOcrPipeline, Depends(get_ocr_pipeline)],
    settings: Annotated[AiServiceSettings, Depends(get_app_settings)],
    file: Annotated[UploadFile, File(description="PDF, PNG, JPEG, CSV, or XLSX document")],
    declared_mime: Annotated[str | None, Form()] = None,
) -> DocumentOcrResult:
    """Process an uploaded commercial document strictly in memory without touching DB/storage."""
    correlation_id = getattr(request.state, "correlation_id", "")
    file_name = (file.filename or "document.bin").strip()
    mime_hint = (declared_mime or "").strip() or None

    # Stream-read with a hard cap (+1 byte) to reject oversized payloads before full buffering.
    max_bytes = settings.max_document_bytes
    chunks: list[bytes] = []
    total = 0
    while chunk := await file.read(1024 * 1024):
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail={
                    "code": "FILE_TOO_LARGE",
                    "message": f"Document exceeds max allowed size ({max_bytes} bytes)",
                },
            )
        chunks.append(chunk)
    raw_bytes = b"".join(chunks)

    try:
        result = await run_in_threadpool(
            pipeline.process_bytes,
            raw_bytes,
            file_name=file_name,
            declared_mime=mime_hint,
        )
    except DocumentValidationError as exc:
        http_status = _VALIDATION_STATUS_MAP.get(exc.code, status.HTTP_400_BAD_REQUEST)
        logger.warning(
            "Document validation rejected request",
            extra={"correlation_id": correlation_id, "file_name": file_name, "error_code": exc.code},
        )
        raise HTTPException(
            status_code=http_status,
            detail={"code": exc.code, "message": exc.message},
        ) from exc
    except OcrBackendError as exc:
        logger.error(
            "OCR backend error",
            extra={"correlation_id": correlation_id, "file_name": file_name, "error": str(exc)},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "OCR_BACKEND_ERROR", "message": "OCR engine failed to process document"},
        ) from exc

    logger.info(
        "Document OCR completed",
        extra={
            "correlation_id": correlation_id,
            "file_name": result.file_name,
            "mime_type": result.mime_type,
            "pages": result.page_count,
            "engines": result.engine_summary,
            "avg_confidence": result.avg_confidence,
            "security_flags": len(result.security_flags),
            "processing_ms": result.total_processing_ms,
        },
    )
    return result


@router.post(
    "/extract",
    response_model=DocumentEntityExtraction,
    dependencies=[Depends(verify_service_token)],
    summary="Extract structured procurement fields and line items from stored OCR output",
)
async def extract_entities_endpoint(
    request: Request,
    payload: ExtractEntitiesRequest,
) -> DocumentEntityExtraction:
    """Stateless Chunk 2 NLP extraction over an existing ``DocumentOcrResult`` (no re-OCR)."""
    correlation_id = getattr(request.state, "correlation_id", "")
    entities = await run_in_threadpool(
        extract_document_entities,
        payload.ocr,
        document_type=payload.document_type,
    )
    logger.info(
        "Document entity extraction completed",
        extra={
            "correlation_id": correlation_id,
            "document_type": entities.document_type,
            "has_number": bool(entities.document_number),
            "has_supplier": bool(entities.supplier_name or entities.supplier_code),
            "line_items": len(entities.line_items),
            "issues": len(entities.validation_issues),
            "avg_confidence": entities.avg_confidence,
            "processing_ms": entities.processing_ms,
        },
    )
    return entities


@router.post(
    "/ocr-and-extract",
    response_model=OcrAndExtractResponse,
    dependencies=[Depends(verify_service_token)],
    summary="Run Chunk 1 OCR and Chunk 2 structured entity extraction in one call",
)
async def ocr_and_extract_endpoint(
    request: Request,
    pipeline: Annotated[DocumentOcrPipeline, Depends(get_ocr_pipeline)],
    settings: Annotated[AiServiceSettings, Depends(get_app_settings)],
    file: Annotated[UploadFile, File(description="PDF, PNG, JPEG, CSV, or XLSX document")],
    document_type: Annotated[DocumentCategory, Form()] = "invoice",
    declared_mime: Annotated[str | None, Form()] = None,
) -> OcrAndExtractResponse:
    """Combined pipeline endpoint for Node BullMQ workers: OCR -> structured entities."""
    ocr = await extract_document_ocr(
        request=request,
        pipeline=pipeline,
        settings=settings,
        file=file,
        declared_mime=declared_mime,
    )
    entities = await run_in_threadpool(
        extract_document_entities,
        ocr,
        document_type=document_type,
    )
    return OcrAndExtractResponse(ocr=ocr, entities=entities)
