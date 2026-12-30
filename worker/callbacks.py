"""Signed callbacks to the web app, with retries and a heartbeat."""

from __future__ import annotations

import logging
import random
import threading
import time
from collections.abc import Callable
from typing import Any

import httpx

from .errors import WorkerError
from .protocol import encode_callback, fit_completed
from .signing import signed_headers

log = logging.getLogger("spf.callbacks")

HEARTBEAT_SECONDS = 60.0
MIN_UPDATE_SECONDS = 5.0
FINAL_ATTEMPTS = 10
GONE = frozenset({404, 410})


class CallbackRejected(Exception):
    """The web app refused the body. Sending it again cannot help."""


class Callbacks:
    """Sends callbacks for one job. A background thread reports progress and doubles as the heartbeat.

    When the web app answers that the job is already finished or gone, `cancelled` is set so the job stops
    spending money.
    """

    def __init__(
        self,
        url: str,
        job_id: str,
        secret: str,
        *,
        client: httpx.Client | None = None,
        cancelled: threading.Event | None = None,
        heartbeat: float = HEARTBEAT_SECONDS,
        min_update: float = MIN_UPDATE_SECONDS,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._url = url
        self._job_id = job_id
        self._secret = secret
        # Redirects are not followed: a signed body goes only to the address in the signed dispatch.
        self._client = client or httpx.Client(timeout=30.0, follow_redirects=False)
        self.cancelled = cancelled or threading.Event()
        self._heartbeat = heartbeat
        self._min_update = min_update
        self._sleep = sleep
        self._state = ("preparing", 1.0)
        self._changed = threading.Event()
        self._stopped = threading.Event()
        self._thread: threading.Thread | None = None
        self._gone = 0

    # --- Progress --------------------------------------------------------------------------------------

    def start(self) -> None:
        """Reports once before any work, so a job that ended while it was queued sets `cancelled` now."""
        self._send_progress(*self._state)
        self._thread = threading.Thread(target=self._run, name="heartbeat", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Ends the heartbeat and waits for it, so no progress arrives after the final callback."""
        self._stopped.set()
        self._changed.set()
        if self._thread:
            self._thread.join(timeout=60)
            self._thread = None

    def progress(self, stage: str, percent: float) -> None:
        percent = round(min(99.0, max(0.0, percent)), 1)
        old_stage, old_percent = self._state
        self._state = (stage, percent)
        if stage != old_stage or percent - old_percent >= 1:
            self._changed.set()

    def _run(self) -> None:
        while not self._stopped.is_set():
            self._changed.wait(self._heartbeat)
            self._changed.clear()
            if self._stopped.is_set():
                return
            stage, percent = self._state
            self._send_progress(stage, percent)
            self._stopped.wait(self._min_update)

    def _send_progress(self, stage: str, percent: float) -> None:
        body = encode_callback(
            {"job_id": self._job_id, "type": "progress", "stage": stage, "progress": percent}
        )
        try:
            response = self._post(body)
        except httpx.HTTPError as error:
            log.warning("job=%s progress not sent: %s", self._job_id, type(error).__name__)
            return
        if response.status_code in GONE:
            # Twice in a row, so one bad deploy or route does not stop a paid job.
            self._gone += 1
            if self._gone >= 2:
                self.cancelled.set()
            return
        self._gone = 0
        if response.is_success and self._applied(response) is False:
            log.info("job=%s is already finished in the web app", self._job_id)
            self.cancelled.set()
        elif not response.is_success:
            log.warning("job=%s progress answered %d", self._job_id, response.status_code)

    # --- Final callbacks -------------------------------------------------------------------------------

    def completed(self, result: dict[str, Any], usage: dict[str, Any], cost_usd: float) -> bool:
        payload = {
            "job_id": self._job_id,
            "type": "completed",
            "result": result,
            "usage": usage,
            "cost_usd": round(cost_usd, 6),
        }
        return self._deliver(fit_completed(payload))

    def failed(self, error: WorkerError) -> bool:
        payload = {
            "job_id": self._job_id,
            "type": "failed",
            "code": error.code,
            "message": error.safe_message,
        }
        return self._deliver(encode_callback(payload))

    def _deliver(self, body: bytes) -> bool:
        """True when the web app applied it. Raises after the last attempt."""
        last = "no attempt"
        for attempt in range(FINAL_ATTEMPTS):
            if attempt:
                self._sleep(min(60.0, 2.0**attempt) * random.uniform(0.7, 1.3))
            try:
                response = self._post(body)
            except httpx.HTTPError as error:
                last = type(error).__name__
                continue
            if response.is_success:
                return self._applied(response) is not False
            last = f"status {response.status_code}"
            log.warning("job=%s final callback answered %d", self._job_id, response.status_code)
            if response.status_code in GONE and attempt >= 2:
                return False
            if response.status_code in (400, 413, 422):
                raise CallbackRejected(last)
        raise RuntimeError(f"the final callback was not delivered: {last}")

    def _post(self, body: bytes) -> httpx.Response:
        # Signed again on every attempt, because a signature is only valid for five minutes.
        headers = {"content-type": "application/json", **signed_headers(self._secret, body)}
        return self._client.post(self._url, content=body, headers=headers)

    @staticmethod
    def _applied(response: httpx.Response) -> bool | None:
        try:
            value = response.json()
        except ValueError:
            return None
        return value.get("applied") if isinstance(value, dict) else None
