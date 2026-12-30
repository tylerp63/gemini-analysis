import json

import pytest
from pydantic import ValidationError

from worker.errors import WorkerError
from worker.protocol import (
    CALLBACK_MAX_BYTES,
    AnalysisDispatch,
    HighlightDispatch,
    clean_text,
    fit_completed,
    parse_dispatch,
    youtube_id,
)

JOB = "6f1f7c1e-0f0e-4a53-9d35-0a1f8f3f2b11"
ANALYSIS = {
    "job_id": JOB,
    "kind": "analysis",
    "callback_url": "https://example.com/api/worker/callback",
    "source": {"type": "youtube", "url": "https://youtu.be/abcdefghijk?t=5"},
    "window": {"start": 0, "end": 5400},
    "hints": {"team_a": None, "team_b": {"name": "Hawks", "jersey_color": None}},
    "playback_key": "users/U/matches/M/playback.mp4",
}
HIGHLIGHT = {
    "job_id": JOB,
    "kind": "highlight",
    "callback_url": "http://localhost:3000/api/worker/callback",
    "playback_key": "users/U/matches/M/playback.mp4",
    "output_key": "users/U/matches/M/highlights/H.mp4",
    "clips": [{"start": 1, "end": 4, "label": "Kill"}],
}


def test_the_examples_in_the_spec_parse():
    analysis = parse_dispatch(json.dumps(ANALYSIS))
    assert isinstance(analysis, AnalysisDispatch)
    assert analysis.source.url == "https://www.youtube.com/watch?v=abcdefghijk"
    assert isinstance(parse_dispatch(json.dumps(HIGHLIGHT)), HighlightDispatch)
    assert parse_dispatch(analysis.model_dump(mode="json")) == analysis


@pytest.mark.parametrize(
    "change",
    [
        {"job_id": "x"},
        {"kind": "other"},
        {"callback_url": "http://example.com/hook"},
        {"callback_url": "file:///etc/passwd"},
        {"source": {"type": "youtube", "url": "https://example.com/watch?v=abcdefghijk"}},
        {"source": {"type": "youtube", "url": "https://youtube.com.example.com/watch?v=abcdefghijk"}},
        {"source": {"type": "upload", "key": "../secret"}},
        {"source": {"type": "upload", "key": "/etc/passwd"}},
        {"window": {"start": 10, "end": 10}},
        {"window": {"start": 0, "end": 9001}},
        {"window": {"start": -1, "end": 100}},
    ],
)
def test_bad_analysis_jobs_are_refused(change):
    with pytest.raises(ValidationError):
        parse_dispatch({**ANALYSIS, **change})


@pytest.mark.parametrize(
    "change",
    [
        {"clips": []},
        {"clips": [{"start": 5, "end": 5, "label": ""}]},
        {"clips": [{"start": 0, "end": 1, "label": ""}] * 41},
        {"clips": [{"start": 0, "end": 601, "label": ""}]},
        {"output_key": HIGHLIGHT["playback_key"]},
    ],
)
def test_bad_highlight_jobs_are_refused(change):
    with pytest.raises(ValidationError):
        parse_dispatch({**HIGHLIGHT, **change})


@pytest.mark.parametrize(
    ("url", "video"),
    [
        ("https://www.youtube.com/watch?v=abcdefghijk&list=x", "abcdefghijk"),
        ("https://m.youtube.com/live/abcdefghijk", "abcdefghijk"),
        ("https://www.youtube.com/playlist?list=abcdefghijk", None),
        ("https://www.youtube.com/watch?v=short", None),
        ("javascript:alert(1)", None),
        ("", None),
    ],
)
def test_youtube_id(url, video):
    assert youtube_id(url) == video


def test_text_is_cut_the_way_javascript_counts():
    assert clean_text(" a\n b\x00 ", 10) == "a b"
    assert clean_text("🏐" * 5, 5) == "🏐🏐"
    assert clean_text(None, 5) == ""


def _payload(count: int, description: str) -> dict:
    event = {
        "set_number": 1,
        "rally_number": 1,
        "seq": 1,
        "t": 5123.456,
        "team": "team_a",
        "player": "#12 OPP",
        "action": "attack",
        "result": "stuff_block",
        "point_winner": "team_a",
        "zone_from": 4,
        "zone_to": 1,
        "description": description,
        "confidence": 0.875,
    }
    return {"job_id": JOB, "type": "completed", "result": {"events": [event] * count}, "usage": {}}


def test_two_thousand_events_fit_untouched():
    payload = _payload(2000, "x" * 160)
    body = fit_completed(payload)
    assert len(body) < 1_000_000
    assert json.loads(body) == payload


def test_a_huge_result_loses_descriptions_but_no_events():
    body = fit_completed(_payload(10_000, "é" * 160))
    assert len(body) <= CALLBACK_MAX_BYTES
    events = json.loads(body)["result"]["events"]
    assert len(events) == 10_000
    assert events[0]["t"] == 5123.456


def test_a_result_that_cannot_fit_fails():
    with pytest.raises(WorkerError):
        fit_completed(_payload(100, "x"), max_bytes=1000)
