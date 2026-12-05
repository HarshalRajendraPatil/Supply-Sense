from fastapi import FastAPI

from app.config import Settings, get_settings
from app.middleware import InternalAuthAndCorrelationMiddleware
from app.routers.health import router as health_router
from common.logging.config import configure_logging


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved_settings = settings or get_settings()
    configure_logging(resolved_settings.log_level)

    application = FastAPI(
        title="SupplySense AI Services",
        description="Private internal AI/ML inference API called by NestJS BullMQ workers",
        version=resolved_settings.service_version,
    )

    application.add_middleware(
        InternalAuthAndCorrelationMiddleware,
        expected_token=resolved_settings.ai_service_token,
    )
    if settings is not None:
        application.dependency_overrides[get_settings] = lambda: resolved_settings
    application.include_router(health_router)
    return application


app = create_app()
