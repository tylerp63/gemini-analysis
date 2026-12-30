"""Runs the real pipeline on a public YouTube video and prints what it found and what it cost.

    python -m worker.eval "https://www.youtube.com/watch?v=VIDEO_ID" --start 10:00 --end 20:00 --max-usd 2

This calls the paid Gemini API. --max-usd is a hard cap: every request reserves its worst case first, and the
run stops instead of passing the cap. GEMINI_API_KEY must be set. A placeholder works when an HTTPS proxy
replaces the x-goog-api-key header; HTTPS_PROXY and SSL_CERT_FILE are honored.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from collections.abc import Sequence
from itertools import groupby
from pathlib import Path

from .config import THINKING_LEVELS, AnalysisSettings
from .errors import WorkerError
from .gemini import DEFAULT_MODEL, Gemini, Media
from .pipeline import Analysis, analyze
from .pricing import Budget
from .protocol import MAX_WINDOW_SECONDS, MIN_WINDOW_SECONDS, Hints, TeamHint, youtube_id
from .timeline import Segment, format_timestamp, parse_timestamp
from .totals import score_by_set


def _time(text: str) -> float:
    value = parse_timestamp(text)
    if value is None:
        raise argparse.ArgumentTypeError(f"{text!r} is not a time. Use 90, 12:30 or 1:02:30.")
    return value


def _dollars(text: str) -> float:
    try:
        value = float(text)
    except ValueError:
        value = 0.0
    if not 0 < value <= 100:
        raise argparse.ArgumentTypeError("must be more than 0 and at most 100")
    return value


def _youtube(text: str) -> str:
    video = youtube_id(text)
    if not video:
        raise argparse.ArgumentTypeError("not a link to one YouTube video")
    return f"https://www.youtube.com/watch?v={video}"


def parse_arguments(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m worker.eval", description=__doc__.split("\n")[0])
    parser.add_argument("url", type=_youtube, help="a public YouTube video")
    parser.add_argument("--start", type=_time, default=0.0, help="start of the window (default 0:00)")
    parser.add_argument("--end", type=_time, required=True, help="end of the window")
    parser.add_argument("--max-usd", type=_dollars, required=True, help="hard spending cap in US dollars")
    parser.add_argument("--team-a", help="name of team A")
    parser.add_argument("--team-a-color", help="jersey color of team A")
    parser.add_argument("--team-b", help="name of team B")
    parser.add_argument("--team-b-color", help="jersey color of team B")
    parser.add_argument("--model", default=os.environ.get("GEMINI_MODEL") or DEFAULT_MODEL)
    parser.add_argument("--thinking", choices=THINKING_LEVELS, default=AnalysisSettings.thinking)
    parser.add_argument("--fps", type=float, default=AnalysisSettings.fps, help="frames per second (0.1-24)")
    parser.add_argument("--high-resolution", action="store_true", help="4 times the tokens per frame")
    parser.add_argument("--listen", action="store_true", help="tell the model how to use the sound")
    parser.add_argument("--parallel", type=int, default=AnalysisSettings.parallel, choices=range(1, 9))
    parser.add_argument("--json", type=Path, help="also write the full result to this file")
    options = parser.parse_args(argv)
    if not MIN_WINDOW_SECONDS <= options.end - options.start <= MAX_WINDOW_SECONDS:
        parser.error("the window must be from 10 seconds to 150 minutes long")
    if not 0.1 <= options.fps <= 24:
        parser.error("--fps must be from 0.1 to 24")
    return options


def print_report(analysis: Analysis) -> None:
    names = {"team_a": analysis.identity.team_a["name"], "team_b": analysis.identity.team_b["name"]}
    print(f"\n{analysis.identity.title}")
    for team in ("team_a", "team_b"):
        print(f"  {team}: {names[team]} ({getattr(analysis.identity, team)['jersey_color']})")
    score: dict[str, int] = {}
    current_set = 0
    for number, items in groupby(analysis.match, key=lambda item: item.rally_number):
        rally = list(items)
        if rally[0].set_number != current_set:
            current_set = rally[0].set_number
            score = {"team_a": 0, "team_b": 0}
            print(f"\nSet {current_set}")
        winner = next((item.point_winner for item in rally if item.point_winner), None)
        if winner:
            score[winner] += 1
        won = names[winner] if winner else "undecided"
        print(
            f"\n  Rally {number}  {format_timestamp(rally[0].contact.t)}-"
            f"{format_timestamp(rally[-1].contact.t)}  point: {won}  {score['team_a']}-{score['team_b']}"
        )
        for item in rally:
            c = item.contact
            zones = f"{c.zone_from or '-'}>{c.zone_to or '-'}"
            sure = "  ? " if c.confidence is None else f"{c.confidence:.2f}"
            mark = "*" if item.point_winner else " "
            print(
                f"   {mark}{format_timestamp(c.t)} {names[c.team][:14]:14} {c.player or '-':8}"
                f" {c.action:8} {c.result:11} {zones} {sure} {c.description}"
            )
    print("\nScore by set (counted from tagged rallies)")
    for row in score_by_set(analysis.match):
        print(f"  Set {row['set']}: {names['team_a']} {row['team_a']} - {row['team_b']} {names['team_b']}")
    if analysis.summary:
        print(f"\n{analysis.summary['headline']}")
    else:
        print("\nNo written summary.")


def print_cost(budget: Budget, seconds: float) -> None:
    tokens = budget.tokens
    print(f"\nModel {budget.model}, {budget.requests} requests, {seconds:.0f} seconds")
    print(
        f"Tokens: input {tokens.input:,} (cached {tokens.cached:,}), output {tokens.output:,},"
        f" thinking {tokens.thinking:,}"
    )
    for stage, used in budget.stages.items():
        print(f"  {stage:10} ${used.cost(budget.rate):.4f}")
    print(f"Cost: ${budget.cost_usd:.4f} of a ${budget.cap_usd:.2f} cap")
    if budget.unconfirmed_usd:
        print(f"Requests that timed out may have cost up to ${budget.unconfirmed_usd:.4f} more.")


def main(argv: Sequence[str] | None = None, base_url: str | None = None) -> int:
    options = parse_arguments(argv)
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s %(message)s")
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        print("Set GEMINI_API_KEY. A placeholder is fine behind a proxy that adds the key.", file=sys.stderr)
        return 2
    settings = AnalysisSettings(
        model=options.model,
        fps=options.fps,
        high_resolution=options.high_resolution,
        thinking=options.thinking,
        parallel=options.parallel,
        listen=options.listen,
    )
    hints = Hints(
        team_a=TeamHint(name=options.team_a, jersey_color=options.team_a_color),
        team_b=TeamHint(name=options.team_b, jersey_color=options.team_b_color),
    )
    started = time.monotonic()
    try:
        budget = Budget(options.model, options.max_usd)
    except WorkerError as error:
        print(error, file=sys.stderr)
        return 2

    def progress(stage: str, percent: float) -> None:
        print(f"[{time.monotonic() - started:5.0f}s] {stage} {percent:.0f}%", file=sys.stderr)

    try:
        analysis = analyze(
            Gemini(key, budget, base_url=base_url),
            Media(uri=options.url, is_youtube=True),
            Segment(options.start, options.end),
            hints,
            settings,
            progress,
        )
        print_report(analysis)
        if options.json:
            body = {
                "result": analysis.result(offset=0.0, duration=None, playback_key=None),
                "usage": budget.usage(),
                "cost_usd": round(budget.cost_usd, 6),
            }
            options.json.write_text(json.dumps(body, indent=2, ensure_ascii=False))
        return 0
    except WorkerError as error:
        print(f"\nStopped: {error}", file=sys.stderr)
        return 1
    finally:
        print_cost(budget, time.monotonic() - started)


if __name__ == "__main__":
    sys.exit(main())
