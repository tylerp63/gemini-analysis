"""The dispatch endpoint. Free of Modal imports: the job registry and spawner are passed in."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from .protocol import DISPATCH_MAX_BYTES, Dispatch, parse_dispatch
from .signing import SIGNATURE_HEADER, TIMESTAMP_HEADER, verify

log = logging.getLogger("spf.web")


def _error(status: int, code: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code}}, status_code=status)


async def _read_body(request: Request) -> bytes | None:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > DISPATCH_MAX_BYTES:
            return None
    return bytes(body)


def build_app(
    secret: Callable[[], str],
    claim: Callable[[str], Awaitable[bool]],
    release: Callable[[str], Awaitable[None]],
    spawn: Callable[[Dispatch], Awaitable[None]],
) -> FastAPI:
    """`claim` returns False when the job id was taken before, and must be atomic."""
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.post("/")
    async def dispatch(request: Request) -> JSONResponse:
        body = await _read_body(request)
        if body is None:
            return _error(413, "PAYLOAD_TOO_LARGE")
        headers = request.headers
        if not verify(secret(), headers.get(TIMESTAMP_HEADER), headers.get(SIGNATURE_HEADER), body):
            return _error(401, "INVALID_SIGNATURE")
        try:
            job = parse_dispatch(body)
        except ValidationError as error:
            fields = [".".join(map(str, e["loc"])) for e in error.errors(include_input=False)]
            log.warning("dispatch refused: %s", ", ".join(fields[:10]))
            return _error(400, "VALIDATION_FAILED")
        job_id = str(job.job_id)
        if not await claim(job_id):
            log.info("job=%s was dispatched before", job_id)
            return JSONResponse({"job_id": job_id, "duplicate": True}, status_code=202)
        try:
            await spawn(job)
        except Exception as error:
            log.error("job=%s could not be started: %s", job_id, type(error).__name__)
            await release(job_id)
            return _error(503, "SERVICE_UNAVAILABLE")
        return JSONResponse({"job_id": job_id, "duplicate": False}, status_code=202)

    return app
