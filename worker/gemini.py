"""The Gemini client: one call path with a budget, retries and truncation detection."""

from __future__ import annotations

import logging
import random
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from google import genai
from google.genai import errors, types

from .errors import JobCancelled, WorkerError
from .parse import BadOutput, load_json
from .pricing import Budget, Tokens, estimate_video_tokens
from .timeline import Segment, offset_arg

log = logging.getLogger("spf.gemini")

DEFAULT_MODEL = "gemini-4-neon"
MAX_OUTPUT_TOKENS = 65_536
REQUEST_TIMEOUT_SECONDS = 900
MAX_ATTEMPTS = 5
TRANSIENT_CODES = frozenset({408, 409, 425, 429, 499, 500, 502, 503, 504, 529})
FILE_LIMIT_BYTES = 2_000_000_000
FILE_READY_TIMEOUT_SECONDS = 1200

TRUNCATED_REASONS = frozenset({types.FinishReason.MAX_TOKENS, types.FinishReason.CONTINUATION})


class Truncated(Exception):
    """The answer hit the output limit. Ask about a shorter clip."""


class WindowPastEnd(Exception):
    """The clip starts after the video ends."""


@dataclass(frozen=True)
class Media:
    """A video Gemini can read: a YouTube link or an uploaded file."""

    uri: str
    mime_type: str = "video/mp4"
    """Google refuses static processing without one, for YouTube links too."""
    is_youtube: bool = False


def _transport_error(error: Exception) -> bool:
    """Connection failures and timeouts from whichever HTTP library the SDK picked."""
    root = type(error).__module__.split(".")[0]
    return root in ("httpx", "httpx2", "httpcore", "httpcore2") or isinstance(
        error, ConnectionError | TimeoutError
    )


def _never_sent(error: Exception) -> bool:
    return type(error).__name__ in ("ConnectError", "ConnectTimeout", "PoolTimeout", "ProxyError")


def _retry_after(error: errors.APIError) -> float | None:
    """The wait Google asks for, from the Retry-After header or the RetryInfo detail."""
    headers = getattr(error.response, "headers", None)
    value = headers.get("retry-after") if headers else None
    if not value:
        found = re.search(r"['\"]retryDelay['\"]:\s*['\"](\d+(?:\.\d+)?)s", str(error.details))
        value = found.group(1) if found else None
    try:
        return min(120.0, max(0.0, float(value))) if value else None
    except ValueError:
        return None


def classify(error: errors.APIError, media: Media | None) -> Exception:
    """Maps a final API error to what the job should do."""
    message = str(error.message or "").lower()
    detail = f"api {error.code} {error.status}"
    if re.search(r"api[ _]key|credential|billing|consumer|suspended|service.*disabled", message):
        return WorkerError("AI_UNAVAILABLE", detail + " (key or project problem)")
    if error.code == 404 and "model" in message:
        return WorkerError("AI_UNAVAILABLE", detail + " (model not found)")
    if media is not None:
        if error.code == 400 and re.search(r"offset|past the (end|video)|duration", message):
            return WindowPastEnd(detail)
        if media.is_youtube and error.code in (400, 403, 404):
            return WorkerError("VIDEO_UNAVAILABLE", detail)
    if error.code in TRANSIENT_CODES or error.code == 403:
        return WorkerError("AI_UNAVAILABLE", detail)
    return WorkerError("INTERNAL", detail)


def read_tokens(response: types.GenerateContentResponse) -> Tokens | None:
    usage = response.usage_metadata
    if usage is None:
        return None
    return Tokens(
        input=(usage.prompt_token_count or 0) + (usage.tool_use_prompt_token_count or 0),
        cached=usage.cached_content_token_count or 0,
        output=usage.candidates_token_count or 0,
        thinking=usage.thoughts_token_count or 0,
    )


def answer_text(response: types.GenerateContentResponse) -> str:
    """The answer without thoughts. Raises when it is truncated, blocked or empty."""
    if response.prompt_feedback and response.prompt_feedback.block_reason:
        raise BadOutput(f"prompt blocked: {response.prompt_feedback.block_reason}")
    if not response.candidates:
        raise BadOutput("no candidate")
    candidate = response.candidates[0]
    if candidate.finish_reason in TRUNCATED_REASONS:
        raise Truncated
    if candidate.finish_reason not in (None, types.FinishReason.STOP):
        raise BadOutput(f"finish reason {candidate.finish_reason}")
    parts = (candidate.content.parts if candidate.content else None) or []
    text = "".join(part.text for part in parts if part.text and not part.thought).strip()
    if not text:
        raise BadOutput("empty answer")
    return text


