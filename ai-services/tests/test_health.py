from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

TEST_TOKEN = "test-internal-service-token"


def make_test_client() -> TestClient:
    app = create_app(
        Settings(
            AI_SERVICE_ENV="test",
            AI_SERVICE_TOKEN=TEST_TOKEN,
            LLM_PROVIDER="mock",
        )
    )
    return TestClient(app)


def test_health_probe_is_accessible_without_service_token() -> None:
    client = make_test_client()
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "supplysense-ai"


def test_ready_probe_reports_environment_and_llm_provider() -> None:
    client = make_test_client()
    response = client.get("/ready")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ready"
    assert payload["environment"] == "test"
    assert payload["llm_provider"] == "mock"


def test_protected_endpoint_rejects_missing_or_invalid_service_token() -> None:
    client = make_test_client()

    missing = client.get("/api/v1/system/status")
    assert missing.status_code == 401

    invalid = client.get("/api/v1/system/status", headers={"X-Service-Token": "wrong-token"})
    assert invalid.status_code == 401


def test_protected_endpoint_succeeds_with_valid_token_and_echoes_correlation_id() -> None:
    client = make_test_client()
    response = client.get(
        "/api/v1/system/status",
        headers={
            "X-Service-Token": TEST_TOKEN,
            "X-Correlation-ID": "corr-12345",
        },
    )
    assert response.status_code == 200
    assert response.headers["x-correlation-id"] == "corr-12345"
    assert response.json()["authenticated"] is True
