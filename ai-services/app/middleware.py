import hmac
import uuid
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp

PUBLIC_PROBE_PATHS = frozenset({"/health", "/ready", "/openapi.json", "/docs", "/redoc"})
CORRELATION_ID_HEADER = "x-correlation-id"
SERVICE_TOKEN_HEADER = "x-service-token"


class InternalAuthAndCorrelationMiddleware(BaseHTTPMiddleware):
    """Enforces X-Service-Token on protected internal endpoints and propagates correlation IDs."""

    def __init__(self, app: ASGIApp, expected_token: str) -> None:
        super().__init__(app)
        self._expected_token = expected_token

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        correlation_id = request.headers.get(CORRELATION_ID_HEADER) or str(uuid.uuid4())

        if request.url.path not in PUBLIC_PROBE_PATHS:
            provided_token = request.headers.get(SERVICE_TOKEN_HEADER, "")
            if not provided_token or not hmac.compare_digest(provided_token, self._expected_token):
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Invalid or missing internal service token"},
                    headers={CORRELATION_ID_HEADER: correlation_id},
                )

        response = await call_next(request)
        response.headers[CORRELATION_ID_HEADER] = correlation_id
        return response
