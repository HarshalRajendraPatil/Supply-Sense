from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    service_name: str = "supplysense-ai"
    service_version: str = "0.1.0"
    ai_service_env: str = Field(default="development", alias="AI_SERVICE_ENV")
    ai_service_host: str = Field(default="0.0.0.0", alias="AI_SERVICE_HOST")
    ai_service_port: int = Field(default=8000, alias="AI_SERVICE_PORT")
    ai_service_token: str = Field(
        default="dev-internal-service-token-change-me",
        min_length=8,
        alias="AI_SERVICE_TOKEN",
    )
    llm_provider: str = Field(default="mock", alias="LLM_PROVIDER")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
