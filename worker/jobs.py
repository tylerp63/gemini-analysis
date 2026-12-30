"""Runs one dispatched job from start to final callback. Everything outside is passed in for testing."""

from __future__ import annotations

import logging
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .callbacks import CallbackRejected, Callbacks
from .config import AnalysisSettings, default_cost_cap
from .errors import JobCancelled, WorkerError
from .gemini import FILE_LIMIT_BYTES, Gemini, Media
from .media import cut_highlights, make_analysis_copy, make_playback, probe
from .pipeline import Checkpoint, analyze
from .pricing import Budget
from .protocol import AnalysisDispatch, HighlightDispatch, UploadSource
from .storage import Storage
from .timeline import Segment

log = logging.getLogger("spf.jobs")

GeminiFactory = Callable[[Budget, threading.Event], Gemini]
Outcome = tuple[dict[str, Any], dict[str, Any], float]


def run_job(callbacks: Callbacks, job_id: str, work: Callable[[], Outcome]) -> str:
    """Runs `work` with a heartbeat and sends exactly one final result.

    Only Exception is caught: Modal stops a container with a BaseException and then restarts the job on
    another machine, and that must not be reported as a failure.
    """
    failure: WorkerError
    try:
        callbacks.start()
        if callbacks.cancelled.is_set():
            raise JobCancelled
        result, usage, cost = work()
        # The heartbeat runs on while the result is delivered, then stops before anything else is said.
        callbacks.progress("finishing", 98)
        callbacks.stop()
        applied = callbacks.completed(result, usage, cost)
        log.info("job=%s completed applied=%s cost=%.4f", job_id, applied, cost)
        return "completed" if applied else "ignored"
    except JobCancelled:
        callbacks.stop()
        log.info("job=%s cancelled", job_id)
        return "cancelled"
    except WorkerError as error:
        failure = error
        log.error("job=%s failed code=%s detail=%s", job_id, error.code, error.detail)
    except CallbackRejected as error:
        failure = WorkerError("INTERNAL", f"result rejected: {error}")
        log.error("job=%s result rejected: %s", job_id, error)
    except Exception as error:
        failure = WorkerError("INTERNAL", type(error).__name__)
        log.exception("job=%s crashed", job_id)
    callbacks.stop()
    try:
        callbacks.failed(failure)
    except Exception as error:
        # The web app fails and refunds jobs that stop sending heartbeats.
        log.error("job=%s failure not delivered: %s", job_id, error)
    return "failed"


def _window_tags(job: AnalysisDispatch, source_duration: float | None) -> dict[str, str]:
    tags = {"window-start": f"{job.window.start:.3f}", "window-end": f"{job.window.end:.3f}"}
    if source_duration is not None:
        tags["source-duration"] = f"{source_duration:.3f}"
    return tags


def _prepare_upload(
    job: AnalysisDispatch, storage: Storage, folder: Path, callbacks: Callbacks
) -> tuple[Path, float, float | None]:
    """The playback file on disk, its length, and the length of the original."""
    assert isinstance(job.source, UploadSource)
    playback = folder / "playback.mp4"
    stored = storage.metadata(job.playback_key)
    if stored is not None and _window_tags(job, None).items() <= stored.items():
        # An earlier attempt already made it.
        storage.download(job.playback_key, playback)
        original = stored.get("source-duration")
        return playback, float(probe(playback).duration or 0), float(original) if original else None

    source = folder / "source"
    storage.download(job.source.key, source)
    callbacks.progress("preparing", 5)
    info = probe(source)
    length = make_playback(
        source,
        playback,
        info,
        job.window.start,
        job.window.end,
        on_progress=lambda fraction: callbacks.progress("preparing", 5 + 9 * fraction),
        cancelled=callbacks.cancelled,
    )
    source.unlink()
    storage.upload(playback, job.playback_key, _window_tags(job, info.duration))
    return playback, length, info.duration


def run_analysis(
    job: AnalysisDispatch,
    callbacks: Callbacks,
    settings_factory: Callable[[], AnalysisSettings],
    gemini_factory: GeminiFactory,
    storage_factory: Callable[[], Storage],
    checkpoint: Checkpoint | None = None,
) -> str:
    job_id = str(job.job_id)
    is_upload = isinstance(job.source, UploadSource)
    storage: Storage | None = None

    def work() -> Outcome:
        nonlocal storage
        # Read inside the job, so that a bad setting is reported and refunded.
        settings = settings_factory()
        cap = settings.max_cost_usd or default_cost_cap(job.window.end - job.window.start)
        budget = Budget(settings.model, cap)
        gemini = gemini_factory(budget, callbacks.cancelled)
        files: list[str] = []
        callbacks.progress("preparing", 1)
        with tempfile.TemporaryDirectory(prefix="spf-") as name:
            folder = Path(name)
            try:
                if isinstance(job.source, UploadSource):
                    storage = storage_factory()
                    playback, length, duration = _prepare_upload(job, storage, folder, callbacks)
                    # The playback file starts at the window, so media second 0 is window.start.
                    offset, window = job.window.start, Segment(0.0, length)
                    copy = make_analysis_copy(
                        playback,
                        folder / "analysis.mp4",
                        length,
                        FILE_LIMIT_BYTES - 50_000_000,
                        cancelled=callbacks.cancelled,
                    )
                    callbacks.progress("preparing", 16)
                    media = gemini.upload(copy, files.append)
                    playback_key: str | None = job.playback_key
                else:
                    offset, window = 0.0, Segment(job.window.start, job.window.end)
                    media = Media(uri=job.source.url, is_youtube=True)
                    duration, playback_key = None, None
                analysis = analyze(gemini, media, window, job.hints, settings, callbacks.progress, checkpoint)
            finally:
                for file in files:
                    gemini.delete(file)
        result = analysis.result(offset=offset, duration=duration, playback_key=playback_key)
        return result, budget.usage(), budget.cost_usd

    outcome = run_job(callbacks, job_id, work)
    if outcome == "completed" and is_upload and storage is not None:
        # Only now is the original no longer needed: a failed analysis can be tried again from it.
        assert isinstance(job.source, UploadSource)
        if job.source.key != job.playback_key:
            try:
                storage.delete(job.source.key)
            except WorkerError as error:
                log.error("job=%s original not deleted: %s", job_id, error.detail)
    return outcome


def run_highlight(
    job: HighlightDispatch, callbacks: Callbacks, storage_factory: Callable[[], Storage]
) -> str:
    def work() -> Outcome:
        storage = storage_factory()
        with tempfile.TemporaryDirectory(prefix="spf-") as name:
            playback, output = Path(name) / "playback.mp4", Path(name) / "highlight.mp4"
            callbacks.progress("preparing", 5)
            storage.download(job.playback_key, playback)
            cut_highlights(
                playback,
                output,
                [(clip.start, clip.end) for clip in job.clips],
                on_progress=lambda fraction: callbacks.progress("preparing", 20 + 65 * fraction),
                cancelled=callbacks.cancelled,
            )
            callbacks.progress("finishing", 90)
            storage.upload(output, job.output_key, {})
        return {"output_key": job.output_key}, {}, 0.0

    return run_job(callbacks, str(job.job_id), work)
