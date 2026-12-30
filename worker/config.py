"""Settings from the environment. Read at run time, so importing the worker needs no secrets."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass

from .errors import WorkerError
from .signing import MIN_SECRET_LENGTH

THINKING_LEVELS = ("low", "medium", "high", "xhigh")


def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name, "").strip()
    if not value:
        raise WorkerError("INTERNAL", f"{name} is not set")
    return value


def shared_secret(env: Mapping[str, str] = os.environ) -> str:
    secret = _required(env, "WORKER_SHARED_SECRET")
    if len(secret) < MIN_SECRET_LENGTH:
        raise WorkerError("INTERNAL", "WORKER_SHARED_SECRET is too short")
    return secret


def _float(env: Mapping[str, str], name: str, default: float, low: float, high: float) -> float:
    text = env.get(name, "").strip()
    if not text:
        return default
    try:
        value = float(text)
    except ValueError:
        value = float("nan")
    if not low <= value <= high:
        raise WorkerError("INTERNAL", f"{name} must be from {low} to {high}")
    return value


def default_cost_cap(window_seconds: float) -> float:
    """A safety stop far above the expected cost, so that a fault cannot spend without limit."""
    return 3.0 + 0.15 * window_seconds / 60


@dataclass(frozen=True)
class AnalysisSettings:
    model: str = "gemini-4-neon"
    fps: float = 1.0
    high_resolution: bool = False
    thinking: str = "high"
    parallel: int = 3
    max_cost_usd: float | None = None
    listen: bool = False
    """Tells the tagger how to use the sound. An experiment, so jobs cannot turn it on."""

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> AnalysisSettings:
        thinking = env.get("GEMINI_THINKING_LEVEL", "").strip().lower() or cls.thinking
        if thinking not in THINKING_LEVELS:
            raise WorkerError("INTERNAL", "GEMINI_THINKING_LEVEL is not a known level")
        cap = _float(env, "MAX_JOB_COST_USD", 0.0, 0.0, 1000.0)
        return cls(
            model=env.get("GEMINI_MODEL", "").strip() or cls.model,
            fps=_float(env, "GEMINI_FPS", cls.fps, 0.1, 24.0),
            high_resolution=env.get("GEMINI_HIGH_RESOLUTION", "").strip().lower() == "true",
            thinking=thinking,
            max_cost_usd=cap or None,
        )


def storage_from_env(env: Mapping[str, str] = os.environ):
    from .storage import R2Storage

    return R2Storage(
        account_id=_required(env, "R2_ACCOUNT_ID"),
        access_key=_required(env, "R2_ACCESS_KEY_ID"),
        secret_key=_required(env, "R2_SECRET_ACCESS_KEY"),
        bucket=_required(env, "R2_BUCKET"),
        # For a bucket with a jurisdiction, such as the EU.
        endpoint=env.get("R2_ENDPOINT", "").strip(),
    )