class Gemini:
    def __init__(
        self,
        api_key: str,
        budget: Budget,
        *,
        base_url: str | None = None,
        cancelled: threading.Event | None = None,
        sleep: Callable[[float], None] | None = None,
        client: Any = None,
    ) -> None:
        if not api_key:
            raise WorkerError("INTERNAL", "GEMINI_API_KEY is not set")
        self.budget = budget
        self.model = budget.model
        self._cancelled = cancelled or threading.Event()
        self._sleep = sleep or self._wait
        # The key is passed explicitly: the SDK would otherwise prefer GOOGLE_API_KEY. It goes out in the
        # x-goog-api-key header, and the HTTP client honors HTTPS_PROXY and SSL_CERT_FILE, so a proxy may
        # replace a placeholder. Retries are done here so that each one is budgeted.
        self.client = client or genai.Client(
            vertexai=False,
            api_key=api_key,
            http_options=types.HttpOptions(
                base_url=base_url,
                timeout=REQUEST_TIMEOUT_SECONDS * 1000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )

    def _wait(self, seconds: float) -> None:
        if self._cancelled.wait(seconds):
            raise JobCancelled

    def _backoff(self, attempt: int, asked: float | None = None) -> None:
        delay = min(60.0, 2.0 * 2**attempt) * random.uniform(0.6, 1.4)
        self._sleep(max(delay, asked or 0.0))

    def generate(
        self,
        *,
        stage: str,
        system: str,
        prompt: str,
        schema: dict[str, Any],
        thinking: str,
        media: Media | None = None,
        clip: Segment | None = None,
        fps: float = 1.0,
        high_resolution: bool = False,
        max_output_tokens: int = MAX_OUTPUT_TOKENS,
        check: Callable[[dict[str, Any]], Any] = lambda value: value,
        stopped: Callable[[], bool] = lambda: False,
    ) -> Any:
        """Returns `check(answer)`. An answer `check` rejects with BadOutput is asked for once more.
        No request is sent once `stopped` returns True or the job is cancelled.

        Raises Truncated, WindowPastEnd, BadOutput, JobCancelled or WorkerError.
        """
        parts: list[types.Part] = []
        input_tokens = (len(system) + len(prompt) + len(str(schema))) // 3
        if media and clip:
            parts.append(
                types.Part(
                    file_data=types.FileData(file_uri=media.uri, mime_type=media.mime_type),
                    video_metadata=types.VideoMetadata(
                        start_offset=offset_arg(clip.start), end_offset=offset_arg(clip.end), fps=fps
                    ),
                    # Offsets and fps only work when the video is read statically.
                    media_processing=types.MediaProcessing.STATIC,
                )
            )
            input_tokens += estimate_video_tokens(clip.length, fps, high_resolution)
        parts.append(types.Part(text=prompt))

        bad_answers = 0
        for attempt in range(MAX_ATTEMPTS):
            if self._cancelled.is_set() or stopped():
                raise JobCancelled
            reservation = self.budget.reserve(input_tokens, max_output_tokens)
            # Reserving can wait for other requests, and one of those may have ended the job.
            if self._cancelled.is_set() or stopped():
                self.budget.release(reservation)
                raise JobCancelled
            tokens: Tokens | None = None
            maybe_billed = True
            started = time.monotonic()
            try:
                response = self.client.models.generate_content(
                    model=self.model,
                    contents=[types.Content(role="user", parts=parts)],
                    config=types.GenerateContentConfig(
                        system_instruction=system,
                        max_output_tokens=reservation.max_output_tokens,
                        response_mime_type="application/json",
                        response_json_schema=schema,
                        thinking_config=types.ThinkingConfig(
                            thinking_level=types.ThinkingLevel(thinking.upper())
                        ),
                        media_resolution=(
                            types.MediaResolution.MEDIA_RESOLUTION_HIGH if high_resolution else None
                        ),
                        automatic_continuation=False,
                    ),
                )
                tokens = read_tokens(response)
                return check(load_json(answer_text(response)))
            except BadOutput as error:
                bad_answers += 1
                log.warning("stage=%s unusable answer: %s", stage, error)
                if bad_answers >= 2 or attempt == MAX_ATTEMPTS - 1:
                    raise
                retry_wait = None
            except errors.APIError as error:
                maybe_billed = error.code in (408, 499, 504)
                log.warning(
                    "stage=%s attempt=%d api error code=%s status=%s: %s",
                    stage,
                    attempt + 1,
                    error.code,
                    error.status,
                    # Google may quote the video address back. Logs hold no links.
                    re.sub(r"\S*(://|youtu)\S*", "[link]", str(error.message or ""))[:300],
                )
                if error.code not in TRANSIENT_CODES or attempt == MAX_ATTEMPTS - 1:
                    raise classify(error, media) from error
                retry_wait = _retry_after(error)
            except Exception as error:
                if not _transport_error(error):
                    raise
                maybe_billed = not _never_sent(error)
                log.warning("stage=%s attempt=%d %s", stage, attempt + 1, type(error).__name__)
                if attempt == MAX_ATTEMPTS - 1:
                    raise WorkerError("AI_UNAVAILABLE", type(error).__name__) from error
                retry_wait = None
            finally:
                log.info("stage=%s seconds=%.1f tokens=%s", stage, time.monotonic() - started, tokens)
                self.budget.settle(reservation, tokens, stage, maybe_billed=maybe_billed)
            self._backoff(attempt, retry_wait)
        raise AssertionError("unreachable")

    # --- Files -----------------------------------------------------------------------------------------

    def upload(self, path: Path, on_name: Callable[[str], None] = lambda name: None) -> Media:
        """Uploads a video and waits until it is ready. Delete it afterwards with `delete`."""
        if path.stat().st_size > FILE_LIMIT_BYTES:
            raise WorkerError("INTERNAL", "the analysis copy is over the Files API limit")
        uploaded: types.File | None = None
        for attempt in range(MAX_ATTEMPTS):
            try:
                # A neutral display name, so nothing about the owner or match leaves this system.
                uploaded = self.client.files.upload(
                    file=str(path),
                    config=types.UploadFileConfig(mime_type="video/mp4", display_name="match"),
                )
                break
            except errors.APIError as error:
                if error.code not in TRANSIENT_CODES or attempt == MAX_ATTEMPTS - 1:
                    raise classify(error, None) from error
                self._backoff(attempt, _retry_after(error))
            except Exception as error:
                if not _transport_error(error):
                    raise
                if attempt == MAX_ATTEMPTS - 1:
                    raise WorkerError("AI_UNAVAILABLE", "file upload failed") from error
                self._backoff(attempt)
        if uploaded is None or not uploaded.name:
            raise WorkerError("AI_UNAVAILABLE", "the upload returned no file name")
        name = uploaded.name
        on_name(name)
        deadline = time.monotonic() + FILE_READY_TIMEOUT_SECONDS
        failures = 0
        while uploaded.state != types.FileState.ACTIVE:
            if uploaded.state == types.FileState.FAILED:
                raise WorkerError("VIDEO_INVALID", "Gemini could not process the file")
            if time.monotonic() > deadline:
                raise WorkerError("AI_UNAVAILABLE", "the file was not ready in time")
            self._sleep(5.0)
            try:
                uploaded = self.client.files.get(name=name)
                failures = 0
            except Exception as error:
                transient = _transport_error(error) or (
                    isinstance(error, errors.APIError) and error.code in TRANSIENT_CODES
                )
                failures += 1
                if not transient or failures >= MAX_ATTEMPTS:
                    raise WorkerError("AI_UNAVAILABLE", "could not check the file") from error
        if not uploaded.uri:
            raise WorkerError("AI_UNAVAILABLE", "the file has no address")
        return Media(uri=uploaded.uri, mime_type=uploaded.mime_type or "video/mp4")

    def delete(self, name: str) -> None:
        """Google deletes files after 48 hours anyway, so a failure here is only logged."""
        for attempt in range(3):
            try:
                self.client.files.delete(name=name)
                return
            except Exception as error:
                log.warning("could not delete a Gemini file: %s", type(error).__name__)
                if attempt < 2:
                    time.sleep(1 + attempt)
