"""The Modal app: a signed endpoint that starts jobs, and the two functions that run them.

Deploy from the repository root with `modal deploy -m worker.app`. See worker/README.md.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

import modal

APP_NAME = "set-point-film-worker"
SECRET_NAME = "set-point-film-worker"  # noqa: S105 - the name of the secret, not its value
SECRET_KEYS = [
    "WORKER_SHARED_SECRET",
    "GEMINI_API_KEY",
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET",
]

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install_from_requirements(str(Path(__file__).with_name("requirements.txt")))
    .add_local_python_source("worker")
)
app = modal.App(APP_NAME, image=image, include_source=False)
secret = modal.Secret.from_name(SECRET_NAME, required_keys=SECRET_KEYS)

# Entries expire after 7 days without use. A signed dispatch is only valid for 5 minutes, so a job id cannot
# come back after its entry is gone unless the web app signs it again.
claimed_jobs = modal.Dict.from_name("spf-claimed-jobs", create_if_missing=True)
checkpoints = modal.Dict.from_name("spf-checkpoints", create_if_missing=True)

HOUR = 3600


def _logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    # These log full request addresses, which can hold video ids and object keys.
    for name in ("httpx", "httpx2", "google_genai", "botocore", "boto3"):
        logging.getLogger(name).setLevel(logging.WARNING)


# Modal restarts a job on another machine if its container is taken away. Checkpoints make that cheap.
@app.function(secrets=[secret], cpu=8.0, memory=8192, timeout=8 * HOUR, max_containers=8, retries=0)
def analyze_match(payload: dict[str, Any]) -> str:
    from .callbacks import Callbacks
    from .config import AnalysisSettings, shared_secret, storage_from_env
    from .gemini import Gemini
    from .jobs import run_analysis
    from .pipeline import Checkpoint, State
    from .protocol import AnalysisDispatch, parse_dispatch

    _logging()
    job = parse_dispatch(payload)
    assert isinstance(job, AnalysisDispatch)
    job_id = str(job.job_id)
    try:
        saved = checkpoints.get(job_id)
    except Exception as error:
        logging.warning("job=%s checkpoint not read: %s", job_id, type(error).__name__)
        saved = None
    outcome = run_analysis(
        job,
        Callbacks(job.callback_url, job_id, shared_secret()),
        AnalysisSettings.from_env,
        lambda budget, cancelled: Gemini(os.environ.get("GEMINI_API_KEY", ""), budget, cancelled=cancelled),
        storage_from_env,
        Checkpoint(saved if isinstance(saved, State) else None, lambda s: checkpoints.put(job_id, s)),
    )
    checkpoints.pop(job_id, None)
    return outcome


@app.function(secrets=[secret], cpu=4.0, memory=8192, timeout=2 * HOUR, max_containers=8, retries=0)
def make_highlight(payload: dict[str, Any]) -> str:
    from .callbacks import Callbacks
    from .config import shared_secret, storage_from_env
    from .jobs import run_highlight
    from .protocol import HighlightDispatch, parse_dispatch

    _logging()
    job = parse_dispatch(payload)
    assert isinstance(job, HighlightDispatch)
    return run_highlight(job, Callbacks(job.callback_url, str(job.job_id), shared_secret()), storage_from_env)


@app.function(secrets=[secret], timeout=60, max_containers=4)
@modal.concurrent(max_inputs=50)
@modal.asgi_app(label="spf-dispatch")
def dispatch():
    from .config import shared_secret
    from .protocol import AnalysisDispatch, Dispatch
    from .web import build_app

    _logging()

    async def claim(job_id: str) -> bool:
        return await claimed_jobs.put.aio(job_id, True, skip_if_exists=True)

    async def release(job_id: str) -> None:
        await claimed_jobs.pop.aio(job_id, None)

    async def spawn(job: Dispatch) -> None:
        function = analyze_match if isinstance(job, AnalysisDispatch) else make_highlight
        await function.spawn.aio(job.model_dump(mode="json"))

    return build_app(shared_secret, claim, release, spawn)
