"""Compares models and settings on one clip against plays marked by a person.

    python -m worker.experiment run URL --start 10:00 --end 20:00 --out DIR \\
        --team-a NAME --team-a-color COLOR --team-b NAME --team-b-color COLOR
    python -m worker.experiment score DIR/answers.csv DIR

`run` calls the paid Gemini API once for each entry in RUNS. Each has its own hard cap. A finished run is
skipped, and the first failure stops the rest. It also writes an empty answers.csv.

A person fills in answers.csv while watching the clip, before seeing any AI output, or they may copy its
mistakes. One row per contact, in order: time (MM:SS on the full video), team (a or b), player (number, blank
if unreadable), action, result, and point_winner (a or b) on the last contact of each rally.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import eval as evaluation
from .prompts import ACTIONS, RESULTS_BY_ACTION
from .timeline import parse_timestamp

RUNS: dict[str, tuple[str, ...]] = {
    "neon": ("--model", "gemini-4-neon", "--max-usd", "2"),
    "flash": ("--model", "gemini-3.8-flash", "--max-usd", "1"),
    "flash-2fps": ("--model", "gemini-3.8-flash", "--fps", "2", "--max-usd", "1"),
    "flash-sound": ("--model", "gemini-3.8-flash", "--listen", "--max-usd", "1"),
}
COLUMNS = ("time", "team", "player", "action", "result", "point_winner")
TEAMS = {"a": "team_a", "b": "team_b", "team_a": "team_a", "team_b": "team_b"}
CONTACT_SECONDS = 2.0
"""Models answer in whole seconds and see about one frame a second, so an exact time cannot be asked for."""
POINT_SECONDS = 5.0


@dataclass(frozen=True)
class Contact:
    t: float
    team: str
    player: str | None
    action: str
    result: str


@dataclass(frozen=True)
class Point:
    t: float
    winner: str | None


@dataclass(frozen=True)
class Score:
    marked: int
    found: int
    extra: int
    numbered: int
    player_right: int
    player_blank: int
    result_right: int
    points: int
    points_right: int


def jersey(player: str | None) -> str | None:
    match = re.search(r"\d+", player or "")
    return str(int(match.group())) if match else None


def read_answers(path: Path) -> tuple[list[Contact], list[Point]]:
    contacts: list[Contact] = []
    points: list[Point] = []
    with path.open(newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        if missing := set(COLUMNS) - set(reader.fieldnames or ()):
            raise ValueError(f"missing columns: {', '.join(sorted(missing))}")
        for number, row in enumerate(reader, start=2):
            cell = {name: (row[name] or "").strip().lower() for name in COLUMNS}
            if not any(cell.values()):
                continue
            t = parse_timestamp(cell["time"])
            if t is None:
                raise ValueError(f"row {number}: {cell['time']!r} is not a time")
            if cell["team"] not in TEAMS:
                raise ValueError(f"row {number}: team must be a or b")
            if cell["action"] not in ACTIONS:
                raise ValueError(f"row {number}: unknown action {cell['action']!r}")
            if cell["result"] not in RESULTS_BY_ACTION[cell["action"]]:
                raise ValueError(f"row {number}: {cell['result']!r} is not a result of {cell['action']}")
            if cell["point_winner"] and cell["point_winner"] not in TEAMS:
                raise ValueError(f"row {number}: point_winner must be a, b or blank")
            contacts.append(
                Contact(t, TEAMS[cell["team"]], jersey(cell["player"]), cell["action"], cell["result"])
            )
            if cell["point_winner"]:
                points.append(Point(t, TEAMS[cell["point_winner"]]))
    if not contacts:
        raise ValueError("no plays are marked yet")
    return contacts, points


def read_run(body: dict[str, Any]) -> tuple[list[Contact], list[Point]]:
    contacts: list[Contact] = []
    rallies: dict[tuple[int, int], Point] = {}
    for event in body["result"]["events"]:
        contacts.append(
            Contact(event["t"], event["team"], jersey(event["player"]), event["action"], event["result"])
        )
        key = (event["set_number"], event["rally_number"])
        earlier = rallies.get(key)
        rallies[key] = Point(
            max(event["t"], earlier.t if earlier else 0.0),
            event["point_winner"] or (earlier.winner if earlier else None),
        )
    return contacts, list(rallies.values())


def pair[T: (Contact, Point)](
    marked: Sequence[T], tagged: Sequence[T], seconds: float, same: Callable[[T, T], bool]
) -> list[tuple[T, T]]:
    """Pairs each marked item with at most one tagged item, closest in time first."""
    near = sorted(
        (abs(m.t - g.t), i, j)
        for i, m in enumerate(marked)
        for j, g in enumerate(tagged)
        if abs(m.t - g.t) <= seconds and same(m, g)
    )
    used_marked: set[int] = set()
    used_tagged: set[int] = set()
    pairs = []
    for _, i, j in near:
        if i not in used_marked and j not in used_tagged:
            used_marked.add(i)
            used_tagged.add(j)
            pairs.append((marked[i], tagged[j]))
    return pairs


def score(
    answers: tuple[Sequence[Contact], Sequence[Point]], run: tuple[Sequence[Contact], Sequence[Point]]
) -> Score:
    pairs = pair(answers[0], run[0], CONTACT_SECONDS, lambda m, g: (m.team, m.action) == (g.team, g.action))
    numbered = [(m, g) for m, g in pairs if m.player]
    points = pair(answers[1], run[1], POINT_SECONDS, lambda m, g: True)
    return Score(
        marked=len(answers[0]),
        found=len(pairs),
        extra=len(run[0]) - len(pairs),
        numbered=len(numbered),
        player_right=sum(m.player == g.player for m, g in numbered),
        player_blank=sum(g.player is None for _, g in numbered),
        result_right=sum(m.result == g.result for m, g in pairs),
        points=len(answers[1]),
        points_right=sum(m.winner == g.winner for m, g in points),
    )


def _share(part: int, whole: int) -> str:
    return f"{part}/{whole} ({100 * part / whole:.0f}%)" if whole else "-"


def print_scores(rows: Sequence[tuple[str, Score, float]]) -> None:
    print("| Run | Plays found | Extra plays | Right player | Number left blank | Right result |", end="")
    print(" Right point winner | Cost |")
    print("|---|---|---|---|---|---|---|---|")
    for name, s, cost in rows:
        print(
            f"| {name} | {_share(s.found, s.marked)} | {s.extra} | {_share(s.player_right, s.numbered)}"
            f" | {s.player_blank} | {_share(s.result_right, s.found)} | {_share(s.points_right, s.points)}"
            f" | ${cost:.2f} |"
        )
    print(
        "\nPlayer and result count only plays that were found. One clip is too little to settle on a model."
    )


def run_all(arguments: Sequence[str], out: Path, base_url: str | None = None) -> int:
    out.mkdir(parents=True, exist_ok=True)
    answers = out / "answers.csv"
    if not answers.exists():
        answers.write_text(",".join(COLUMNS) + "\n", encoding="utf-8")
    for name, options in RUNS.items():
        target = out / f"{name}.json"
        if target.exists():
            print(f"{name}: already done")
            continue
        print(f"\n=== {name} ===", flush=True)
        if code := evaluation.main([*arguments, *options, "--json", str(target)], base_url=base_url):
            print(f"{name} failed, so the remaining runs were not started.", file=sys.stderr)
            return code
    return 0


def main(argv: Sequence[str] | None = None, base_url: str | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m worker.experiment", description=__doc__.split("\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="paid: other options go to worker.eval")
    run.add_argument("url")
    run.add_argument("--out", type=Path, required=True)
    scoring = commands.add_parser("score", help="free: compare finished runs with the marked plays")
    scoring.add_argument("answers", type=Path)
    scoring.add_argument("folder", type=Path)
    options, rest = parser.parse_known_args(argv)
    if options.command == "run":
        return run_all([options.url, *rest], options.out, base_url)
    if rest:
        parser.error(f"unknown options: {' '.join(rest)}")
    try:
        answers = read_answers(options.answers)
    except (OSError, ValueError) as error:
        print(f"{options.answers}: {error}", file=sys.stderr)
        return 2
    rows = []
    for name in RUNS:
        path = options.folder / f"{name}.json"
        if path.exists():
            body = json.loads(path.read_text(encoding="utf-8"))
            rows.append((name, score(answers, read_run(body)), body["cost_usd"]))
    if not rows:
        print("No finished runs in that folder.", file=sys.stderr)
        return 2
    print_scores(rows)
    return 0


if __name__ == "__main__":
    sys.exit(main())
