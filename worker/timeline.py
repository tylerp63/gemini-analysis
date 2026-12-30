"""Time handling: segment planning, timestamp parsing and offsets.

Three timelines exist, and only this module and the pipeline convert between them:
  source   the full original video. Every event reported to the web app uses it.
  media    what Gemini is given. The same as source for YouTube. For uploads it is the playback file, which
           is trimmed to start at window.start, so source = media + window.start.
  clip     the part of the media one request covers. Models sometimes answer in it by mistake.
"""

from __future__ import annotations

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass

SEGMENT_SECONDS = 480.0
OVERLAP_SECONDS = 20.0
MIN_SPLIT_SECONDS = 90.0
"""A truncated segment shorter than this is not split again."""
EDGE_TOLERANCE = 3.0


@dataclass(frozen=True, order=True)
class Segment:
    start: float
    end: float

    @property
    def length(self) -> float:
        return self.end - self.start


def plan_segments(
    start: float,
    end: float,
    length: float = SEGMENT_SECONDS,
    overlap: float = OVERLAP_SECONDS,
) -> list[Segment]:
    """Covers [start, end] with equal segments no longer than `length`, each overlapping the next."""
    if end <= start:
        raise ValueError("The window is empty.")
    if not 0 <= overlap < length:
        raise ValueError("The overlap must be shorter than a segment.")
    total = end - start
    count = max(1, math.ceil((total - overlap) / (length - overlap)))
    step = (total - overlap) / count
    starts = [start] + [float(round(start + i * step)) for i in range(1, count)]
    ends = [s + overlap for s in starts[1:]] + [end]
    return [Segment(s, e) for s, e in zip(starts, ends, strict=True)]


def split_segment(segment: Segment, overlap: float = OVERLAP_SECONDS) -> list[Segment] | None:
    """Halves a segment, keeping the overlap. None when it is already too short."""
    if segment.length < MIN_SPLIT_SECONDS:
        return None
    middle = round(segment.start + segment.length / 2)
    half = overlap / 2
    return [Segment(segment.start, middle + half), Segment(middle - half, segment.end)]


_PLAIN = re.compile(r"\d+(?:\.\d+)?\s*s?")
_CLOCK = re.compile(r"(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)")


def parse_timestamp(value: object) -> float | None:
    """Seconds from `MM:SS`, `H:MM:SS`, `75:30.5`, `90`, or `90s`. None when it is not a time."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value) if math.isfinite(value) and value >= 0 else None
    text = str(value or "").strip()
    if _PLAIN.fullmatch(text):
        return float(text.rstrip("s "))
    match = _CLOCK.fullmatch(text)
    if not match:
        return None
    hours, minutes, seconds = match.groups()
    return int(hours or 0) * 3600 + int(minutes) * 60 + float(seconds)


def format_timestamp(seconds: float) -> str:
    """`MM:SS`, with minutes running past 59 so a long video has one unambiguous format."""
    total = max(0, int(seconds + 0.5))
    return f"{total // 60:02d}:{total % 60:02d}"


def clip_offset(times: Sequence[float], segment: Segment, first_frame: float | None = None) -> float:
    """What to add to a model's timestamps to put them on the media timeline.

    The prompt asks for media times, but a model can answer relative to the clip it was given. The
    timestamp it reports for its first frame settles that. Without a usable one, the reading that places
    more contacts inside the segment wins, and a tie means the model did what it was asked.
    """
    if segment.start <= EDGE_TOLERANCE:
        return 0.0
    if times:
        absolute = sum(in_segment(t, segment) for t in times)
        relative = sum(in_segment(t + segment.start, segment) for t in times)
        if absolute != relative and min(absolute, relative) < 0.5 * max(absolute, relative):
            return segment.start if relative > absolute else 0.0
        if first_frame is None:
            return segment.start if relative > absolute else 0.0
    if first_frame is None:
        return 0.0
    return segment.start if abs(first_frame) < abs(first_frame - segment.start) else 0.0


def in_segment(t: float, segment: Segment) -> bool:
    return segment.start - EDGE_TOLERANCE <= t <= segment.end + EDGE_TOLERANCE


def offset_arg(seconds: float) -> str:
    """A Gemini video offset such as `480s` or `12.5s`."""
    return f"{seconds:.3f}".rstrip("0").rstrip(".") + "s"
