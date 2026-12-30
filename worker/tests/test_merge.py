from collections import Counter
from dataclasses import replace

from worker.merge import build_match, decide_points, find_set_starts, join_segments
from worker.parse import Rally, Score, SetSpan
from worker.timeline import Segment
from worker.totals import score_by_set

from .helpers import contact, play, rally

LEFT, RIGHT = Segment(0, 480), Segment(460, 940)


def at(value: Rally, segment: Segment, **changes) -> Rally:
    return replace(value, segment=segment, **changes)


def winners(match):
    return [item.point_winner[-1] for item in match if item.point_winner]


class TestBoundaries:
    def test_a_rally_seen_whole_twice_counts_once(self):
        seen = rally(463, "a")
        shifted = replace(seen, contacts=tuple(replace(c, t=c.t + 1) for c in seen.contacts))
        match = build_match([[rally(400, "b"), at(seen, LEFT)], [at(shifted, RIGHT), rally(500, "b")]])
        assert Counter(m.rally_number for m in match) == {1: 3, 2: 3, 3: 3}
        assert winners(match) == ["b", "a", "b"]

    def test_the_whole_view_replaces_a_cut_one(self):
        whole = at(rally(472, "b"), RIGHT)
        cut = at(replace(rally(472, "a"), contacts=whole.contacts[:2], winner=None, cut_end=True), LEFT)
        joined = join_segments([[cut], [whole]])
        assert [r.contacts for r in joined] == [whole.contacts]
        assert joined[0].winner == "team_b"

    def test_a_long_rally_is_stitched_from_both_sides(self):
        start = Rally(
            contacts=(
                contact(455, "a", "serve"),
                contact(457, "b", "receive", "pass_1"),
                contact(462, "b", "attack"),
                contact(464, "a", "dig", "dig_success"),
                contact(478, "a", "attack"),
            ),
            before=Score(3, 4),
            cut_end=True,
            segment=LEFT,
        )
        end = Rally(
            contacts=(
                contact(463, "b", "attack"),
                contact(464, "a", "dig", "dig_success", player="#9"),
                contact(478, "a", "attack"),
                contact(484, "b", "attack", "kill"),
            ),
            winner="team_b",
            after=Score(3, 5),
            cut_start=True,
            segment=RIGHT,
        )
        joined = join_segments([[start], [end]])
        assert len(joined) == 1
        assert [(c.t, c.action) for c in joined[0].contacts] == [
            (455, "serve"),
            (457, "receive"),
            (462, "attack"),
            (464, "dig"),
            (478, "attack"),
            (484, "attack"),
        ]
        assert joined[0].contacts[3].player == "#9"
        assert (joined[0].before, joined[0].after) == (Score(3, 4), Score(3, 5))
        assert winners(build_match([[start], [end]])) == ["b"]

    def test_a_cut_rally_with_a_quiet_gap_is_stitched(self):
        start = Rally((contact(465, "a", "serve"),), cut_end=True, segment=LEFT)
        end = Rally((contact(469, "b", "attack", "kill"),), "team_b", cut_start=True, segment=RIGHT)
        assert len(join_segments([[start], [end]])) == 1

    def test_neighbors_in_the_overlap_stay_apart(self):
        first, second = rally(450, "a"), rally(468, "b")
        groups = [
            [at(first, LEFT), at(second, LEFT)],
            [at(second, RIGHT)],
        ]
        assert [r.start for r in join_segments(groups)] == [450, 468]

    def test_missing_details_are_filled_from_the_other_view(self):
        plain = rally(463, "a")
        named = replace(
            plain,
            contacts=tuple(replace(c, player="#4 S", zone_to=2, confidence=0.5) for c in plain.contacts),
        )
        joined = join_segments([[at(plain, LEFT)], [at(named, RIGHT)]])
        assert {(c.player, c.zone_to, c.confidence) for c in joined[0].contacts} == {("#4 S", 2, 0.9)}

    def test_different_players_are_not_one_contact(self):
        a = Rally((contact(470, "a", "attack", player="#1"),), cut_end=True, segment=LEFT)
        b = Rally((contact(471, "a", "attack", player="#2"),), cut_start=True, segment=RIGHT)
        joined = join_segments([[a], [b]])
        assert [c.player for c in joined[0].contacts] == ["#1", "#2"]


