from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from common.schemas.system import (
    HealthStatusResponse,
    ReadinessStatusResponse,
    SystemStatusResponse,
)

router = APIRouter()
SettingsDep = Annotated[Settings, Depends(get_settings)]


@router.get("/health", response_model=HealthStatusResponse, tags=["Health"])
def get_health(settings: SettingsDep) -> HealthStatusResponse:
    return HealthStatusResponse.create(
        service=settings.service_name,
        version=settings.service_version,
    )


@router.get("/ready", response_model=ReadinessStatusResponse, tags=["Health"])
def get_ready(settings: SettingsDep) -> ReadinessStatusResponse:
    return ReadinessStatusResponse(
        status="ready",
        service=settings.service_name,
        version=settings.service_version,
        environment=settings.ai_service_env,
        llm_provider=settings.llm_provider,
    )


@router.get(
    "/api/v1/system/status",
    response_model=SystemStatusResponse,
    tags=["System"],
)
def get_system_status(settings: SettingsDep) -> SystemStatusResponse:
    return SystemStatusResponse(
        status="ok",
        service=settings.service_name,
        version=settings.service_version,
        environment=settings.ai_service_env,
        authenticated=True,
        timestamp=datetime.now(UTC),
    )
