"""The pipeline with the real google-genai SDK against a local server. No test here calls Google."""

import threading
import time

import pytest

from worker import pipeline
from worker.config import AnalysisSettings
from worker.errors import JobCancelled, WorkerError
from worker.gemini import Gemini, Media
from worker.pipeline import Checkpoint, State, analyze
from worker.pricing import Budget
from worker.protocol import Hints
from worker.timeline import Segment
from worker.totals import score_by_set

from .fake_gemini import FakeGemini, api_error, clip_of, match_player, stage_of
from .helpers import raw_identity, reply

VIDEO = Media("https://www.youtube.com/watch?v=abcdefghijk", is_youtube=True)
TIMES = [(700 + i * 40, "ab"[i % 2]) for i in range(25)]
WINDOW = Segment(600, 1800)


def run(fake, *, window=WINDOW, media=VIDEO, cap=50.0, checkpoint=None, cancelled=None, waits=None):
    budget = Budget("gemini-4-neon", cap)
    gemini = Gemini(
        "dummy",
        budget,
        base_url=fake.url,
        cancelled=cancelled,
        sleep=(waits if waits is not None else []).append,
    )
    analysis = analyze(gemini, media, window, Hints(), AnalysisSettings(), checkpoint=checkpoint)
    return analysis, budget


def test_a_whole_run():
    with FakeGemini(match_player(TIMES)) as fake:
        analysis, budget = run(fake)
    assert fake.stages().count("tag") == 3
    assert score_by_set(analysis.match) == [{"set": 1, "team_a": 13, "team_b": 12}]
    assert [m.contact.t for m in analysis.match][::3] == [t for t, _ in TIMES]
    assert budget.requests == 5
    assert budget.tokens.input == 5000
    assert budget.cost_usd == pytest.approx((5000 * 3 + 5 * 250 * 15) / 1e6)
    assert set(fake.keys) == {"dummy"}
    result = analysis.result(offset=0, duration=None, playback_key=None)
    assert result["tactical_summary"]["headline"] == "Both teams traded kills."


def test_the_request_follows_the_documented_shape():
    with FakeGemini(match_player(TIMES)) as fake:
        run(fake)
    request = next(r for r in fake.requests if stage_of(r) == "tag")
    video, text = request["contents"][0]["parts"]
    assert video["fileData"] == {"fileUri": VIDEO.uri, "mimeType": "video/mp4"}
    assert set(video["videoMetadata"]) == {"startOffset", "endOffset", "fps"}
    assert video["mediaProcessing"] == "STATIC"
    assert "text" in text
    config = request["generationConfig"]
    assert config["responseMimeType"] == "application/json"
    assert config["maxOutputTokens"] == 65_536
    assert config["thinkingConfig"] == {"thinkingLevel": "HIGH"}
    assert "temperature" not in config


def test_a_truncated_window_is_split():
    normal = match_player(TIMES)

    def answer(body):
        if stage_of(body) == "tag" and clip_of(body)[1] - clip_of(body)[0] > 300:
            return 200, reply('{"rallies": [', finish="MAX_TOKENS")
        return normal(body)

    with FakeGemini(answer) as fake:
        analysis, budget = run(fake)
    assert fake.stages().count("tag") == 9
    assert score_by_set(analysis.match) == [{"set": 1, "team_a": 13, "team_b": 12}]
    assert budget.tokens.input == 11_000


def test_a_window_that_never_fits_fails():
    def answer(body):
        if stage_of(body) == "tag":
            return 200, reply("{", finish="MAX_TOKENS")
        return 200, reply(raw_identity(600))

    with FakeGemini(answer) as fake, pytest.raises(WorkerError) as caught:
        run(fake, window=Segment(600, 720))
    assert caught.value.code == "AI_UNAVAILABLE"
    assert fake.stages().count("tag") == 2


def test_transient_errors_are_retried_with_backoff():
    normal = match_player(TIMES)
    failures = iter(
        [api_error(503, "UNAVAILABLE"), api_error(429, "RESOURCE_EXHAUSTED"), (200, reply("not json"))]
    )
    lock = threading.Lock()

    def answer(body):
        with lock:
            return next(failures, None) or normal(body)

    waits: list[float] = []
    with FakeGemini(answer) as fake:
        analysis, budget = run(fake, waits=waits)
    assert len(analysis.match) == 75
    assert len(waits) == 3
    assert all(1 < wait < 12 for wait in waits)
    assert budget.unconfirmed_usd == 0


def test_google_retry_delay_is_respected():
    normal = match_player(TIMES)
    first = [
        (
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "slow down",
                    "details": [{"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "37s"}],
                }
            },
        )
    ]
    waits: list[float] = []
    with FakeGemini(lambda body: first.pop() if first else normal(body)) as fake:
        run(fake, waits=waits)
    assert waits == [37.0]