class TestDuplicates:
    def test_a_repeated_rally_in_one_answer(self):
        assert len(join_segments([[rally(100, "a"), rally(100, "a")]])) == 1

    def test_a_repeated_contact(self):
        doubled = rally(100, "a")
        doubled = replace(doubled, contacts=(doubled.contacts[0], *doubled.contacts))
        assert len(build_match([[doubled]])) == 3

    def test_two_serves_become_two_rallies(self):
        one, two = rally(100, "a"), rally(130, "b")
        joined = replace(two, contacts=one.contacts + two.contacts)
        match = build_match([[joined]])
        assert Counter(m.rally_number for m in match) == {1: 3, 2: 3}
        assert winners(match) == ["a", "b"]


class TestPoints:
    def test_one_point_for_an_ace_with_a_reception_error(self):
        ace = Rally(
            (contact(10, "a", "serve", "ace"), contact(12, "b", "receive", "error")),
        )
        match = build_match([[ace]])
        assert [m.point_winner for m in match] == ["team_a", None]
        assert [m.contact.result for m in match] == ["ace", "error"]

    def test_never_more_than_one_point_in_a_rally(self):
        messy = Rally(
            (
                contact(10, "a", "serve", "ace"),
                contact(12, "b", "receive", "pass_2"),
                contact(14, "b", "set", "assist"),
                contact(15, "b", "attack", "kill"),
                contact(16, "a", "dig", "dig_success"),
                contact(18, "a", "attack", "kill"),
                contact(19, "b", "dig", "error"),
            ),
            winner="team_a",
        )
        match = build_match([[messy]])
        assert [m.contact.result for m in match] == [
            "in_play",
            "pass_2",
            "in_play",
            "in_play",
            "dig_success",
            "kill",
            "error",
        ]
        assert [m.seq for m in match if m.point_winner] == [6]
        assert match[3].contact.confidence == 0.5

    def test_a_stuffed_attack(self):
        stuffed = Rally((contact(10, "a", "attack"), contact(10, "b", "block", "stuff_block")))
        match = build_match([[stuffed]])
        assert [(m.contact.result, m.point_winner) for m in match] == [
            ("blocked", None),
            ("stuff_block", "team_b"),
        ]

    def test_an_assist_needs_a_kill(self):
        good = Rally((contact(10, "a", "set"), contact(11, "a", "attack", "kill")))
        bad = Rally((contact(40, "a", "set", "assist"), contact(41, "a", "attack", "error")))
        results = [m.contact.result for m in build_match([[good, bad]])]
        assert results == ["assist", "kill", "in_play", "error"]

    def test_an_unclear_rally_gives_no_point(self):
        match = build_match([[rally(10, None)]])
        assert winners(match) == []

    def test_the_next_server_breaks_a_tie(self):
        torn = replace(rally(100, "b"), winner="team_a")
        assert decide_points([torn, rally(140, "a", serve="b")])[0].winner == "team_b"
        assert decide_points([torn, rally(140, "b", serve="a")])[0].winner == "team_a"


class TestScoreboard:
    def test_the_board_overrules_the_play(self):
        rallies = play("abab")
        rallies[2] = replace(rally(160, "b"), after=Score(2, 1))
        match = build_match([rallies])
        assert winners(match) == list("abab")
        changed = [m.contact for m in match if m.rally_number == 3]
        assert changed[-1].result == "in_play"
        assert changed[-1].confidence == 0.5

    def test_the_board_fills_a_missing_winner(self):
        rallies = play("abab")
        rallies[1] = replace(rally(130, None), after=Score(1, 1))
        assert winners(build_match([rallies])) == list("abab")

    def test_a_gap_in_the_readings_is_shared_out(self):
        rallies = play("abbab")
        for i in (1, 2):
            rallies[i] = replace(rallies[i], after=None)
        rallies[2] = replace(rally(160, None))
        assert winners(build_match([rallies])) == list("abbab")

    def test_the_weakest_guess_changes(self):
        rallies = play("aabb")
        rallies[1] = replace(rallies[1], after=None)
        weak = rally(160, "a")
        rallies[2] = replace(
            weak, contacts=tuple(replace(c, confidence=0.3) for c in weak.contacts), after=None
        )
        # The board went from 1-0 to 2-2, so one of three rallies was team_a's.
        assert winners(build_match([rallies])) == list("aabb")

    def test_misread_digits_are_ignored(self):
        rallies = play("abababab")
        rallies[3] = replace(rallies[3], after=Score(20, 2))
        rallies[5] = replace(rallies[5], after=Score(3, 0))
        assert winners(build_match([rallies])) == list("abababab")
        assert len(find_set_starts(rallies)) == 1

    def test_a_board_that_has_not_updated_is_skipped(self):
        rallies = play("abba")
        rallies[1] = replace(rallies[1], after=Score(1, 0))
        assert winners(build_match([rallies])) == list("abba")

    def test_a_board_read_for_the_wrong_teams_is_not_trusted(self):
        truth = "abbabaabbaab"
        flipped = "".join("b" if w == "a" else "a" for w in truth)
        board = play(flipped)
        rallies = [replace(r, after=b.after) for r, b in zip(play(truth), board, strict=True)]
        assert winners(build_match([rallies])) == list(truth)

    def test_a_missed_rally_does_not_shift_points(self):
        rallies = play("ababab")
        del rallies[2]
        assert winners(build_match([rallies])) == list("abbab")


