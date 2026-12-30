"""Turns model output into checked values. Nothing here trusts the model to follow the schema."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field, replace
from typing import Any

from .prompts import ACTIONS, RESULTS_BY_ACTION
from .protocol import TEAMS, Hints, clean_text
from .timeline import EDGE_TOLERANCE, Segment, clip_offset, in_segment, parse_timestamp

DOUBTFUL = 0.5
"""Confidence ceiling for a contact the pipeline had to change. Below the app's review threshold of 0.6."""


class BadOutput(Exception):
    """The model's answer could not be used."""


@dataclass(frozen=True)
class Contact:
    t: float
    team: str
    action: str
    result: str
    player: str | None = None
    zone_from: int | None = None
    zone_to: int | None = None
    description: str = ""
    confidence: float | None = None

    def doubted(self, **changes: Any) -> Contact:
        confidence = DOUBTFUL if self.confidence is None else min(self.confidence, DOUBTFUL)
        return replace(self, confidence=confidence, **changes)


@dataclass(frozen=True)
class Score:
    a: int
    b: int

    @property
    def total(self) -> int:
        return self.a + self.b


@dataclass(frozen=True)
class Rally:
    contacts: tuple[Contact, ...]
    winner: str | None = None
    before: Score | None = None
    after: Score | None = None
    first_of_set: bool = False
    set_shown: int | None = None
    cut_start: bool = False
    cut_end: bool = False
    segment: Segment = field(default=Segment(0, 0))

    @property
    def start(self) -> float:
        return self.contacts[0].t

    @property
    def end(self) -> float:
        return self.contacts[-1].t

    @property
    def serve(self) -> Contact | None:
        return next((c for c in self.contacts if c.action == "serve"), None)

    @property
    def confidence(self) -> float:
        known = [c.confidence for c in self.contacts if c.confidence is not None]
        return sum(known) / len(known) if known else 0.0


@dataclass(frozen=True)
class SetSpan:
    number: int | None
    start: float
    end: float


def load_json(text: str) -> dict[str, Any]:
    try:
        value = json.loads(text)
    except ValueError as error:
        raise BadOutput("the answer is not JSON") from error
    if not isinstance(value, dict):
        raise BadOutput("the answer is not an object")
    return value


_UNNAMED = {"", "unknown", "n/a", "na", "none", "null", "team", "player", "#", "?", "#?", "unclear"}
_NUMBER_FIRST = re.compile(r"(?:no\.?\s*|#\s*)?(\d{1,3})(?!\d)\s*[-,]?\s*(.*)", re.IGNORECASE)
_NUMBER_LATER = re.compile(r"#\s*(\d{1,3})(?!\d)")
_ROLE = re.compile(r"\b(OH|OPP|MB|S|L|DS)\b")


def parse_player(value: Any) -> str | None:
    """`#12 OH`, `#12`, or null. Names are dropped: they are personal data the report does not need."""
    if isinstance(value, bool) or value is None:
        return None
    text = clean_text(value, 60)
    if text.lower() in _UNNAMED:
        return None
    match = _NUMBER_FIRST.match(text) or _NUMBER_LATER.search(text)
    if not match:
        return None
    role = _ROLE.search(text[match.end(1) :].upper())
    return f"#{int(match.group(1))}" + (f" {role.group(1)}" if role else "")


def parse_int(value: Any, low: int, high: int) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or value != value:
        return None
    if value in (float("inf"), float("-inf")) or int(value) != value:
        return None
    return int(value) if low <= value <= high else None


