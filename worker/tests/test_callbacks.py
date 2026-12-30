import json
import time

import httpx
import pytest

from worker.callbacks import CallbackRejected, Callbacks
from worker.errors import WorkerError
from worker.signing import SIGNATURE_HEADER, TIMESTAMP_HEADER, verify

SECRET = "s" * 32
JOB = "6f1f7c1e-0f0e-4a53-9d35-0a1f8f3f2b11"


class App:
    """Records signed callbacks and answers from a list, then with success."""

    def __init__(self, *answers) -> None:
        self.answers = list(answers)
        self.bodies: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert verify(
            SECRET, request.headers[TIMESTAMP_HEADER], request.headers[SIGNATURE_HEADER], request.content
        )
        self.bodies.append(json.loads(request.content))
        answer = self.answers.pop(0) if self.answers else (200, {"ok": True, "applied": True})
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer[0], json=answer[1])

    def callbacks(self, **options) -> Callbacks:
        client = httpx.Client(transport=httpx.MockTransport(self))
        return Callbacks(
            "https://example.com/cb", JOB, SECRET, client=client, sleep=lambda s: None, **options
        )


def test_final_callbacks_retry_until_delivered():
    app = App(httpx.ConnectError("down"), (500, {}), (502, {}))
    assert app.callbacks().completed({"events": []}, {"requests": 1}, 1.23456789)
    assert len(app.bodies) == 4
    assert app.bodies[-1] == {
        "job_id": JOB,
        "type": "completed",
        "result": {"events": []},
        "usage": {"requests": 1},
        "cost_usd": 1.234568,
    }


def test_failures_carry_only_a_safe_message():
    app = App()
    app.callbacks().failed(WorkerError("VIDEO_INVALID", "ffprobe /tmp/secret exit 1"))
    assert app.bodies == [
        {
            "job_id": JOB,
            "type": "failed",
            "code": "VIDEO_INVALID",
            "message": "The file could not be read as a video.",
        }
    ]


def test_a_refused_result_is_not_repeated():
    app = App((400, {}))
    with pytest.raises(CallbackRejected):
        app.callbacks().completed({}, {}, 0)
    assert len(app.bodies) == 1


def test_delivery_gives_up_in_the_end():
    app = App(*[(500, {})] * 20)
    with pytest.raises(RuntimeError):
        app.callbacks().completed({}, {}, 0)
    assert len(app.bodies) == 10


def wait_for(condition, seconds=3.0):
    end = time.monotonic() + seconds
    while time.monotonic() < end and not condition():
        time.sleep(0.01)
    assert condition()


def test_heartbeats_repeat_while_nothing_changes():
    app = App()
    callbacks = app.callbacks(heartbeat=0.03, min_update=0.0)
    callbacks.start()
    callbacks.progress("tagging", 40)
    wait_for(lambda: len(app.bodies) >= 5)
    callbacks.stop()
    count = len(app.bodies)
    time.sleep(0.1)
    assert len(app.bodies) == count
    assert app.bodies[-1] == {"job_id": JOB, "type": "progress", "stage": "tagging", "progress": 40.0}


def test_a_finished_job_stops_the_work():
    app = App((200, {"ok": True, "applied": False}))
    callbacks = app.callbacks(heartbeat=0.02, min_update=0.0)
    callbacks.start()
    wait_for(callbacks.cancelled.is_set)
    callbacks.stop()


def test_the_first_report_is_sent_before_start_returns():
    class Slow(App):
        def __call__(self, request):
            time.sleep(0.2)
            return super().__call__(request)

    app = Slow((200, {"ok": True, "applied": False}))
    callbacks = app.callbacks()
    callbacks.start()
    assert callbacks.cancelled.is_set()
    callbacks.stop()
    assert len(app.bodies) == 1


def test_one_missing_route_does_not_stop_the_work():
    app = App((404, {}), (200, {"applied": True}), (404, {}), (404, {}))
    callbacks = app.callbacks()
    for expected in (False, False, False, True):
        callbacks._send_progress("tagging", 30)
        assert callbacks.cancelled.is_set() is expected
