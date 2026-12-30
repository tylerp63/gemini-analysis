"""Counts used for the written summary and the eval printout.

The web app computes every number people see in the report. These follow the same rules, so the notes do not
contradict it, but they are never sent as statistics.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from .merge import MatchContact
from .protocol import TEAMS, other_team


def score_by_set(match: Sequence[MatchContact]) -> list[dict[str, int]]:
    sets: dict[int, dict[str, int]] = {}
    for item in match:
        row = sets.setdefault(item.set_number, {"set": item.set_number, "team_a": 0, "team_b": 0})
        if item.point_winner:
            row[item.point_winner] += 1
    return [sets[number] for number in sorted(sets)]


def _empty() -> dict[str, int]:
    return dict.fromkeys(
        (
            "kills",
            "attack_errors",
            "attack_attempts",
            "aces",
            "service_errors",
            "serves",
            "assists",
            "stuff_blocks",
            "digs",
            "receptions",
            "perfect_passes",
            "reception_errors",
        ),
        0,
    )


def _count(row: dict[str, int], action: str, result: str) -> None:
    if action == "attack":
        row["attack_attempts"] += 1
        row["kills"] += result == "kill"
        row["attack_errors"] += result in ("error", "blocked")
    elif action == "serve":
        row["serves"] += 1
        row["aces"] += result == "ace"
        row["service_errors"] += result == "error"
    elif action == "set":
        row["assists"] += result == "assist"
    elif action == "block":
        row["stuff_blocks"] += result == "stuff_block"
    elif action == "dig":
        row["digs"] += result in ("dig_success", "in_play")
    elif action == "receive":
        row["receptions"] += 1
        row["perfect_passes"] += result == "pass_3"
        row["reception_errors"] += result == "error"


def _hitting(row: dict[str, int]) -> float | None:
    if not row["attack_attempts"]:
        return None
    return round((row["kills"] - row["attack_errors"]) / row["attack_attempts"], 3)


def summary_facts(
    match: Sequence[MatchContact], team_names: dict[str, str], full_length: bool | None = None
) -> dict[str, Any]:
    """Everything the summary may mention. Players are labelled by jersey number."""
    teams: dict[str, Any] = {}
    players: dict[tuple[str, str], dict[str, int]] = {}
    totals = {team: _empty() for team in TEAMS}
    serving = {team: {"served": 0, "won": 0} for team in TEAMS}
    rallies: dict[int, list[MatchContact]] = {}
    for item in match:
        contact = item.contact
        rallies.setdefault(item.rally_number, []).append(item)
        _count(totals[contact.team], contact.action, contact.result)
        if contact.player:
            key = (contact.team, contact.player.split()[0])
            _count(players.setdefault(key, _empty()), contact.action, contact.result)
    for items in rallies.values():
        serve = next((i.contact for i in items if i.contact.action == "serve"), None)
        winner = next((i.point_winner for i in items if i.point_winner), None)
        if serve and winner:
            serving[serve.team]["served"] += 1
            serving[serve.team]["won"] += winner == serve.team

    for team in TEAMS:
        row = totals[team]
        opponent = serving[other_team(team)]
        busiest = sorted(
            ((key[1], counts) for key, counts in players.items() if key[0] == team),
            key=lambda p: (-p[1]["kills"] - p[1]["aces"] - p[1]["stuff_blocks"], -p[1]["digs"], p[0]),
        )[:6]
        teams[team] = {
            "name": team_names[team],
            **row,
            "hitting_pct": _hitting(row),
            "points_won_on_own_serve": serving[team]["won"],
            "points_won_on_opponent_serve": opponent["served"] - opponent["won"],
            "players": [
                {"player": label, **{k: v for k, v in counts.items() if v}} for label, counts in busiest
            ],
        }
    facts: dict[str, Any] = {
        "sets": score_by_set(match),
        "rallies_tagged": len(rallies),
        "teams": teams,
    }
    if full_length is not None:
        facts["covers_whole_video"] = full_length
    return facts
