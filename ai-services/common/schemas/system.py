from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel


class HealthStatusResponse(BaseModel):
    status: Literal["ok"]
    service: str
    version: str
    timestamp: datetime

    @classmethod
    def create(cls, service: str, version: str) -> "HealthStatusResponse":
        return cls(
            status="ok",
            service=service,
            version=version,
            timestamp=datetime.now(UTC),
        )


class ReadinessStatusResponse(BaseModel):
    status: Literal["ready"]
    service: str
    version: str
    environment: str
    llm_provider: str


class SystemStatusResponse(BaseModel):
    status: Literal["ok"]
    service: str
    version: str
    environment: str
    authenticated: bool
    timestamp: datetime
