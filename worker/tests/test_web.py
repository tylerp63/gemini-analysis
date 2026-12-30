import asyncio
import json

from fastapi.testclient import TestClient

from worker.signing import signed_headers
from worker.web import build_app

from .test_protocol import ANALYSIS, HIGHLIGHT, JOB

SECRET = "s" * 32


class Backend:
    def __init__(self, broken=False):
        self.claimed: set[str] = set()
        self.spawned = []
        self.broken = broken
        app = build_app(lambda: SECRET, self.claim, self.release, self.spawn)
        self.client = TestClient(app)

    async def claim(self, job_id):
        await asyncio.sleep(0)
        if job_id in self.claimed:
            return False
        self.claimed.add(job_id)
        return True

    async def release(self, job_id):
        self.claimed.discard(job_id)

    async def spawn(self, job):
        if self.broken:
            raise RuntimeError("no capacity")
        self.spawned.append(job)

    def post(self, body: bytes, headers=None):
        return self.client.post("/", content=body, headers=headers or signed_headers(SECRET, body))


def test_a_signed_job_is_started_once():
    backend = Backend()
    body = json.dumps(ANALYSIS).encode()
    first, second = backend.post(body), backend.post(body)
    assert (first.status_code, first.json()) == (202, {"job_id": JOB, "duplicate": False})
    assert (second.status_code, second.json()) == (202, {"job_id": JOB, "duplicate": True})
    assert len(backend.spawned) == 1


def test_highlights_are_accepted():
    backend = Backend()
    assert backend.post(json.dumps(HIGHLIGHT).encode()).status_code == 202
    assert backend.spawned[0].kind == "highlight"


def test_unsigned_or_changed_jobs_are_refused():
    backend = Backend()
    body = json.dumps(ANALYSIS).encode()
    assert backend.post(body, {"x-nothing": "1"}).status_code == 401
    assert backend.post(body + b" ", signed_headers(SECRET, body)).status_code == 401
    assert backend.post(body, signed_headers("t" * 32, body)).status_code == 401
    assert backend.post(body, signed_headers(SECRET, body, now=1_700_000_000)).status_code == 401
    assert backend.claimed == set()


def test_malformed_and_large_bodies():
    backend = Backend()
    assert backend.post(b"{}").status_code == 400
    assert backend.post(b"not json").status_code == 400
    assert backend.post(b"x" * 300_000).status_code == 413


def test_a_failed_start_can_be_tried_again():
    backend = Backend(broken=True)
    body = json.dumps(ANALYSIS).encode()
    assert backend.post(body).status_code == 503
    backend.broken = False
    assert backend.post(body).json()["duplicate"] is False


def test_nothing_else_is_served():
    client = Backend().client
    assert client.get("/").status_code == 405
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
