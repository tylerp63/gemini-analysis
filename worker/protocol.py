"""Dispatch parsing and callback payloads. Mirrors the worker section of src/lib/contracts.ts."""

from __future__ import annotations

import json
import re
from typing import Annotated, Any, Literal
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    model_validator,
)

from .errors import WorkerError

MAX_WINDOW_SECONDS = 150 * 60
MIN_WINDOW_SECONDS = 10
MAX_CLIPS = 40
MAX_CLIP_TOTAL_SECONDS = 600
MAX_EVENTS = 10_000
CALLBACK_MAX_BYTES = 4_000_000
DISPATCH_MAX_BYTES = 256_000

TEAMS = ("team_a", "team_b")
TeamId = Literal["team_a", "team_b"]


def other_team(team: str) -> str:
    return "team_b" if team == "team_a" else "team_a"


def _safe_key(value: str) -> str:
    if value.startswith("/") or "\\" in value or any(p in ("", ".", "..") for p in value.split("/")):
        raise ValueError("not a plain object key")
    return value


def _http_url(value: str) -> str:
    parts = urlsplit(value)
    local = parts.hostname in ("localhost", "127.0.0.1", "::1")
    if not parts.hostname or not (parts.scheme == "https" or (parts.scheme == "http" and local)):
        raise ValueError("must be an https URL")
    return value


_YOUTUBE_ID = re.compile(r"[A-Za-z0-9_-]{11}")


def youtube_id(value: str) -> str | None:
    """The video id from a youtube.com or youtu.be link, or None."""
    parts = urlsplit(value.strip())
    if parts.scheme not in ("http", "https"):
        return None
    host = re.sub(r"^(www|m|music)\.", "", (parts.hostname or "").lower())
    path = parts.path.split("/")[1:]
    candidate: str | None = None
    if host == "youtu.be":
        candidate = path[0] if path else None
    elif host in ("youtube.com", "youtube-nocookie.com") and path:
        if path[0] == "watch":
            candidate = parse_qs(parts.query).get("v", [None])[0]
        elif path[0] in ("embed", "live", "shorts", "v") and len(path) > 1:
            candidate = path[1]
    return candidate if candidate and _YOUTUBE_ID.fullmatch(candidate) else None


def _youtube_url(value: str) -> str:
    video = youtube_id(value)
    if not video:
        raise ValueError("not a YouTube video link")
    return f"https://www.youtube.com/watch?v={video}"


ObjectKey = Annotated[str, Field(min_length=1, max_length=1024), AfterValidator(_safe_key)]
CallbackUrl = Annotated[str, Field(max_length=2048), AfterValidator(_http_url)]
Seconds = Annotated[float, Field(ge=0, le=86_400, allow_inf_nan=False)]


class _Model(BaseModel):
    model_config = ConfigDict(frozen=True)


class YouTubeSource(_Model):
    type: Literal["youtube"]
    url: Annotated[str, Field(max_length=2048), AfterValidator(_youtube_url)]


class UploadSource(_Model):
    type: Literal["upload"]
    key: ObjectKey


class Window(_Model):
    start: Seconds
    end: Seconds

    @model_validator(mode="after")
    def _length(self) -> Window:
        length = self.end - self.start
        if length < MIN_WINDOW_SECONDS or length > MAX_WINDOW_SECONDS:
            raise ValueError("window length is out of range")
        return self


class TeamHint(_Model):
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    jersey_color: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] | None = None


class Hints(_Model):
    team_a: TeamHint | None = None
    team_b: TeamHint | None = None


class AnalysisDispatch(_Model):
    job_id: UUID
    kind: Literal["analysis"]
    callback_url: CallbackUrl
    source: Annotated[YouTubeSource | UploadSource, Field(discriminator="type")]
    window: Window
    hints: Hints = Hints()
    playback_key: ObjectKey


class Clip(_Model):
    """Seconds in the playback file, not on the source timeline."""

    start: Seconds
    end: Seconds
    label: str = ""

    @model_validator(mode="after")
    def _order(self) -> Clip:
        if self.end <= self.start:
            raise ValueError("a clip must end after it starts")
        return self


class HighlightDispatch(_Model):
    job_id: UUID
    kind: Literal["highlight"]
    callback_url: CallbackUrl
    playback_key: ObjectKey
    output_key: ObjectKey
    clips: Annotated[list[Clip], Field(min_length=1, max_length=MAX_CLIPS)]

    @model_validator(mode="after")
    def _total(self) -> HighlightDispatch:
        if sum(c.end - c.start for c in self.clips) > MAX_CLIP_TOTAL_SECONDS + 0.5:
            raise ValueError("clips are too long in total")
        if self.output_key == self.playback_key:
            raise ValueError("the output would replace the playback file")
        return self


Dispatch = AnalysisDispatch | HighlightDispatch
_dispatch: TypeAdapter[Dispatch] = TypeAdapter(Annotated[Dispatch, Field(discriminator="kind")])


def parse_dispatch(data: bytes | str | dict[str, Any]) -> Dispatch:
    """Raises pydantic.ValidationError when the job is malformed."""
    if isinstance(data, dict):
        return _dispatch.validate_python(data)
    return _dispatch.validate_json(data)


def clean_text(value: Any, limit: int) -> str:
    """One line of text, at most `limit` UTF-16 units, which is how JavaScript counts length."""
    text = " ".join(str(value if value is not None else "").split())
    text = "".join(ch for ch in text if ch.isprintable())
    encoded = text.encode("utf-16-le", "ignore")
    if len(encoded) > limit * 2:
        text = encoded[: limit * 2].decode("utf-16-le", "ignore")
    return text.strip()


def encode_callback(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def fit_completed(payload: dict[str, Any], max_bytes: int = CALLBACK_MAX_BYTES) -> bytes:
    """Encodes a finished analysis. Shortens descriptions, never events, when the body is too large."""
    body = encode_callback(payload)
    for limit in (120, 40, 0):
        if len(body) <= max_bytes:
            return body
        result = payload["result"]
        events = [
            {**event, "description": clean_text(event["description"], limit) if limit else ""}
            for event in result.get("events", [])
        ]
        payload = {**payload, "result": {**result, "events": events}}
        body = encode_callback(payload)
    if len(body) > max_bytes:
        raise WorkerError("INTERNAL", f"result is {len(body)} bytes")
    return body