SET_ONE = "ab" * 23 + "aa"
SET_TWO = "ba" * 20 + "bbbbb"


class TestSets:
    def test_a_falling_scoreboard_starts_a_set(self):
        one = play(SET_ONE)
        two = play(SET_TWO, start=one[-1].end + 180)
        three = play("abab", start=two[-1].end + 180)
        match = build_match([one + two + three])
        assert score_by_set(match) == [
            {"set": 1, "team_a": 25, "team_b": 23},
            {"set": 2, "team_a": 20, "team_b": 25},
            {"set": 3, "team_a": 2, "team_b": 2},
        ]
        numbers = [m.rally_number for m in match]
        assert numbers == sorted(numbers)
        assert numbers[-1] == len(one) + len(two) + 4
        assert [m.seq for m in match] == list(range(1, len(match) + 1))

    def test_the_first_readings_of_a_set_can_be_missing(self):
        one = play(SET_ONE)
        two = play(SET_TWO, start=one[-1].end + 180)
        two[:3] = [replace(r, after=None) for r in two[:3]]
        assert find_set_starts(one + two) == [0, len(one)]

    def test_a_single_low_reading_is_not_a_new_set(self):
        one = play("ab" * 12)
        one[20] = replace(one[20], after=Score(1, 1))
        assert find_set_starts(one) == [0]

    def test_teams_keep_their_points_after_changing_ends(self):
        # After the change of ends team_a plays, and serves, from the other side. Its id does not change.
        one = play(SET_ONE)
        two = play("aaaa", start=one[-1].end + 180)
        assert score_by_set(build_match([one + two]))[1] == {"set": 2, "team_a": 4, "team_b": 0}

    def test_without_a_board_a_set_needs_two_signs(self):
        one = play(SET_ONE, board=False)
        flagged = play(SET_TWO, start=one[-1].end + 180, board=False)
        flagged[0] = replace(flagged[0], first_of_set=True)
        assert find_set_starts(one + flagged) == [0, len(one)]

        close = play(SET_TWO, start=one[-1].end + 25, board=False)
        close[0] = replace(close[0], first_of_set=True)
        assert find_set_starts(one + close) == [0]
        begins = close[0].start
        spans = [SetSpan(None, 100, begins - 20), SetSpan(None, begins, begins + 900)]
        assert find_set_starts(one + close, spans) == [0, len(one)]

    def test_a_timeout_is_not_a_set_break(self):
        one = play("ab" * 10)
        rest = play("ab" * 5, start=one[-1].end + 90, score=(10, 10))
        rest[0] = replace(rest[0], first_of_set=True)
        assert find_set_starts(one + rest) == [0]

    def test_a_window_that_opens_late_in_a_match(self):
        one = [replace(r, set_shown=3) for r in play("abab", score=(20, 21))]
        two = [replace(r, set_shown=4) for r in play("bb", start=one[-1].end + 180)]
        match = build_match([one + two])
        assert [row["set"] for row in score_by_set(match)] == [3, 4]

    def test_one_wrong_set_number_is_outvoted(self):
        one = [replace(r, set_shown=2) for r in play("ababab")]
        one[2] = replace(one[2], set_shown=5)
        assert {m.set_number for m in build_match([one])} == {2}


def test_no_rallies():
    assert build_match([]) == []
    assert build_match([[], []]) == []
