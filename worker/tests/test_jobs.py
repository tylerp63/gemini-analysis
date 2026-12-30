"""Whole jobs: real ffmpeg, the real Gemini SDK against a local server, and recorded callbacks."""

import httpx
import pytest

from worker.config import AnalysisSettings
from worker.gemini import Gemini
from worker.jobs import run_analysis, run_highlight
from worker.media import probe
from worker.protocol import parse_dispatch

from .fake_gemini import FakeGemini, api_error, match_player, stage_of
from .helpers import FolderStorage
from .test_callbacks import App
from .test_protocol import ANALYSIS, HIGHLIGHT

SOURCE, PLAYBACK = "users/U/matches/M/source", ANALYSIS["playback_key"]
UPLOAD = {**ANALYSIS, "source": {"type": "upload", "key": SOURCE}, "window": {"start": 12.5, "end": 36}}
YOUTUBE = {**ANALYSIS, "window": {"start": 600, "end": 900}}


def run(fake, app, job, storage=None, settings=AnalysisSettings):
    def no_storage():
        raise AssertionError("YouTube jobs must not touch storage")

    return run_analysis(
        parse_dispatch(job),
        app.callbacks(),
        settings,
        lambda budget, cancelled: Gemini(
            "dummy", budget, base_url=fake.url, cancelled=cancelled, sleep=lambda s: None
        ),
        (lambda: storage) if storage else no_storage,
    )


@pytest.fixture
def storage(tmp_path, source_video):
    store = FolderStorage(tmp_path / "bucket")
    store.put(SOURCE, source_video)
    return store


def test_an_upload_from_start_to_finish(storage):
    # Gemini sees the trimmed file, so it reports a rally at 0:04 for source second 16.5.
    app = App()
    with FakeGemini(match_player([(4, "a"), (15, "b")])) as fake:
        assert run(fake, app, UPLOAD, storage) == "completed"
        assert fake.deleted == list(fake.files)
        assert list(fake.files.values()) == [storage.root.joinpath(PLAYBACK).stat().st_size]
    final = app.bodies[-1]
    assert final["type"] == "completed"
    result = final["result"]
    assert [e["t"] for e in result["events"]] == [16.5, 18.5, 20.5, 27.5, 29.5, 31.5]
    assert result["duration_seconds"] == pytest.approx(40, abs=0.1)
    assert result["playback_key"] == PLAYBACK
    assert final["cost_usd"] > 0
    assert storage.log == [("download", SOURCE), ("upload", PLAYBACK), ("delete", SOURCE)]
    assert probe(storage.root / PLAYBACK).duration == pytest.approx(23.5, abs=0.1)
    assert all(b["type"] == "progress" for b in app.bodies[:-1])


def test_a_failed_upload_keeps_the_original_and_can_run_again(storage):
    normal = match_player([(4, "a")])
    broken = True

    def answer(body):
        return api_error(503, "UNAVAILABLE") if broken and stage_of(body) == "tag" else normal(body)

    app = App()
    with FakeGemini(answer) as fake:
        assert run(fake, app, UPLOAD, storage) == "failed"
        assert app.bodies[-1]["code"] == "AI_UNAVAILABLE"
        assert fake.deleted == list(fake.files)
        assert storage.metadata(SOURCE) is not None
        broken = False
        storage.log.clear()
        assert run(fake, app, UPLOAD, storage) == "completed"
    assert storage.log == [("download", PLAYBACK), ("delete", SOURCE)]
    assert app.bodies[-1]["result"]["duration_seconds"] == pytest.approx(40, abs=0.1)
    assert app.bodies[-1]["result"]["events"][0]["t"] == 16.5


def test_a_missing_or_broken_upload(tmp_path):
    store = FolderStorage(tmp_path / "bucket")
    app = App()
    with FakeGemini(match_player([])) as fake:
        run(fake, app, UPLOAD, store)
        assert app.bodies[-1]["code"] == "VIDEO_UNAVAILABLE"
        junk = tmp_path / "junk"
        junk.write_bytes(b"\x00" * 5000)
        store.put(SOURCE, junk)
        run(fake, app, UPLOAD, store)
        assert app.bodies[-1]["code"] == "VIDEO_INVALID"
        assert fake.requests == []


def test_a_youtube_job_uses_source_times():
    app = App()
    with FakeGemini(match_player([(650, "a"), (700, "b")])) as fake:
        assert run(fake, app, YOUTUBE) == "completed"
        assert fake.files == {}
    result = app.bodies[-1]["result"]
    assert [e["t"] for e in result["events"]][::3] == [650, 700]
    assert (result["duration_seconds"], result["playback_key"]) == (None, None)


def test_a_job_that_ended_in_the_queue_does_no_work():
    app = App((200, {"ok": True, "applied": False}))
    with FakeGemini(match_player([(650, "a")])) as fake:
        assert run(fake, app, YOUTUBE) == "cancelled"
        assert fake.requests == []
    assert [b["type"] for b in app.bodies] == ["progress"]


def test_a_lost_first_report_does_not_stop_the_job():
    app = App(httpx.ConnectError("down"))
    with FakeGemini(match_player([(650, "a")])) as fake:
        assert run(fake, app, YOUTUBE) == "completed"


def test_a_rejected_result_is_reported_as_a_failure():
    class Strict(App):
        def __call__(self, request):
            response = super().__call__(request)
            if self.bodies[-1]["type"] == "completed":
                response.status_code = 400
            return response

    app = Strict()
    with FakeGemini(match_player([(650, "a")])) as fake:
        assert run(fake, app, YOUTUBE) == "failed"
    assert app.bodies[-1]["type"] == "failed"
    assert app.bodies[-1]["code"] == "INTERNAL"


def test_a_bad_setting_is_reported():
    app = App()
    with FakeGemini(match_player([])) as fake:
        run(fake, app, YOUTUBE, settings=lambda: AnalysisSettings.from_env({"GEMINI_FPS": "99"}))
    assert app.bodies[-1]["code"] == "INTERNAL"


def test_a_highlight_job(storage, tmp_path):
    app = App()
    with FakeGemini(match_player([(4, "a")])) as fake:
        run(fake, app, UPLOAD, storage)
    job = parse_dispatch({**HIGHLIGHT, "clips": [{"start": 2, "end": 4, "label": ""}]})
    assert run_highlight(job, app.callbacks(), lambda: storage) == "completed"
    assert app.bodies[-1]["result"] == {"output_key": HIGHLIGHT["output_key"]}
    assert probe(storage.root / HIGHLIGHT["output_key"]).duration == pytest.approx(2, abs=0.1)