def test_errors_that_do_not_pass_end_the_job():
    with FakeGemini(lambda body: api_error(503, "UNAVAILABLE")) as fake:
        with pytest.raises(WorkerError) as caught:
            run(fake)
        assert caught.value.code == "AI_UNAVAILABLE"
        assert len(fake.requests) == 5


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (api_error(403, "PERMISSION_DENIED", "The caller does not have permission"), "VIDEO_UNAVAILABLE"),
        (api_error(400, "INVALID_ARGUMENT", "Cannot fetch content"), "VIDEO_UNAVAILABLE"),
        (
            api_error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."),
            "AI_UNAVAILABLE",
        ),
        (api_error(404, "NOT_FOUND", "models/x is not found"), "AI_UNAVAILABLE"),
        (api_error(400, "INVALID_ARGUMENT", "start_offset is past the video length"), "WINDOW_INVALID"),
    ],
)
def test_error_codes(error, code):
    with FakeGemini(lambda body: error) as fake, pytest.raises(WorkerError) as caught:
        run(fake)
    assert caught.value.code == code
    assert len(fake.requests) == 1


def test_a_window_that_runs_past_the_end_keeps_what_was_there():
    normal = match_player(TIMES)

    def answer(body):
        if stage_of(body) == "tag" and clip_of(body)[0] > 1300:
            return api_error(400, "INVALID_ARGUMENT", "start_offset is past the video length")
        return normal(body)

    with FakeGemini(answer) as fake:
        analysis, _ = run(fake)
    assert 0 < len(analysis.match) < 75


def test_other_sports_are_refused():
    with FakeGemini(lambda body: (200, reply(raw_identity(is_volleyball=False)))) as fake:
        with pytest.raises(WorkerError) as caught:
            run(fake)
        assert caught.value.code == "NOT_VOLLEYBALL"
        assert fake.stages() == ["identify"]


def test_no_rallies_is_not_a_report():
    with FakeGemini(match_player([])) as fake, pytest.raises(WorkerError) as caught:
        run(fake)
    assert caught.value.code == "NOT_VOLLEYBALL"


def test_a_failed_summary_keeps_the_match():
    normal = match_player(TIMES)

    def answer(body):
        return api_error(500, "INTERNAL") if stage_of(body) == "summarize" else normal(body)

    with FakeGemini(answer) as fake:
        analysis, _ = run(fake)
    assert analysis.summary is None
    assert len(analysis.match) == 75


def test_the_cap_stops_a_run():
    with FakeGemini(match_player(TIMES)) as fake, pytest.raises(WorkerError):
        run(fake, cap=0.05)
    assert fake.requests == []


def test_cancelling_sends_nothing_more():
    cancelled = threading.Event()
    cancelled.set()
    with FakeGemini(match_player(TIMES)) as fake, pytest.raises(JobCancelled):
        run(fake, cancelled=cancelled)
    assert fake.requests == []


def test_a_failed_segment_stops_its_running_neighbors():
    running = threading.Barrier(3)

    def answer(body):
        if stage_of(body) == "identify":
            return 200, reply(raw_identity(600))
        if clip_of(body)[1] - clip_of(body)[0] > 300:
            running.wait(10)
        if clip_of(body)[0] == 600:
            return api_error(403, "PERMISSION_DENIED")
        time.sleep(0.5)
        return 200, reply("{", finish="MAX_TOKENS")

    with FakeGemini(answer) as fake, pytest.raises(WorkerError) as caught:
        run(fake)
    assert caught.value.code == "VIDEO_UNAVAILABLE"
    assert fake.stages().count("tag") == 3


def test_a_segment_waiting_for_money_is_not_sent_after_a_failure():
    def answer(body):
        if stage_of(body) == "identify":
            return 200, reply(raw_identity(600))
        time.sleep(0.5)
        return api_error(403, "PERMISSION_DENIED")

    # Enough for one tagging request at a time.
    with FakeGemini(answer) as fake, pytest.raises(WorkerError) as caught:
        run(fake, cap=1.3)
    assert caught.value.code == "VIDEO_UNAVAILABLE"
    assert fake.stages().count("tag") == 1


def test_the_real_failure_is_reported_when_a_stopped_neighbor_ends_first(monkeypatch):
    real_wait = pipeline.wait

    def stopped_first(futures, **options):
        done, _ = real_wait(futures)
        chosen = {f for f in done if isinstance(f.exception(), JobCancelled)}
        return chosen or done, set(futures) - chosen

    monkeypatch.setattr(pipeline, "wait", stopped_first)
    test_a_failed_segment_stops_its_running_neighbors()


def test_a_restarted_job_does_not_pay_twice():
    normal = match_player(TIMES)
    broken = True

    def answer(body):
        if broken and stage_of(body) == "tag" and clip_of(body)[0] > 1300:
            return api_error(503, "UNAVAILABLE")
        return normal(body)

    saved: list[State] = []
    with FakeGemini(answer) as fake:
        with pytest.raises(WorkerError):
            run(fake, checkpoint=Checkpoint(save=saved.append))
        broken = False
        fake.requests.clear()
        analysis, budget = run(fake, checkpoint=Checkpoint(saved[-1]))
    assert fake.stages() == ["tag", "summarize"]
    assert len(analysis.match) == 75
    assert budget.tokens.input == 5000
