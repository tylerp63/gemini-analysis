"""Failure codes shared with the web app. See WORKER_ERROR_CODES in src/lib/contracts.ts."""

from __future__ import annotations

from typing import Literal

ErrorCode = Literal[
    "VIDEO_UNAVAILABLE",
    "VIDEO_INVALID",
    "NOT_VOLLEYBALL",
    "WINDOW_INVALID",
    "AI_UNAVAILABLE",
    "INTERNAL",
]

SAFE_MESSAGES: dict[str, str] = {
    "VIDEO_UNAVAILABLE": "The video could not be opened. It must be public and still online.",
    "VIDEO_INVALID": "The file could not be read as a video.",
    "NOT_VOLLEYBALL": "No volleyball match was found in this part of the video.",
    "WINDOW_INVALID": "The start or end time is outside the video.",
    "AI_UNAVAILABLE": "The analysis service was not available.",
    "INTERNAL": "Something went wrong during the job.",
}


class WorkerError(Exception):
    """A failure with a code people may see. `detail` is for logs only and never leaves the worker."""

    def __init__(self, code: ErrorCode, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code: ErrorCode = code
        self.detail = detail

    @property
    def safe_message(self) -> str:
        return SAFE_MESSAGES[self.code]


class JobCancelled(Exception):
    """The web app no longer wants this job, for example because the match was deleted."""
