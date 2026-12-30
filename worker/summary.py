"""Checks the written notes. A sentence with a number that is not in the input is removed."""

from __future__ import annotations

import re
from typing import Any

from .protocol import clean_text

_NUMBER = re.compile(r"(?<![\w.])[#-]?\d+(?:\.\d+)?|(?<![\w.])\.\d+")
# fmt: off
_WORDS = {
    "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
}
# fmt: on
_WORD = re.compile(rf"\b({'|'.join(_WORDS)}|thirty|forty|fifty|dozen|half)\b", re.IGNORECASE)
_SENTENCE = re.compile(r"(?<=[.!?])\s+")


def _normal(text: str) -> float:
    return float(text.lstrip("#"))


def allowed_numbers(facts: Any) -> tuple[set[float], set[float]]:
    """Every number in the facts, and the jersey numbers, which only count when written with a #."""
    numbers: set[float] = set()
    jerseys: set[float] = set()

    def visit(value: Any) -> None:
        if isinstance(value, dict):
            for item in value.values():
                visit(item)
        elif isinstance(value, list):
            for item in value:
                visit(item)
        elif isinstance(value, bool) or value is None:
            return
        elif isinstance(value, int | float):
            numbers.add(float(value))
        elif isinstance(value, str):
            for match in _NUMBER.findall(value):
                (jerseys if match.startswith("#") else numbers).add(_normal(match))

    visit(facts)
    return numbers, jerseys


def is_supported(text: str, numbers: set[float], jerseys: set[float]) -> bool:
    # In "25-20" the hyphen joins two scores. It is not a minus sign.
    text = re.sub(r"(?<=\d)\s*[-\u2013\u2014]\s*(?=\d)", " ", text)
    for match in _NUMBER.finditer(text):
        token = match.group()
        rest = text[match.end() :]
        # Percentages are never in the input, so any percentage was worked out by the model.
        if re.match(r"\s*(%|percent)", rest, re.IGNORECASE):
            return False
        if _normal(token) not in (jerseys if token.startswith("#") else numbers):
            return False
    for match in _WORD.finditer(text):
        value = _WORDS.get(match.group().lower())
        if value is None or float(value) not in numbers:
            return False
    return True


def check_summary(raw: dict[str, Any], facts: Any) -> dict[str, Any] | None:
    """The tactical_summary object, or None when nothing usable is left."""
    numbers, jerseys = allowed_numbers(facts)

    def text(value: Any, limit: int) -> str:
        if not isinstance(value, str):
            return ""
        sentences = _SENTENCE.split(" ".join(value.split()))
        return clean_text(" ".join(s for s in sentences if is_supported(s, numbers, jerseys)), limit)

    def lines(value: Any) -> list[str]:
        items = value if isinstance(value, list) else []
        return [line for line in (text(item, 400) for item in items[:5]) if line]

    summary = {
        "headline": text(raw.get("headline"), 300),
        "team_a_strengths": lines(raw.get("team_a_strengths")),
        "team_b_strengths": lines(raw.get("team_b_strengths")),
        "key_adjustments": lines(raw.get("key_adjustments")),
        "match_notes": text(raw.get("match_notes"), 1500),
    }
    if not summary["headline"]:
        first = _SENTENCE.split(summary["match_notes"])[0]
        summary["headline"] = clean_text(first, 300)
    return summary if summary["headline"] else None
