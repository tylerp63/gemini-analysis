"""The analysis itself: identify, tag, merge, summarize. No Modal, storage or callback code."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Sequence
from concurrent.futures import FIRST_EXCEPTION, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from typing import Any, Protocol

from .config import AnalysisSettings
from .errors import JobCancelled, WorkerError
from .gemini import Media, Truncated, WindowPastEnd
from .merge import MatchContact, build_match
from .parse import BadOutput, Identity, Rally, parse_identity, parse_tags
from .pricing import Budget, BudgetExceeded, Tokens
from .prompts import (
    IDENTIFY_SCHEMA,
    IDENTIFY_SYSTEM,
    SUMMARY_SCHEMA,
    SUMMARY_SYSTEM,
    TAG_SCHEMA,
    TAG_SYSTEM,
    identify_prompt,
    summary_prompt,
    tag_prompt,
)
from .protocol import MAX_EVENTS, Hints
from .summary import check_summary
from .timeline import Segment, plan_segments, split_segment
from .totals import summary_facts

log = logging.getLogger("spf.pipeline")

IDENTIFY_FRAMES = 900
IDENTIFY_MIN_FPS = 0.1
Progress = Callable[[str, float], None]


class Model(Protocol):
    budget: Budget

    def generate(self, **request: Any) -> Any: ...


@dataclass
class State:
    """Finished steps, so a job restarted on another machine does not pay for them again."""

    identity: Identity | None = None
    segments: dict[tuple[float, float], list[list[Rally]]] = field(default_factory=dict)
    stages: dict[str, Tokens] = field(default_factory=dict)
    requests: int = 0


class Checkpoint:
    """Keeps State in memory. `save` is called with the whole state after each paid step."""

    def __init__(
        self, state: State | None = None, save: Callable[[State], None] = lambda state: None
    ) -> None:
        self.state = state or State()
        self._save = save
        self._lock = threading.Lock()

    def restore(self, budget: Budget) -> None:
        for index, (stage, tokens) in enumerate(self.state.stages.items()):
            budget.restore(tokens, stage, requests=self.state.requests if index == 0 else 0)

    def record(self, budget: Budget, change: Callable[[State], None]) -> None:
        with self._lock:
            change(self.state)
            self.state.stages = dict(budget.stages)
            self.state.requests = budget.requests
            try:
                self._save(self.state)
            except Exception as error:
                # Only a restart would need it, so the job goes on.
                log.warning("checkpoint not saved: %s", type(error).__name__)


@dataclass(frozen=True)
class Analysis:
    identity: Identity
    match: list[MatchContact]
    summary: dict[str, Any] | None

    def result(self, *, offset: float, duration: float | None, playback_key: str | None) -> dict[str, Any]:
        """The callback result. `offset` moves media times to the source timeline, here and only here."""
        return {
            "title": self.identity.title,
            "team_a": self.identity.public_team("team_a"),
            "team_b": self.identity.public_team("team_b"),
            "tactical_summary": self.summary,
            "events": [
                {
                    "set_number": item.set_number,
                    "rally_number": item.rally_number,
                    "seq": item.seq,
                    "t": round(item.contact.t + offset, 3),
                    "team": item.contact.team,
                    "player": item.contact.player,
                    "action": item.contact.action,
                    "result": item.contact.result,
                    "point_winner": item.point_winner,
                    "zone_from": item.contact.zone_from,
                    "zone_to": item.contact.zone_to,
                    "description": item.contact.description,
                    "confidence": item.contact.confidence,
                }
                for item in self.match
            ],
            "duration_seconds": round(duration, 3) if duration is not None else None,
            "playback_key": playback_key,
        }


def identify(
    model: Model, media: Media, window: Segment, hints: Hints, settings: AnalysisSettings
) -> Identity:
    try:
        return model.generate(
            stage="identify",
            system=IDENTIFY_SYSTEM,
            prompt=identify_prompt(window, hints),
            schema=IDENTIFY_SCHEMA,
            thinking="medium",
            media=media,
            clip=window,
            fps=round(min(1.0, max(IDENTIFY_MIN_FPS, IDENTIFY_FRAMES / window.length)), 3),
            high_resolution=settings.high_resolution,
            max_output_tokens=16_384,
            check=lambda raw: parse_identity(raw, window, hints),
        )
    except WindowPastEnd as error:
        raise WorkerError("WINDOW_INVALID", str(error)) from error
    except (Truncated, BadOutput) as error:
        raise WorkerError("AI_UNAVAILABLE", f"identify: {error or 'truncated'}") from error


def tag_segment(
    model: Model,
    media: Media,
    segment: Segment,
    identity: Identity,
    settings: AnalysisSettings,
    stopped: Callable[[], bool],
) -> list[list[Rally]]:
    """Rallies for one segment. A truncated or unusable answer is asked for again in two halves.

    Returns one list for each request that succeeded, because the halves overlap and still need merging.
    """
    try:
        rallies = model.generate(
            stage="tag",
            system=TAG_SYSTEM,
            prompt=tag_prompt(segment, identity.for_prompt(), settings.listen),
            schema=TAG_SCHEMA,
            thinking=settings.thinking,
            media=media,
            clip=segment,
            fps=settings.fps,
            high_resolution=settings.high_resolution,
            check=lambda raw: parse_tags(raw, segment),
            stopped=stopped,
        )
        return [rallies]
    except (Truncated, BadOutput) as error:
        halves = split_segment(segment)
        log.warning("segment %.0f-%.0f %s", segment.start, segment.end, "split" if halves else "failed")
        if halves is None:
            raise WorkerError("AI_UNAVAILABLE", f"tag: {error or 'truncated'}") from error
    first = tag_segment(model, media, halves[0], identity, settings, stopped)
    try:
        return first + tag_segment(model, media, halves[1], identity, settings, stopped)
    except WindowPastEnd:
        return first


def tag_all(
    model: Model,
    media: Media,
    segments: Sequence[Segment],
    identity: Identity,
    settings: AnalysisSettings,
    checkpoint: Checkpoint,
    on_done: Callable[[int], None],
) -> list[list[Rally]]:
    """Tags segments a few at a time. The first failure stops the rest, so no more money is spent."""
    answers: dict[int, list[list[Rally]]] = {}
    past_end: list[int] = []
    failed = threading.Event()
    causes: list[BaseException] = []

    def work(index: int) -> None:
        segment = segments[index]
        key = (segment.start, segment.end)
        saved = checkpoint.state.segments.get(key)
        if saved is not None:
            answers[index] = saved
            return
        if failed.is_set():
            raise JobCancelled
        try:
            groups = tag_segment(model, media, segment, identity, settings, failed.is_set)
        except WindowPastEnd:
            past_end.append(index)
            return
        except BaseException as error:
            if not isinstance(error, JobCancelled):
                causes.append(error)
            failed.set()
            raise
        answers[index] = groups
        checkpoint.record(model.budget, lambda state: state.segments.__setitem__(key, groups))

    with ThreadPoolExecutor(max_workers=settings.parallel, thread_name_prefix="tag") as pool:
        pending: set[Future[None]] = {pool.submit(work, i) for i in range(len(segments))}
        try:
            while pending:
                done, pending = wait(pending, return_when=FIRST_EXCEPTION, timeout=5)
                errors = [e for e in (future.exception() for future in done) if e]
                if errors:
                    # A stopped neighbor reports JobCancelled, maybe first. Report the failure that caused it.
                    raise causes[0] if causes else errors[0]
                on_done(len(segments) - len(pending))
        except BaseException:
            failed.set()
            for future in pending:
                future.cancel()
            raise

    if past_end:
        if not answers:
            raise WorkerError("WINDOW_INVALID", "the window starts after the video ends")
        if min(past_end) < max(answers):
            raise WorkerError("AI_UNAVAILABLE", "part of the window could not be read")
    return [group for index in sorted(answers) for group in answers[index]]


def summarize(model: Model, match: Sequence[MatchContact], identity: Identity) -> dict[str, Any] | None:
    """The written notes, or None. The tagged match is worth keeping without them."""
    names = {"team_a": identity.team_a["name"], "team_b": identity.team_b["name"]}
    facts = summary_facts(match, names)
    try:
        return model.generate(
            stage="summarize",
            system=SUMMARY_SYSTEM,
            prompt=summary_prompt(facts),
            schema=SUMMARY_SCHEMA,
            thinking="low",
            max_output_tokens=8192,
            check=lambda raw: check_summary(raw, facts),
        )
    except (WorkerError, BudgetExceeded, Truncated, BadOutput) as error:
        log.warning("no summary: %s", error)
        return None


def analyze(
    model: Model,
    media: Media,
    window: Segment,
    hints: Hints,
    settings: AnalysisSettings,
    progress: Progress = lambda stage, percent: None,
    checkpoint: Checkpoint | None = None,
) -> Analysis:
    """Runs every step on the media timeline. `window` is the part of the media to analyze."""
    checkpoint = checkpoint or Checkpoint()
    checkpoint.restore(model.budget)

    progress("identifying", 20)
    identity = checkpoint.state.identity
    if identity is None:
        identity = identify(model, media, window, hints, settings)
        found = identity
        checkpoint.record(model.budget, lambda state: setattr(state, "identity", found))
    if not identity.is_volleyball:
        raise WorkerError("NOT_VOLLEYBALL", "the first pass saw no volleyball")

    progress("tagging", 28)
    segments = plan_segments(window.start, window.end)
    groups = tag_all(
        model,
        media,
        segments,
        identity,
        settings,
        checkpoint,
        lambda done: progress("tagging", 28 + 60 * done / len(segments)),
    )

    progress("merging", 89)
    match = build_match(groups, identity.sets)
    if not match:
        raise WorkerError("NOT_VOLLEYBALL", "no rally was found")
    if len(match) > MAX_EVENTS:
        raise WorkerError("INTERNAL", f"{len(match)} contacts is over the limit")

    progress("summarizing", 91)
    summary = summarize(model, match, identity)
    return Analysis(identity=identity, match=match, summary=summary)