def _confidence(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or not 0 <= value <= 1:
        return None
    return round(float(value), 3)


def _score(value: Any) -> Score | None:
    if not isinstance(value, dict):
        return None
    a, b = parse_int(value.get("team_a"), 0, 60), parse_int(value.get("team_b"), 0, 60)
    return Score(a, b) if a is not None and b is not None else None


def _contact(raw: Any) -> Contact | None:
    if not isinstance(raw, dict):
        return None
    t = parse_timestamp(raw.get("time"))
    team, action, result = raw.get("team"), raw.get("action"), raw.get("result")
    if t is None or team not in TEAMS or action not in ACTIONS:
        return None
    contact = Contact(
        t=t,
        team=team,
        action=action,
        result=result if isinstance(result, str) else "",
        player=parse_player(raw.get("player")),
        zone_from=parse_int(raw.get("zone_from"), 1, 6),
        zone_to=parse_int(raw.get("zone_to"), 1, 6),
        description=clean_text(raw.get("description"), 160),
        confidence=_confidence(raw.get("confidence")),
    )
    allowed = RESULTS_BY_ACTION[action]
    if contact.result not in allowed:
        contact = contact.doubted(result="error" if allowed == ("error",) else "in_play")
    return contact


def parse_tags(raw: dict[str, Any], segment: Segment) -> list[Rally]:
    """Rallies on the media timeline, in time order. Contacts outside the segment are dropped."""
    items = raw.get("rallies")
    if not isinstance(items, list):
        raise BadOutput("rallies is missing")
    parsed: list[tuple[dict[str, Any], list[Contact]]] = []
    for item in items:
        if isinstance(item, dict) and isinstance(item.get("contacts"), list):
            contacts = [c for c in map(_contact, item["contacts"]) if c]
            if contacts:
                parsed.append((item, contacts))
    if any(isinstance(i, dict) and i.get("contacts") for i in items) and not parsed:
        raise BadOutput("no contact was usable")

    times = [c.t for _, contacts in parsed for c in contacts]
    offset = clip_offset(times, segment, parse_timestamp(raw.get("first_frame_timestamp")))
    if times and not any(in_segment(t + offset, segment) for t in times):
        raise BadOutput("every timestamp is outside the clip")

    rallies: list[Rally] = []
    for item, contacts in parsed:
        placed = [
            replace(c, t=round(min(max(c.t + offset, segment.start), segment.end), 3))
            for c in contacts
            if in_segment(c.t + offset, segment)
        ]
        if not placed:
            continue
        placed.sort(key=lambda c: c.t)
        winner = item.get("point_winner")
        cut_end = item.get("ends_after_clip") is True
        rallies.append(
            Rally(
                contacts=tuple(placed),
                winner=winner if winner in TEAMS and not cut_end else None,
                before=_score(item.get("score_before")),
                after=None if cut_end else _score(item.get("score_after")),
                first_of_set=item.get("first_of_set") is True,
                set_shown=parse_int(item.get("set_number"), 1, 9),
                cut_start=item.get("starts_before_clip") is True,
                cut_end=cut_end,
                segment=segment,
            )
        )
    rallies.sort(key=lambda r: r.start)
    return rallies


_SIDES = ("near", "far", "left", "right")


def _team(raw: Any, hint: Any, fallback: str) -> dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    name = clean_text((hint and hint.name) or raw.get("name"), 80) or fallback
    color = clean_text(raw.get("jersey_color") or (hint and hint.jersey_color), 60) or "Unknown"
    code = clean_text(raw.get("short_code"), 6).upper()
    if not code:
        words = re.findall(r"[^\W_]+", name)
        code = ("".join(w[0] for w in words) if len(words) > 2 else "".join(words)[:3]).upper()[:4]
        if name == fallback:
            code = fallback[-1]
    side = raw.get("initial_court_side")
    return {
        "name": name,
        "short_code": clean_text(code, 6),
        "jersey_color": color,
        "initial_court_side": side if side in _SIDES else "unknown",
        "libero_jersey_color": clean_text(raw.get("libero_jersey_color"), 60) or None,
    }


@dataclass(frozen=True)
class Identity:
    title: str
    team_a: dict[str, Any]
    team_b: dict[str, Any]
    scoreboard: str | None
    sets: tuple[SetSpan, ...]
    is_volleyball: bool

    def for_prompt(self) -> dict[str, Any]:
        return {"team_a": self.team_a, "team_b": self.team_b, "scoreboard": self.scoreboard}

    def public_team(self, team: str) -> dict[str, str]:
        full = self.team_a if team == "team_a" else self.team_b
        keys = ("name", "short_code", "jersey_color", "initial_court_side")
        return {key: full[key] for key in keys}


def parse_identity(raw: dict[str, Any], segment: Segment, hints: Hints) -> Identity:
    if not isinstance(raw.get("is_volleyball"), bool):
        raise BadOutput("is_volleyball is missing")
    team_a = _team(raw.get("team_a"), hints.team_a, "Team A")
    team_b = _team(raw.get("team_b"), hints.team_b, "Team B")

    spans: list[SetSpan] = []
    for item in raw["sets"] if isinstance(raw.get("sets"), list) else []:
        if not isinstance(item, dict):
            continue
        start, end = parse_timestamp(item.get("start")), parse_timestamp(item.get("end"))
        if start is not None and end is not None and end > start:
            spans.append(SetSpan(parse_int(item.get("set_number"), 1, 9), start, end))
    offset = clip_offset(
        [t for s in spans for t in (s.start, s.end)],
        segment,
        parse_timestamp(raw.get("first_frame_timestamp")),
    )
    placed = [SetSpan(s.number, s.start + offset, s.end + offset) for s in spans]
    placed = [
        s for s in placed if s.end > segment.start - EDGE_TOLERANCE and s.start < segment.end + EDGE_TOLERANCE
    ]
    placed.sort(key=lambda s: s.start)
    # A hinted name replaces the model's, so a title built from the model's names could disagree with it.
    named = team_a["name"] != "Team A" or team_b["name"] != "Team B"
    title = f"{team_a['name']} vs. {team_b['name']}" if named else clean_text(raw.get("title"), 140)
    return Identity(
        title=clean_text(title, 140) or "Volleyball match",
        team_a=team_a,
        team_b=team_b,
        scoreboard=clean_text(raw.get("scoreboard"), 300) or None,
        sets=tuple(placed),
        is_volleyball=raw["is_volleyball"],
    )
