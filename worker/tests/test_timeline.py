import itertools

import pytest

from worker.timeline import (
    Segment,
    clip_offset,
    format_timestamp,
    offset_arg,
    parse_timestamp,
    plan_segments,
    split_segment,
)


@pytest.mark.parametrize("window", [(0, 9000), (0, 600), (613.5, 4000.25), (0, 480), (0, 481), (100, 110)])
def test_segments_cover_the_window_with_overlap(window):
    segments = plan_segments(*window)
    assert (segments[0].start, segments[-1].end) == window
    assert all(s.length <= 481 for s in segments)
    for left, right in itertools.pairwise(segments):
        assert left.end - right.start == 20
        assert left.start < right.start


def test_segment_counts():
    assert len(plan_segments(0, 480)) == 1
    assert len(plan_segments(0, 600)) == 2
    assert len(plan_segments(0, 9000)) == 20


def test_an_empty_window_is_refused():
    with pytest.raises(ValueError):
        plan_segments(10, 10)


def test_split_keeps_overlap_and_stops_when_short():
    halves = split_segment(Segment(480, 960))
    assert halves == [Segment(480, 730), Segment(710, 960)]
    assert split_segment(Segment(0, 89)) is None


@pytest.mark.parametrize(
    ("text", "seconds"),
    [
        ("01:15", 75),
        ("75:30", 4530),
        ("1:02:30", 3750),
        ("75:30.5", 4530.5),
        ("90", 90),
        ("90s", 90),
        (12.5, 12.5),
        ("", None),
        (None, None),
        ("soon", None),
        ("-5", None),
        (True, None),
        (float("nan"), None),
        ("1:2:3:4", None),
    ],
)
def test_parse_timestamp(text, seconds):
    assert parse_timestamp(text) == seconds


def test_format_runs_past_an_hour():
    assert format_timestamp(4530.4) == "75:30"
    assert format_timestamp(59.6) == "01:00"
    assert parse_timestamp(format_timestamp(8999)) == 8999


def test_offset_argument():
    assert offset_arg(480) == "480s"
    assert offset_arg(12.5) == "12.5s"
    assert offset_arg(0) == "0s"


class TestClipOffset:
    late = Segment(4600, 5080)

    def test_full_timeline_answers_are_kept(self):
        assert clip_offset([4610, 4800, 5070], self.late, 4600) == 0

    def test_clip_answers_are_shifted(self):
        assert clip_offset([10, 200, 470], self.late, 0) == 4600

    def test_the_times_outvote_a_wrong_first_frame(self):
        assert clip_offset([4610, 4800, 5070], self.late, 0) == 0

    def test_the_first_frame_settles_an_unclear_case(self):
        early = Segment(30, 630)
        assert clip_offset([40, 300, 590], early, 0) == 30
        assert clip_offset([40, 300, 590], early, 30) == 0
        assert clip_offset([40, 300, 590], early, None) == 0

    def test_nothing_to_shift_at_zero(self):
        assert clip_offset([5, 50], Segment(0, 480), 0) == 0
