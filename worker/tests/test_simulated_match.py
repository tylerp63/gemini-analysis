"""Whole matches cut into real segment plans, with the noise a model adds. The true score is known."""

import random
from collections import Counter

import pytest

from worker.merge import build_match
from worker.parse import Rally, Score
from worker.timeline import plan_segments
from worker.totals import score_by_set

from .helpers import contact


def play_set(rng: random.Random, target: int = 25) -> list[str]:
    points: list[str] = []
    while True:
        points.append(rng.choice("ab"))
        a, b = points.count("a"), points.count("b")
        if max(a, b) >= target and abs(a - b) >= 2:
            return points


def true_match(rng: random.Random, sets: int):
    """(set, contacts, winner, score before, score after) for each rally, and the final scores."""
    t, rallies, finals = 65.0, [], []
    serving = "a"
    for number in range(1, sets + 1):
        a = b = 0
        for winner in play_set(rng):
            other = "b" if serving == "a" else "a"
            contacts = [contact(t, serving, "serve", player="#1"), contact(t + 2, other, "receive", "pass_2")]
            at, side = t + 3, other
            for _ in range(rng.randrange(0, 6)):
                contacts += [contact(at, side, "set", player="#5"), contact(at + 1, side, "attack")]
                side = "b" if side == "a" else "a"
                contacts.append(contact(at + 2, side, "dig", "dig_success"))
                at += 4
            contacts.append(contact(at, winner, "attack", "kill", player="#9"))
            before = Score(a, b)
            a, b = a + (winner == "a"), b + (winner == "b")
            rallies.append((contacts, winner, before, Score(a, b)))
            serving = winner
            t = at + rng.uniform(14, 28) + (50 if rng.random() < 0.04 else 0)
        finals.append({"set": number, "team_a": a, "team_b": b})
        t += 170
    return rallies, finals, t


def seen_by_model(rng, rallies, end, *, board: float, misread: float, wrong: float):
    groups = []
    for segment in plan_segments(0, end):
        group = []
        jitter = rng.choice([-1, 0, 0, 1])
        for contacts, winner, before, after in rallies:
            inside = [c for c in contacts if segment.start <= c.t <= segment.end]
            if not inside:
                continue
            cut_start, cut_end = inside[0] is not contacts[0], inside[-1] is not contacts[-1]
            called = winner if rng.random() > wrong else ("b" if winner == "a" else "a")
            noisy = []
            for c in inside:
                t = min(max(round(c.t) + jitter, segment.start), segment.end)
                team = f"team_{called}" if c.result == "kill" else c.team
                noisy.append(contact(t, team[-1], c.action, c.result, player=c.player, confidence=0.8))
            reading = after if rng.random() < board and not cut_end else None
            if reading and rng.random() < misread:
                reading = Score(rng.randrange(30), rng.randrange(30))
            group.append(
                Rally(
                    contacts=tuple(noisy),
                    winner=None if cut_end else f"team_{called}",
                    before=before if rng.random() < board / 2 and not cut_start else None,
                    after=reading,
                    cut_start=cut_start,
                    cut_end=cut_end,
                    segment=segment,
                )
            )
        groups.append(group)
    return groups


def one_point_each(match) -> bool:
    points = Counter(m.rally_number for m in match if m.point_winner)
    return max(points.values()) == 1


@pytest.mark.parametrize("seed", range(40))
def test_boundaries_never_change_the_score(seed):
    rng = random.Random(seed)
    rallies, finals, end = true_match(rng, sets=rng.choice([1, 2, 3]))
    match = build_match(seen_by_model(rng, rallies, end, board=1.0, misread=0, wrong=0))
    assert score_by_set(match) == finals
    assert len(match) == sum(len(r[0]) for r in rallies)
    assert one_point_each(match)


@pytest.mark.parametrize("seed", range(40))
def test_the_board_repairs_wrong_calls_and_survives_misreads(seed):
    rng = random.Random(1000 + seed)
    rallies, finals, end = true_match(rng, sets=3)
    match = build_match(seen_by_model(rng, rallies, end, board=0.85, misread=0.03, wrong=0.08))
    assert max(m.rally_number for m in match) == len(rallies)
    assert one_point_each(match)
    counted = score_by_set(match)
    assert [row["set"] for row in counted] == [1, 2, 3]
    # A misread digit can leave a point or two open, but it must not move a set by more.
    for row, truth in zip(counted, finals, strict=True):
        assert abs(row["team_a"] - truth["team_a"]) <= 2, (counted, finals)
        assert abs(row["team_b"] - truth["team_b"]) <= 2, (counted, finals)
