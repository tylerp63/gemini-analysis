"""Gemini rates, token accounting and the spending cap.

Rates are Google's standard paid tier, read from the public price page on 2026-12-30. Check them again
before changing GEMINI_MODEL: a model without a rate here is refused, so cost is never reported wrong.
"""

from __future__ import annotations

import threading
from dataclasses import asdict, dataclass, field
from typing import Any

from .errors import WorkerError

MILLION = 1_000_000


@dataclass(frozen=True)
class Rate:
    """US dollars per million tokens. Output includes thinking."""

    input: float
    cached_input: float
    output: float


RATES: dict[str, Rate] = {
    "gemini-4-neon": Rate(input=3.00, cached_input=0.15, output=15.00),
    # The standard rate from 2027-01-01. Until then Google charges half, so earlier runs are over-reported.
    "gemini-3.8-flash": Rate(input=1.50, cached_input=0.15, output=7.50),
}

FRAME_TOKENS = 70
HIGH_FRAME_TOKENS = 280
AUDIO_TOKENS_PER_SECOND = 32


def rate_for(model: str) -> Rate:
    rate = RATES.get(model.removeprefix("models/"))
    if rate is None:
        raise WorkerError("INTERNAL", f"no price is set for model {model}")
    return rate


@dataclass(frozen=True)
class Tokens:
    """`input` includes `cached`. `output` excludes `thinking`."""

    input: int = 0
    cached: int = 0
    output: int = 0
    thinking: int = 0

    def __add__(self, other: Tokens) -> Tokens:
        return Tokens(
            self.input + other.input,
            self.cached + other.cached,
            self.output + other.output,
            self.thinking + other.thinking,
        )

    def cost(self, rate: Rate) -> float:
        cached = min(self.cached, self.input)
        return (
            (self.input - cached) * rate.input
            + cached * rate.cached_input
            + (self.output + self.thinking) * rate.output
        ) / MILLION


def estimate_video_tokens(seconds: float, fps: float, high_resolution: bool = False) -> int:
    frame = HIGH_FRAME_TOKENS if high_resolution else FRAME_TOKENS
    return int(seconds * (fps * frame + AUDIO_TOKENS_PER_SECOND)) + 1


class BudgetExceeded(WorkerError):
    def __init__(self, detail: str) -> None:
        super().__init__("INTERNAL", detail)


@dataclass
class Reservation:
    max_output_tokens: int
    amount: float


@dataclass
class Budget:
    """Tracks usage and refuses a request that could take the job past its cap.

    Before each request the worst case is reserved: estimated input plus every output token it may use. The
    output limit shrinks to fit what is left. A request that timed out may still be billed, so its whole
    reservation keeps counting against the cap even though it is not in the reported cost.
    """

    model: str
    cap_usd: float
    tokens: Tokens = field(default_factory=Tokens)
    requests: int = 0
    unconfirmed_usd: float = 0.0
    stages: dict[str, Tokens] = field(default_factory=dict)

    MIN_OUTPUT_TOKENS = 4096
    INPUT_MARGIN = 1.25

    def __post_init__(self) -> None:
        self.rate = rate_for(self.model)
        self._reserved = 0.0
        self._ready = threading.Condition()

    @property
    def cost_usd(self) -> float:
        return self.tokens.cost(self.rate)

    def _left(self) -> float:
        return self.cap_usd - self.cost_usd - self.unconfirmed_usd - self._reserved

    def reserve(self, input_tokens: int, max_output_tokens: int) -> Reservation:
        """Waits for running requests to settle if that could free enough money, else raises."""
        input_cost = input_tokens * self.INPUT_MARGIN * self.rate.input / MILLION
        need_tokens = min(self.MIN_OUTPUT_TOKENS, max_output_tokens)
        full_cost = input_cost + max_output_tokens * self.rate.output / MILLION
        with self._ready:
            while True:
                left = self._left()
                output = min(max_output_tokens, int((left - input_cost) * MILLION / self.rate.output))
                if output >= max_output_tokens or (self._reserved <= 1e-12 and output >= need_tokens):
                    amount = min(full_cost, input_cost + output * self.rate.output / MILLION)
                    self._reserved += amount
                    return Reservation(output, amount)
                if self._reserved <= 1e-12:
                    raise BudgetExceeded(
                        f"the next request could pass the ${self.cap_usd:.2f} cap "
                        f"(spent ${self.cost_usd:.4f}, unconfirmed ${self.unconfirmed_usd:.4f})"
                    )
                self._ready.wait()

    def settle(
        self,
        reservation: Reservation,
        tokens: Tokens | None,
        stage: str,
        *,
        maybe_billed: bool = False,
    ) -> None:
        with self._ready:
            self._reserved = max(0.0, self._reserved - reservation.amount)
            self.requests += 1
            if tokens is not None:
                self._count(tokens, stage)
            elif maybe_billed:
                self.unconfirmed_usd += reservation.amount
            self._ready.notify_all()

    def release(self, reservation: Reservation) -> None:
        """Gives back money for a request that was never sent."""
        with self._ready:
            self._reserved = max(0.0, self._reserved - reservation.amount)
            self._ready.notify_all()

    def restore(self, tokens: Tokens, stage: str, requests: int = 1) -> None:
        """Counts work already paid for by an earlier attempt at the same job."""
        with self._ready:
            self.requests += requests
            self._count(tokens, stage)

    def _count(self, tokens: Tokens, stage: str) -> None:
        self.tokens += tokens
        self.stages[stage] = self.stages.get(stage, Tokens()) + tokens

    def usage(self) -> dict[str, Any]:
        """The callback's usage object. See usageSchema in src/lib/contracts.ts."""
        return {
            "model": self.model,
            "requests": self.requests,
            "input_tokens": self.tokens.input,
            "cached_input_tokens": self.tokens.cached,
            "output_tokens": self.tokens.output,
            "thinking_tokens": self.tokens.thinking,
            "unconfirmed_cost_usd": round(self.unconfirmed_usd, 6),
            "stages": {name: asdict(tokens) for name, tokens in self.stages.items()},
        }
