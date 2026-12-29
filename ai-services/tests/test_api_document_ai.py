"""Contract & integration tests for the private FastAPI Document OCR service."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import AiServiceSettings
from app.main import create_app
from app.schemas.document_ocr import DocumentOcrResult
from datasets.generator.config import get_config
from datasets.generator.generate import generate_dataset

_TEST_TOKEN = "test-service-secret-token-1234567890"


@pytest.fixture(scope="module")
def sample_docs(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, dict]:
    base = tmp_path_factory.mktemp("api_ocr_docs")
    cfg = get_config(
        "smoke",
        seed=55,
        output_dir=base / "syn",
        sample_docs_dir=base / "docs",
        evaluation_dir=base / "eval",
    )
    generate_dataset(cfg, include_documents=True)
    manifest = json.loads((cfg.sample_docs_dir / "manifest.json").read_text(encoding="utf-8"))
    return cfg.sample_docs_dir, manifest


@pytest.fixture()
def client() -> TestClient:
    settings = AiServiceSettings(
        env="test",
        service_token=_TEST_TOKEN,
        require_service_token=True,
        warmup_on_startup=False,
    )
    with TestClient(create_app(settings)) as test_client:
        yield test_client


def test_health_and_ready(client: TestClient) -> None:
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert "X-Correlation-Id" in health.headers

    ready = client.get("/ready")
    assert ready.status_code == 200
    body = ready.json()
    assert body["ready"] is True
    assert body["auth_enabled"] is True


def test_ocr_endpoint_requires_valid_service_token(client: TestClient, sample_docs: tuple[Path, dict]) -> None:
    docs_dir, manifest = sample_docs
    entry = next(d for d in manifest["documents"] if d["evaluation_tier"] == "clean_digital")
    raw = (docs_dir / entry["file_name"]).read_bytes()

    no_hdr = client.post("/api/v1/document-ai/ocr", files={"file": (entry["file_name"], raw, entry["mime_type"])})
    assert no_hdr.status_code == 401
    assert no_hdr.json()["error"]["code"] == "UNAUTHORIZED_SERVICE"

    bad_hdr = client.post(
        "/api/v1/document-ai/ocr",
        headers={"X-Service-Token": "wrong-token"},
        files={"file": (entry["file_name"], raw, entry["mime_type"])},
    )
    assert bad_hdr.status_code == 401


def test_ocr_endpoint_rejects_spoofed_magic_bytes(client: TestClient) -> None:
    res = client.post(
        "/api/v1/document-ai/ocr",
        headers={"X-Service-Token": _TEST_TOKEN},
        files={"file": ("spoofed.pdf", b"MZ\x90\x00not-a-pdf", "application/pdf")},
        data={"declared_mime": "application/pdf"},
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "INVALID_FILE_SIGNATURE"


def test_ocr_endpoint_digital_csv_xlsx(client: TestClient, sample_docs: tuple[Path, dict]) -> None:
    docs_dir, manifest = sample_docs
    for tier_or_fmt in ("pdf_digital", "csv", "xlsx"):
        entry = next(d for d in manifest["documents"] if d["delivery_format"] == tier_or_fmt)
        raw = (docs_dir / entry["file_name"]).read_bytes()
        res = client.post(
            "/api/v1/document-ai/ocr",
            headers={"X-Service-Token": _TEST_TOKEN, "X-Correlation-Id": "corr-test-123"},
            files={"file": (entry["file_name"], raw, entry["mime_type"])},
            data={"declared_mime": entry["mime_type"]},
        )
        assert res.status_code == 200, res.text
        assert res.headers["X-Correlation-Id"] == "corr-test-123"
        parsed = DocumentOcrResult.model_validate(res.json())
        assert parsed.page_count == entry["page_count"]
        assert parsed.file_sha256 == entry["sha256"]
        assert len(parsed.tables) >= 1


@pytest.mark.ocr
def test_ocr_endpoint_images_and_prompt_injection(client: TestClient, sample_docs: tuple[Path, dict]) -> None:
    docs_dir, manifest = sample_docs
    for fmt in ("png_scan", "jpg_scan"):
        entry = next(d for d in manifest["documents"] if d["delivery_format"] == fmt)
        raw = (docs_dir / entry["file_name"]).read_bytes()
        res = client.post(
            "/api/v1/document-ai/ocr",
            headers={"X-Service-Token": _TEST_TOKEN},
            files={"file": (entry["file_name"], raw, entry["mime_type"])},
            data={"declared_mime": entry["mime_type"]},
        )
        assert res.status_code == 200, res.text
        parsed = DocumentOcrResult.model_validate(res.json())
        assert parsed.pages[0].method == "ocr"
        assert parsed.avg_confidence >= 0.85

    inj = next(d for d in manifest["documents"] if d["contains_prompt_injection"])
    inj_res = client.post(
        "/api/v1/document-ai/ocr",
        headers={"X-Service-Token": _TEST_TOKEN},
        files={"file": (inj["file_name"], (docs_dir / inj["file_name"]).read_bytes(), inj["mime_type"])},
        data={"declared_mime": inj["mime_type"]},
    )
    assert inj_res.status_code == 200
    inj_parsed = DocumentOcrResult.model_validate(inj_res.json())
    assert any(f.code.startswith("prompt_injection_") for f in inj_parsed.security_flags)
