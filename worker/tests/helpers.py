"""Builders and stand-ins shared by the tests."""

from __future__ import annotations

import json
import shutil
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from worker.errors import WorkerError
from worker.parse import Contact, Rally, Score
from worker.timeline import Segment, format_timestamp

WIDE = Segment(0, 100_000)


def contact(t: float, team: str, action: str, result: str = "in_play", **extra: Any) -> Contact:
    return Contact(t=t, team=f"team_{team}", action=action, result=result, **{"confidence": 0.9, **extra})


def rally(
    t: float,
    winner: str | None,
    *,
    serve: str = "a",
    after: tuple[int, int] | None = None,
    before: tuple[int, int] | None = None,
    segment: Segment = WIDE,
    told: bool = True,
    **extra: Any,
) -> Rally:
    """A serve, a reception and a kill by the winner, ten seconds long. No winner means no kill."""
    other = "b" if serve == "a" else "a"
    contacts = [contact(t, serve, "serve"), contact(t + 2, other, "receive", "pass_2")]
    if winner:
        contacts.append(contact(t + 10, winner, "attack", "kill"))
    else:
        contacts.append(contact(t + 10, other, "attack"))
    return Rally(
        contacts=tuple(contacts),
        winner=f"team_{winner}" if winner and told else None,
        after=Score(*after) if after else None,
        before=Score(*before) if before else None,
        segment=segment,
        **extra,
    )


def play(
    winners: str, start: float = 100, *, gap: float = 30, board: bool = True, score: tuple[int, int] = (0, 0)
) -> list[Rally]:
    """One rally for each letter, with a correct scoreboard."""
    a, b = score
    rallies = []
    for i, winner in enumerate(winners):
        a, b = a + (winner == "a"), b + (winner == "b")
        rallies.append(rally(start + i * gap, winner, after=(a, b) if board else None))
    return rallies


def raw_contact(t: float, team: str, action: str, result: str, **extra: Any) -> dict[str, Any]:
    return {
        "time": format_timestamp(t),
        "team": f"team_{team}",
        "player": "#7 OH",
        "action": action,
        "result": result,
        "zone_from": 4,
        "zone_to": 1,
        "description": f"{action} {result}",
        "confidence": 0.9,
        **extra,
    }


def raw_rally(t: float, winner: str, **extra: Any) -> dict[str, Any]:
    return {
        "starts_before_clip": False,
        "first_of_set": False,
        "set_number": None,
        "score_before": None,
        "contacts": [
            raw_contact(t, "a", "serve", "in_play"),
            raw_contact(t + 2, "b", "receive", "pass_3"),
            raw_contact(t + 4, winner, "attack", "kill"),
        ],
        "point_winner": f"team_{winner}",
        "score_after": None,
        "ends_after_clip": False,
        **extra,
    }


def raw_identity(start: float = 0, **extra: Any) -> dict[str, Any]:
    team = {
        "name": None,
        "short_code": None,
        "jersey_color": "White",
        "libero_jersey_color": None,
        "initial_court_side": "near",
    }
    return {
        "is_volleyball": True,
        "title": "Match",
        "first_frame_timestamp": format_timestamp(start),
        "team_a": team,
        "team_b": {**team, "jersey_color": "Blue", "initial_court_side": "far"},
        "scoreboard": None,
        "sets": [],
        **extra,
    }


RAW_SUMMARY = {
    "headline": "Both teams traded kills.",
    "team_a_strengths": [],
    "team_b_strengths": [],
    "key_adjustments": [],
    "match_notes": "",
}


def reply(answer: Any, *, finish: str = "STOP", prompt: int = 1000, output: int = 200, thinking: int = 50):
    """A generateContent response body as the REST API sends it."""
    text = answer if isinstance(answer, str) else json.dumps(answer)
    return {
        "candidates": [
            {"content": {"role": "model", "parts": [{"text": text}]}, "finishReason": finish, "index": 0}
        ],
        "usageMetadata": {
            "promptTokenCount": prompt,
            "candidatesTokenCount": output,
            "thoughtsTokenCount": thinking,
            "totalTokenCount": prompt + output + thinking,
        },
    }


class FolderStorage:
    """Storage in a local folder."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.tags: dict[str, dict[str, str]] = {}
        self.log: list[tuple[str, str]] = []

    def put(self, key: str, source: Path) -> None:
        target = self.root / key
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(source, target)
        self.tags[key] = {}

    def metadata(self, key: str) -> dict[str, str] | None:
        return self.tags.get(key)

    def download(self, key: str, path: Path) -> None:
        self.log.append(("download", key))
        if key not in self.tags:
            raise WorkerError("VIDEO_UNAVAILABLE", "missing")
        shutil.copy(self.root / key, path)

    def upload(self, path: Path, key: str, metadata: Mapping[str, str]) -> None:
        self.log.append(("upload", key))
        self.put(key, path)
        self.tags[key] = dict(metadata)

    def delete(self, key: str) -> None:
        self.log.append(("delete", key))
        (self.root / key).unlink()
        del self.tags[key]
