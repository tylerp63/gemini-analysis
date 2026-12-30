# Worker

Python 3.12 on Modal. It takes signed jobs from the web app, analyzes match video with Gemini, cuts highlight
clips, and reports back through signed callbacks. It has no database access. The contract is in
[docs/SPEC.md](../docs/SPEC.md).

## Test

Needs `ffmpeg`. Run from the repository root. No test calls Google, Modal or R2.

```bash
python3.12 -m venv worker/.venv && . worker/.venv/bin/activate
pip install -r worker/requirements-dev.txt
ruff check worker && ruff format --check worker
python -m pytest worker
```

## Try it on a real match

This calls the paid Gemini API. `--max-usd` is a hard cap, and the run stops before it could pass it.

```bash
GEMINI_API_KEY=... python -m worker.eval "https://www.youtube.com/watch?v=VIDEO_ID" \
  --start 10:00 --end 20:00 --max-usd 2 --json result.json
```

It prints every rally, the score of each set, tokens and cost. `--thinking`, `--fps` and `--high-resolution`
change quality and cost. Behind an HTTPS proxy that adds the key, set `GEMINI_API_KEY` to any placeholder.

To compare models on one clip, run `python -m worker.experiment run`, have a person mark the same clip, then run
`python -m worker.experiment score`. The top of `experiment.py` explains both.

A low cap can end a run early or force shorter answers: one tagging request reserves up to about $1.20 while it
runs, and gives back what it did not use.

## Deploy

1. Create a Modal secret named `set-point-film-worker` with `WORKER_SHARED_SECRET` (at least 32 characters, the
   same as the web app), `GEMINI_API_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
   `R2_BUCKET`.
2. From the repository root, run `modal deploy -m worker.app`.
3. Set `WORKER_URL` in the web app to the address printed for `dispatch`.

Optional values in the same secret:

| Name | Default | Meaning |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-4-neon` | Needs a rate in `pricing.py`, or jobs are refused |
| `GEMINI_THINKING_LEVEL` | `high` | `low`, `medium`, `high` or `xhigh`, for tagging |
| `GEMINI_FPS` | `1` | Frames per second for tagging |
| `GEMINI_HIGH_RESOLUTION` | `false` | `true` uses 4 times the tokens per frame |
| `MAX_JOB_COST_USD` | $3 plus $0.15 per minute | Safety stop for one job |
| `R2_ENDPOINT` | From the account id | Only for a bucket with a jurisdiction, such as the EU |

## Layout

| File | Contents |
| --- | --- |
| `app.py` | The Modal app. The only file that imports Modal |
| `web.py`, `signing.py`, `protocol.py` | Dispatch endpoint, signatures, job and result shapes |
| `jobs.py`, `callbacks.py`, `storage.py`, `media.py` | One job from start to finish, callbacks and heartbeat, R2, ffmpeg |
| `pipeline.py`, `gemini.py`, `prompts.py`, `parse.py` | Analysis steps, Gemini client, prompts, checks on model output |
| `timeline.py`, `merge.py`, `totals.py`, `summary.py` | Segments and offsets, joining rallies, counts, checks on the notes |
| `pricing.py`, `config.py`, `errors.py` | Rates and spending cap, settings, failure codes |
| `eval.py` | The command above |

## Behavior worth knowing

- A job id runs once. If Modal moves a running job to another machine, it continues from its last finished
  segment instead of paying for it again.
- A report is all or nothing. If part of the window cannot be tagged, the job fails and the web app returns the
  credit. Missing notes do not fail a job.
- The original upload is deleted only after the web app has accepted the report.
- Contacts the merge step had to change get a confidence of at most 0.5, so the app flags them for review.
- Player names are never kept, only jersey numbers and roles.
