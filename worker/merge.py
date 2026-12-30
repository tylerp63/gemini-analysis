"""Joins the tagged segments into one match.

Order of work: drop duplicates and stitch rallies across overlaps, split rallies that hold two serves, find
set breaks, clean scoreboard readings, decide each point once, make contact results agree with the point, then
number everything. Pure functions; times stay on the timeline they came in.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, replace
from itertools import pairwise

from .parse import Contact, Rally, Score, SetSpan
from .protocol import other_team

SAME_CONTACT_SECONDS = 2.0
SAME_RALLY_SECONDS = 2.0
SAME_SERVE_SECONDS = 4.0
EDGE_SECONDS = 10.0
SET_BREAK_SECONDS = 60.0
MIN_SET_RALLIES = 15
"""Without a scoreboard, a claimed new set this soon after the last one is not believed."""

ENDING_RESULTS = frozenset({"ace", "kill", "stuff_block"})
RESPONSE_ACTIONS = frozenset({"receive", "dig", "block"})
"""An error on one of these describes the same point as the ace or kill before it."""


# --- Duplicates and boundaries ---------------------------------------------------------------------------


def _same_player(a: Contact, b: Contact) -> bool:
    return a.player is None or b.player is None or a.player.split()[0] == b.player.split()[0]


def _combine(a: Contact, b: Contact) -> Contact:
    """One contact seen twice. The more confident view wins and the other fills its gaps."""
    best, rest = (b, a) if (b.confidence or 0) > (a.confidence or 0) else (a, b)
    return replace(
        best,
        player=best.player or rest.player,
        zone_from=best.zone_from or rest.zone_from,
        zone_to=best.zone_to or rest.zone_to,
        description=best.description or rest.description,
    )


def _union(first: Sequence[Contact], second: Sequence[Contact]) -> tuple[Contact, ...]:
    """Both lists in time order, with contacts present in both counted once."""
    merged = list(first)
    matched: set[int] = set()
    extra: list[Contact] = []
    floor = 0
    for contact in second:
        options = [
            i
            for i in range(floor, len(merged))
            if i not in matched
            and merged[i].team == contact.team
            and merged[i].action == contact.action
            and abs(merged[i].t - contact.t) <= SAME_CONTACT_SECONDS
            and _same_player(merged[i], contact)
        ]
        if options:
            index = min(options, key=lambda i: abs(merged[i].t - contact.t))
            merged[index] = _combine(merged[index], contact)
            matched.add(index)
            floor = index + 1
        else:
            extra.append(contact)
    return tuple(sorted(merged + extra, key=lambda c: c.t))


def _cut_at_start(rally: Rally) -> bool:
    # Trust the model's own flag further from the edge than the bare lack of a serve.
    reach = 2 * EDGE_SECONDS if rally.cut_start else EDGE_SECONDS
    return rally.start - rally.segment.start <= reach and (rally.cut_start or rally.serve is None)


def _cut_at_end(rally: Rally) -> bool:
    return rally.cut_end and rally.segment.end - rally.end <= 2 * EDGE_SECONDS


def _same_rally(a: Rally, b: Rally) -> bool:
    """`a` comes from the earlier segment, or starts first."""
    if a.serve and b.serve and abs(a.serve.t - b.serve.t) > SAME_SERVE_SECONDS:
        return False
    if a.start <= b.end + SAME_RALLY_SECONDS and b.start <= a.end + SAME_RALLY_SECONDS:
        return True
    # Both views say it was cut, with nothing logged in between.
    return (
        a.segment != b.segment
        and _cut_at_end(a)
        and _cut_at_start(b)
        and b.serve is None
        and 0 <= b.start - a.end <= 2 * EDGE_SECONDS
    )


def _join(a: Rally, b: Rally) -> Rally:
    """Two views of one rally. A complete view is used whole; two partial views are combined."""
    a_whole, b_whole = not _cut_at_end(a), not _cut_at_start(b)
    if a.segment == b.segment:
        contacts, main = _union(a.contacts, b.contacts), b
    elif b_whole and not a_whole:
        contacts, main = b.contacts, b
    elif a_whole and not b_whole:
        contacts, main = a.contacts, a
    elif a_whole and b_whole:
        # Trust the view that sits further from the edge of its clip.
        a_margin, b_margin = a.segment.end - a.end, b.start - b.segment.start
        main, spare = (a, b) if a_margin >= b_margin else (b, a)
        contacts = _fill_players(main.contacts, spare.contacts)
    else:
        contacts, main = _union(a.contacts, b.contacts), b
    other = a if main is b else b
    first = b if b_whole and not a_whole else a
    return Rally(
        contacts=contacts,
        winner=main.winner or other.winner,
        before=a.before or b.before,
        after=main.after or other.after,
        first_of_set=a.first_of_set or b.first_of_set,
        set_shown=main.set_shown or other.set_shown,
        cut_start=first.cut_start,
        cut_end=b.cut_end if main is b else a.cut_end,
        segment=main.segment,
    )


def _fill_players(main: Sequence[Contact], spare: Sequence[Contact]) -> tuple[Contact, ...]:
    """Adds jersey numbers and zones the other view could read. Adds no contacts."""
    filled = []
    for contact in main:
        twin = next(
            (
                s
                for s in spare
                if s.team == contact.team
                and s.action == contact.action
                and abs(s.t - contact.t) <= SAME_CONTACT_SECONDS
                and _same_player(s, contact)
            ),
            None,
        )
        if twin:
            contact = replace(
                contact,
                player=contact.player or twin.player,
                zone_from=contact.zone_from or twin.zone_from,
                zone_to=contact.zone_to or twin.zone_to,
            )
        filled.append(contact)
    return tuple(filled)


def _split_serves(rally: Rally) -> list[Rally]:
    """A rally has one serve. A later one starts another rally; a repeat of the same one is dropped."""
    serves = [i for i, c in enumerate(rally.contacts) if c.action == "serve"]
    if len(serves) < 2:
        return [rally]
    keep = [serves[0]]
    dropped: set[int] = set()
    for i in serves[1:]:
        if rally.contacts[i].t - rally.contacts[keep[-1]].t > SAME_SERVE_SECONDS:
            keep.append(i)
        else:
            dropped.add(i)
    edges = [0, *keep[1:], len(rally.contacts)]
    parts = [
        tuple(rally.contacts[i] for i in range(lo, hi) if i not in dropped) for lo, hi in pairwise(edges)
    ]
    last = len(parts) - 1
    return [
        replace(
            rally,
            contacts=part,
            winner=rally.winner if i == last else None,
            before=rally.before if i == 0 else None,
            after=rally.after if i == last else None,
            first_of_set=rally.first_of_set and i == 0,
            cut_start=rally.cut_start and i == 0,
            cut_end=rally.cut_end and i == last,
        )
        for i, part in enumerate(parts)
    ]


def _dedupe_contacts(rally: Rally) -> Rally:
    """Drops a contact logged twice in the same view."""
    kept: list[Contact] = []
    for contact in rally.contacts:
        twin = next(
            (
                i
                for i, k in enumerate(kept)
                if abs(k.t - contact.t) < 0.75
                and k.team == contact.team
                and k.action == contact.action
                and _same_player(k, contact)
                and (k.player == contact.player or k.action in ("serve", "receive"))
            ),
            None,
        )
        # Two unnamed blockers can touch one ball, but nobody attacks, sets or digs twice in a row.
        if twin is None or (contact.action == "block" and contact.player is None):
            kept.append(contact)
        else:
            kept[twin] = _combine(kept[twin], contact)
    return replace(rally, contacts=tuple(kept))


def join_segments(segments: Sequence[Sequence[Rally]]) -> list[Rally]:
    """All rallies in time order, each once."""
    ordered = sorted(
        (_dedupe_contacts(part) for group in segments for r in group for part in _split_serves(r)),
        key=lambda r: (r.start, r.end),
    )
    result: list[Rally] = []
    for rally in ordered:
        # One rally can be split in two by one of the views, so look back more than one place.
        for back in range(1, min(3, len(result)) + 1):
            previous = result[-back]
            if back > 1 and previous.segment == rally.segment:
                continue
            a, b = (
                (previous, rally)
                if (previous.segment.start, previous.start) <= (rally.segment.start, rally.start)
                else (rally, previous)
            )
            if _same_rally(a, b):
                result[-back] = _dedupe_contacts(_join(a, b))
                break
        else:
            result.append(rally)
    result.sort(key=lambda r: r.start)
    return result


# --- Sets ------------------------------------------------------------------------------------------------


def _is_reset(old: Score, new: Score, rallies: int) -> bool:
    """The board went back towards 0-0. `rallies` is how many were played since the old reading."""
    return (
        new.total <= old.total - 6
        and max(new.a, new.b) < max(old.a, old.b)
        and min(new.a, new.b) <= min(old.a, old.b)
        and new.total <= rallies + 3
    )


def _breaks_from_board(rallies: Sequence[Rally], spans: Sequence[SetSpan]) -> set[int]:
    """Indexes of rallies that start a new set, from the scoreboard falling back."""
    # A `before` reading belongs to the state after the previous rally, so place it half a step earlier.
    readings: list[tuple[float, Score]] = []
    for i, rally in enumerate(rallies):
        if rally.before:
            readings.append((i - 0.5, rally.before))
        if rally.after:
            readings.append((float(i), rally.after))
    breaks: set[int] = set()
    anchor: tuple[float, Score] | None = None
    support = 0  # How many readings agree with the anchor's set so far.
    for n, (place, score) in enumerate(readings):
        if anchor is None:
            anchor, support = (place, score), 1
            continue
        rallies_between = int(place + 0.5) - int(anchor[0] + 0.5) + 1
        later = [s for _, s in readings[n + 1 : n + 4]]
        # One odd reading can be a misread digit, so the ones after it must agree.
        followed = [s for s in later if s.a >= score.a and s.b >= score.b]
        backed = sum(s.total < anchor[1].total for s in followed) * 2 > len(later)
        if not _is_reset(anchor[1], score, rallies_between):
            rises = score.a >= anchor[1].a and score.b >= anchor[1].b
            jump = score.total - anchor[1].total > rallies_between + 3
            if rises and (not jump or len(followed) * 2 > len(later)):
                anchor, support = (place, score), support + 1
            elif backed:
                anchor, support = (place, score), 1
            continue
        if later and not backed:
            continue
        low, high = int(anchor[0] + 0.5) + 1, int(place + 0.5)
        signs = any(
            rallies[i].first_of_set
            or _near_span(rallies, spans, i)
            or rallies[i].start - rallies[i - 1].end >= SET_BREAK_SECONDS
            for i in range(low, high + 1)
        )
        if low > high or (support < 2 and not signs):
            # The high reading stands alone, so it was the misread one.
            anchor, support = (place, score), 1
            continue
        if not later and not signs:
            continue
        # After k points the set began k - 1 rallies before this one, unless some were missed.
        guess = high - max(0, score.total - (1 if place == int(place) else 0))
        breaks.add(_best_break(rallies, spans, low, high, guess))
        anchor, support = (place, score), 1
    return breaks


def _best_break(rallies: Sequence[Rally], spans: Sequence[SetSpan], low: int, high: int, guess: int) -> int:
    """The most likely first rally of a set among indexes low..high."""

    def strength(i: int) -> tuple[float, int]:
        gap = rallies[i].start - rallies[i - 1].end
        votes = 2.0 * rallies[i].first_of_set
        votes += 1.5 * _near_span(rallies, spans, i)
        votes += min(gap / SET_BREAK_SECONDS, 2.0)
        votes += 1.0 * (i == guess)
        return votes, -abs(i - guess)

    return max(range(low, high + 1), key=strength)


def _near_span(rallies: Sequence[Rally], spans: Sequence[SetSpan], i: int) -> bool:
    """The first pass saw a set start between the previous rally and shortly after this one began."""
    return any(rallies[i - 1].end - 30 <= s.start <= rallies[i].start + 30 for s in spans[1:])


def find_set_starts(rallies: Sequence[Rally], spans: Sequence[SetSpan] = ()) -> list[int]:
    """Indexes where each set begins, always including 0."""
    if not rallies:
        return []
    starts = {0} | _breaks_from_board(rallies, spans)
    for i in range(1, len(rallies)):
        if any(abs(i - s) <= 3 for s in starts if s):
            continue
        gap = rallies[i].start - rallies[i - 1].end
        evidence = (
            rallies[i].first_of_set
            + _near_span(rallies, spans, i)
            + (gap >= SET_BREAK_SECONDS)
            + _set_number_rises(rallies, i)
        )
        if evidence < 2 or _board_continues(rallies, i):
            continue
        begin = max(s for s in starts if s < i)
        following = min((s for s in starts if s > i), default=None)
        # The first set may already be nearly over when the window opens.
        if (begin and i - begin < MIN_SET_RALLIES) or (
            following is not None and following - i < MIN_SET_RALLIES
        ):
            continue
        starts.add(i)
    return sorted(starts)


def _set_number_rises(rallies: Sequence[Rally], i: int) -> bool:
    before = [r.set_shown for r in rallies[max(0, i - 4) : i] if r.set_shown]
    after = [r.set_shown for r in rallies[i : i + 4] if r.set_shown]
    return bool(before and after) and min(after) > max(before)


def _board_continues(rallies: Sequence[Rally], i: int) -> bool:
    """The scoreboard carries on across this point, so no set started here."""
    old = next((s for r in reversed(rallies[max(0, i - 4) : i]) for s in (r.after, r.before) if s), None)
    new = next((s for r in rallies[i : i + 4] for s in (r.before, r.after) if s), None)
    return bool(old and new) and old.total > 0 and new.a >= old.a and new.b >= old.b


def number_sets(rallies: Sequence[Rally], starts: Sequence[int], spans: Sequence[SetSpan] = ()) -> list[int]:
    """The set number of each group. Numbers seen on screen decide where counting begins."""
    votes: Counter[int] = Counter()
    ends = [*starts[1:], len(rallies)]
    for index, (lo, hi) in enumerate(zip(starts, ends, strict=True)):
        shown = Counter(r.set_shown for r in rallies[lo:hi] if r.set_shown)
        if shown:
            number, count = shown.most_common(1)[0]
            if number - index >= 1:
                votes[number - index] += count
    first_seen = next((s.number for s in spans[:1] if s.number), 1)
    base = votes.most_common(1)[0][0] if votes else first_seen
    base = max(1, min(base, 9 - len(starts) + 1))
    return [min(9, base + index) for index in range(len(starts))]


# --- Points ----------------------------------------------------------------------------------------------


def clean_readings(rallies: Sequence[Rally]) -> dict[int, Score]:
    """Scoreboard states by rally index within one set, where -1 is before the first rally.

    Keeps the longest run of readings that a real score could follow, which drops misread digits.
    """
    states: dict[int, Score] = {}
    for i, rally in enumerate(rallies):
        if rally.before:
            states.setdefault(i - 1, rally.before)
        if rally.after:
            states[i] = rally.after
    keys = sorted(states)
    best: list[tuple[int, int | None]] = []
    for n, key in enumerate(keys):
        score = states[key]
        choice: tuple[int, int | None] = (1, None)
        for m in range(n):
            old = states[keys[m]]
            grown = score.total - old.total
            steps = key - keys[m]
            gap = rallies[key].start - rallies[max(keys[m], 0)].start
            limit = steps + 1 + int(max(0.0, gap - 25.0 * steps) / 25.0)
            if score.a >= old.a and score.b >= old.b and grown <= limit and best[m][0] + 1 > choice[0]:
                choice = (best[m][0] + 1, m)
        best.append(choice)
    if not best:
        return {}
    at: int | None = max(range(len(best)), key=lambda n: (best[n][0], n))
    if best[at][0] == 1 and len(keys) > 2:
        return {}
    kept: dict[int, Score] = {}
    while at is not None:
        kept[keys[at]] = states[keys[at]]
        at = best[at][1]
    return dict(sorted(kept.items()))


def infer_winner(contacts: Sequence[Contact]) -> str | None:
    """Who the contacts say won, from the last one that can end a rally."""
    for contact in reversed(contacts):
        if contact.result in ENDING_RESULTS:
            return contact.team
        if contact.result == "error":
            return other_team(contact.team)
    last = contacts[-1]
    if last.action == "attack" and last.result == "blocked":
        return other_team(last.team)
    return None


def _ending(contacts: Sequence[Contact]) -> Contact | None:
    return next((c for c in reversed(contacts) if c.result in ENDING_RESULTS or c.result == "error"), None)


@dataclass(frozen=True)
class Point:
    winner: str | None
    certain: bool = False
    """True when the scoreboard shows it."""
    doubtful: bool = False
    """True when sources disagreed."""


def _first_guess(rally: Rally, following: Rally | None) -> Point:
    """The point from the play alone. The winner of a rally serves the next one, which breaks ties."""
    told, shown = rally.winner, infer_winner(rally.contacts)
    if told and shown and told != shown:
        serve = following.serve if following else None
        if serve:
            return Point(serve.team, doubtful=True)
        ending = _ending(rally.contacts)
        sure = ending is not None and (ending.confidence or 0) >= 0.7
        return Point(shown if sure else told, doubtful=True)
    return Point(told or shown)


def decide_points(rallies: Sequence[Rally], set_begins: bool = False) -> list[Point]:
    """One winner at most for each rally of one set. The scoreboard settles disagreements.

    `set_begins` means the first rally is known to start the set, so the score before it was 0-0.
    """
    points = [
        _first_guess(r, rallies[i + 1] if i + 1 < len(rallies) else None) for i, r in enumerate(rallies)
    ]
    states = clean_readings(rallies)
    if set_begins and states and min(states) >= 0:
        first = min(states)
        if states[first].total == first + 1:
            states = {-1: Score(0, 0), **states}
    decided = list(points)
    agreed = disputed = 0
    keys = sorted(states)
    previous = keys[0] if keys else None
    for key in keys[1:]:
        a = states[key].a - states[previous].a
        b = states[key].b - states[previous].b
        count = key - previous
        if a + b == 0:
            # The board had not updated yet. The next reading covers this rally too.
            continue
        span = range(previous + 1, key + 1)
        previous = key
        if a + b != count:
            continue  # A rally was missed or replayed, so the readings cannot be shared out.
        for i in span:
            if count == 1 and points[i].winner:
                expected = "team_a" if a else "team_b"
                agreed += points[i].winner == expected
                disputed += points[i].winner != expected
        _share_out(decided, rallies, list(span), a)
    if agreed + disputed >= 8 and disputed > agreed:
        # The board is most likely read for the wrong teams or one rally late. The play is safer.
        return points
    return decided


def _share_out(points: list[Point], rallies: Sequence[Rally], span: list[int], wins_a: int) -> None:
    """Makes `wins_a` of the rallies in `span` points for team_a, changing the weakest guesses first."""
    wins_b = len(span) - wins_a
    if wins_a == 0 or wins_b == 0:
        winner = "team_b" if wins_a == 0 else "team_a"
        for i in span:
            clash = points[i].winner not in (None, winner)
            points[i] = Point(winner, certain=True, doubtful=clash)
        return

    # How strongly each rally leans to team_a, from -1 to 1.
    def lean(i: int) -> float:
        point = points[i]
        if point.winner is None:
            return 0.0
        weight = 0.3 if point.doubtful else 0.5 + rallies[i].confidence / 2
        return weight if point.winner == "team_a" else -weight

    ranked = sorted(span, key=lambda i: (-lean(i), i))
    unknown = [i for i in span if points[i].winner is None]
    known_a = sum(points[i].winner == "team_a" for i in span)
    known_b = sum(points[i].winner == "team_b" for i in span)
    exact = known_a <= wins_a and known_b <= wins_b and (known_a == wins_a or known_b == wins_b)
    for place, i in enumerate(ranked):
        winner = "team_a" if place < wins_a else "team_b"
        if points[i].winner == winner:
            points[i] = Point(winner, certain=exact)
        elif i in unknown and not exact:
            # The board fixes the total here but not which rally, so leave the rally open.
            points[i] = Point(None)
        else:
            points[i] = Point(winner, certain=exact, doubtful=not exact or i not in unknown)


# --- Contacts --------------------------------------------------------------------------------------------


def settle_contacts(rally: Rally, point: Point) -> tuple[Contact, ...]:
    """Makes results agree with each other and with the point. Changed contacts are marked doubtful."""
    contacts = list(rally.contacts)
    winner = point.winner
    ending_kept = False
    for i in range(len(contacts) - 1, -1, -1):
        c = contacts[i]
        if c.result in ENDING_RESULTS:
            if (winner and c.team != winner) or ending_kept:
                contacts[i] = c.doubted(result="block_touch" if c.action == "block" else "in_play")
            else:
                ending_kept = True
        elif c.result == "error":
            if winner is None or c.team != winner:
                # A failed dig or pass goes with the kill or ace before it. Anything else ended the rally.
                if c.action not in RESPONSE_ACTIONS:
                    if ending_kept and c.action != "fault":
                        contacts[i] = c.doubted(result="in_play")
                    ending_kept = True
                elif any(x.team == c.team and x.action != "fault" for x in contacts[i + 1 :]):
                    # The same team played on, so the ball was kept alive.
                    contacts[i] = c.doubted(result="pass_0" if c.action == "receive" else "in_play")
            elif c.action == "receive":
                contacts[i] = c.doubted(result="pass_0")
            elif c.action != "fault":
                contacts[i] = c.doubted(result="in_play")
    # A fault by the team that won the point cannot have been called.
    contacts = [c for c in contacts if not (c.action == "fault" and c.team == winner)] or contacts

    for i, c in enumerate(contacts):
        later = contacts[i + 1 :]
        if c.action == "attack" and c.result == "in_play":
            stuffed = bool(later) and later[0].result == "stuff_block" and later[0].team != c.team
            if stuffed:
                contacts[i] = replace(c, result="blocked")
        elif (
            c.action == "attack"
            and c.result == "blocked"
            and (any(x.action != "block" for x in later) or winner == c.team)
        ):
            contacts[i] = c.doubted(result="in_play")
    for i, c in enumerate(contacts):
        if c.action != "set" or c.result == "error":
            continue
        after = next((x for x in contacts[i + 1 :]), None)
        led_to_kill = bool(after) and after.team == c.team and after.result == "kill"
        if led_to_kill != (c.result == "assist"):
            contacts[i] = replace(c, result="assist" if led_to_kill else "in_play")

    serve = next((c for c in contacts if c.action == "serve"), None)
    if serve:
        contacts = [c.doubted() if c.action == "receive" and c.team == serve.team else c for c in contacts]
    return tuple(contacts)


def _scoring_index(contacts: Sequence[Contact], winner: str) -> int:
    for wanted in (
        lambda c: c.team == winner and c.result in ENDING_RESULTS,
        lambda c: c.team != winner and c.result == "error",
    ):
        for i in range(len(contacts) - 1, -1, -1):
            if wanted(contacts[i]):
                return i
    return len(contacts) - 1


@dataclass(frozen=True)
class MatchContact:
    set_number: int
    rally_number: int
    seq: int
    contact: Contact
    point_winner: str | None


def build_match(segments: Sequence[Sequence[Rally]], spans: Sequence[SetSpan] = ()) -> list[MatchContact]:
    """The whole match in order. Rally numbers and `seq` run on through all sets, starting at 1."""
    rallies = join_segments(segments)
    if not rallies:
        return []
    starts = find_set_starts(rallies, spans)
    numbers = number_sets(rallies, starts, spans)
    match: list[MatchContact] = []
    rally_number = 0
    ends = [*starts[1:], len(rallies)]
    for index, (lo, hi) in enumerate(zip(starts, ends, strict=True)):
        group = rallies[lo:hi]
        points = decide_points(group, set_begins=index > 0 or group[0].first_of_set)
        for rally, point in zip(group, points, strict=True):
            rally_number += 1
            contacts = settle_contacts(rally, point)
            scorer = _scoring_index(contacts, point.winner) if point.winner else -1
            for i, contact in enumerate(contacts):
                if i == scorer and point.doubtful:
                    contact = contact.doubted()
                match.append(
                    MatchContact(
                        set_number=numbers[index],
                        rally_number=rally_number,
                        seq=len(match) + 1,
                        contact=contact,
                        point_winner=point.winner if i == scorer else None,
                    )
                )
    return match
