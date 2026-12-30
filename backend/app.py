from __future__ import annotations

import asyncio
import csv
import io
import json
import mimetypes
import shutil
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.demo_data import get_demo_session
from backend.demo_video import ensure_demo_video
from backend.gemini_analyzer import (
    GEMINI_MODEL_ID,
    analyze_uploaded_video,
    analyze_youtube_video,
    canonicalize_youtube_url,
    resolve_api_key,
)
from backend.models import MatchAnalysisSession, TaggedEvent, TeamProfile, ThinkingLevel
from backend.stats import enrich_session_with_stats

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"
UPLOADS_DIR = ROOT_DIR / "uploads"
SESSIONS_DIR = ROOT_DIR / "data" / "sessions"
DEMO_VIDEO_PATH = FRONTEND_DIR / "demo_match.mp4"

ALLOWED_VIDEO_MIMES = {
    ".mp4": "video/mp4",
    ".mov": "video/mov",
    ".webm": "video/webm",
    ".mpeg": "video/mpeg",
    ".mpg": "video/mpg",
    ".avi": "video/avi",
    ".wmv": "video/wmv",
    ".3gp": "video/3gpp",
    ".flv": "video/x-flv",
}


class AnalysisJob(BaseModel):
    job_id: str
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    stage: str = "Queued for Gemini 4 Neon..."
    started_at: float = Field(default_factory=time.time)
    elapsed_seconds: float = 0.0
    session_id: Optional[str] = None
    error: Optional[str] = None


JOBS: dict[str, AnalysisJob] = {}


def _save_session(session: MatchAnalysisSession) -> None:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    target = SESSIONS_DIR / f"{session.session_id}.json"
    target.write_text(session.model_dump_json(indent=2), encoding="utf-8")


def _load_session(session_id: str) -> MatchAnalysisSession:
    if not session_id.replace("-", "").replace("_", "").isalnum():
        raise HTTPException(status_code=400, detail="Invalid session ID")
    target = SESSIONS_DIR / f"{session_id}.json"
    if not target.exists():
        if session_id == "demo-match-01":
            demo = get_demo_session()
            _save_session(demo)
            return demo
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found")
    data = json.loads(target.read_text(encoding="utf-8"))
    return enrich_session_with_stats(MatchAnalysisSession.model_validate(data))


def _list_session_summaries() -> list[dict]:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    demo_file = SESSIONS_DIR / "demo-match-01.json"
    if not demo_file.exists():
        _save_session(get_demo_session())

    items: list[dict] = []
    for path in sorted(SESSIONS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            items.append(
                {
                    "session_id": raw["session_id"],
                    "title": raw["title"],
                    "source_type": raw["source_type"],
                    "model_used": raw.get("model_used", GEMINI_MODEL_ID),
                    "thinking_level": raw.get("thinking_level", "high"),
                    "created_at": raw.get("created_at", ""),
                    "team_a_name": raw["team_a"]["name"],
                    "team_b_name": raw["team_b"]["name"],
                    "team_a_code": raw["team_a"]["short_code"],
                    "team_b_code": raw["team_b"]["short_code"],
                    "event_count": len(raw.get("events") or []),
                    "rally_count": len(raw.get("rallies") or []),
                }
            )
        except Exception:
            continue
    return items


@asynccontextmanager
async def lifespan(_app: FastAPI):
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    FRONTEND_DIR.mkdir(parents=True, exist_ok=True)
    ensure_demo_video(DEMO_VIDEO_PATH)
    if not (SESSIONS_DIR / "demo-match-01.json").exists():
        _save_session(get_demo_session())
    yield


app = FastAPI(
    title="Setpoint Film",
    version="1.0.0",
    lifespan=lifespan,
)


class YouTubeAnalyzeRequest(BaseModel):
    youtube_url: str
    thinking_level: ThinkingLevel = "high"
    fps: float = Field(default=1.0, ge=0.2, le=5.0)
    clip_start: Optional[float] = Field(default=None, ge=0.0)
    clip_end: Optional[float] = Field(default=None, ge=0.0)
    team_a_hint: Optional[str] = None
    team_b_hint: Optional[str] = None
    focus_notes: Optional[str] = None


class UpdateEventsRequest(BaseModel):
    events: list[TaggedEvent]


class UpdateTeamsRequest(BaseModel):
    title: Optional[str] = None
    team_a: TeamProfile
    team_b: TeamProfile


@app.get("/api/config")
async def get_config() -> dict:
    return {
        "model": GEMINI_MODEL_ID,
        "api_key_configured": resolve_api_key() is not None,
        "supported_thinking_levels": ["low", "medium", "high", "xhigh"],
        "default_thinking_level": "high",
        "supported_extensions": sorted(ALLOWED_VIDEO_MIMES.keys()),
    }


@app.get("/api/sessions")
async def list_sessions() -> dict:
    return {"sessions": _list_session_summaries()}


@app.get("/api/sessions/{session_id}")
async def get_session(session_id: str) -> MatchAnalysisSession:
    return _load_session(session_id)


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: str) -> dict:
    if session_id == "demo-match-01":
        # Reset demo session to clean baseline instead of deleting permanently
        _save_session(get_demo_session())
        return {"status": "reset", "session_id": session_id}
    target = SESSIONS_DIR / f"{session_id}.json"
    if not target.exists():
        raise HTTPException(status_code=404, detail="Session not found")
    target.unlink()
    return {"status": "deleted", "session_id": session_id}


@app.post("/api/analyze/youtube")
async def start_youtube_analysis(
    req: YouTubeAnalyzeRequest,
    x_gemini_api_key: Optional[str] = Header(default=None),
) -> AnalysisJob:
    api_key = resolve_api_key(x_gemini_api_key)
    if not api_key:
        raise HTTPException(
            status_code=401,
            detail="Missing GEMINI_API_KEY. Connect your Gemini API key using the credential prompt or the API Key button in the top bar.",
        )

    try:
        canonicalize_youtube_url(req.youtube_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if req.clip_start is not None and req.clip_end is not None and req.clip_end <= req.clip_start:
        raise HTTPException(status_code=400, detail="clip_end must be greater than clip_start.")

    job_id = f"job-{uuid.uuid4().hex[:10]}"
    job = AnalysisJob(job_id=job_id, status="running", stage="Initializing Gemini 4 Neon YouTube stream...")
    JOBS[job_id] = job

    def update_stage(msg: str) -> None:
        job.stage = msg

    async def runner() -> None:
        try:
            session = await asyncio.to_thread(
                analyze_youtube_video,
                req.youtube_url,
                api_key=api_key,
                thinking_level=req.thinking_level,
                fps=req.fps,
                clip_start=req.clip_start,
                clip_end=req.clip_end,
                team_a_hint=req.team_a_hint,
                team_b_hint=req.team_b_hint,
                focus_notes=req.focus_notes,
                on_progress=update_stage,
            )
            _save_session(session)
            job.session_id = session.session_id
            job.status = "completed"
            job.stage = "Analysis complete!"
            job.elapsed_seconds = round(time.time() - job.started_at, 1)
        except Exception as exc:
            job.status = "failed"
            job.error = str(exc)
            job.stage = "Analysis failed"
            job.elapsed_seconds = round(time.time() - job.started_at, 1)

    asyncio.create_task(runner())
    return job


@app.post("/api/analyze/upload")
async def start_upload_analysis(
    video: UploadFile = File(...),
    thinking_level: ThinkingLevel = Form(default="high"),
    fps: float = Form(default=1.0),
    clip_start: Optional[float] = Form(default=None),
    clip_end: Optional[float] = Form(default=None),
    team_a_hint: Optional[str] = Form(default=None),
    team_b_hint: Optional[str] = Form(default=None),
    focus_notes: Optional[str] = Form(default=None),
    x_gemini_api_key: Optional[str] = Header(default=None),
) -> AnalysisJob:
    api_key = resolve_api_key(x_gemini_api_key)
    if not api_key:
        raise HTTPException(
            status_code=401,
            detail="Missing GEMINI_API_KEY. Connect your Gemini API key using the credential prompt or the API Key button in the top bar.",
        )

    orig_name = Path(video.filename or "match.mp4").name
    ext = Path(orig_name).suffix.lower() or ".mp4"
    mime_type = ALLOWED_VIDEO_MIMES.get(ext) or video.content_type or mimetypes.guess_type(orig_name)[0] or "video/mp4"
    if not mime_type.startswith("video/"):
        raise HTTPException(status_code=400, detail=f"Unsupported video file type '{ext}'. Please upload an MP4, MOV, or WebM video.")

    if clip_start is not None and clip_end is not None and clip_end <= clip_start:
        raise HTTPException(status_code=400, detail="clip_end must be greater than clip_start.")

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    safe_filename = f"{uuid.uuid4().hex[:12]}{ext}"
    saved_path = UPLOADS_DIR / safe_filename

    with saved_path.open("wb") as out_f:
        shutil.copyfileobj(video.file, out_f)

    playback_url = f"/uploads/{safe_filename}"
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    job = AnalysisJob(job_id=job_id, status="running", stage="Saved video locally; starting Gemini Files API upload...")
    JOBS[job_id] = job

    def update_stage(msg: str) -> None:
        job.stage = msg

    async def runner() -> None:
        try:
            session = await asyncio.to_thread(
                analyze_uploaded_video,
                saved_path,
                public_playback_url=playback_url,
                mime_type=mime_type,
                api_key=api_key,
                thinking_level=thinking_level,
                fps=max(0.2, min(5.0, float(fps))),
                clip_start=clip_start,
                clip_end=clip_end,
                team_a_hint=team_a_hint,
                team_b_hint=team_b_hint,
                focus_notes=focus_notes,
                on_progress=update_stage,
            )
            _save_session(session)
            job.session_id = session.session_id
            job.status = "completed"
            job.stage = "Analysis complete!"
            job.elapsed_seconds = round(time.time() - job.started_at, 1)
        except Exception as exc:
            job.status = "failed"
            job.error = str(exc)
            job.stage = "Analysis failed"
            job.elapsed_seconds = round(time.time() - job.started_at, 1)

    asyncio.create_task(runner())
    return job


@app.get("/api/jobs/{job_id}")
async def get_job_status(job_id: str) -> AnalysisJob:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Analysis job not found")
    if job.status in ("queued", "running"):
        job.elapsed_seconds = round(time.time() - job.started_at, 1)
    return job


@app.put("/api/sessions/{session_id}/events")
async def update_session_events(session_id: str, req: UpdateEventsRequest) -> MatchAnalysisSession:
    session = _load_session(session_id)
    updated = session.model_copy(update={"events": req.events})
    enriched = enrich_session_with_stats(updated)
    _save_session(enriched)
    return enriched


@app.put("/api/sessions/{session_id}/teams")
async def update_session_teams(session_id: str, req: UpdateTeamsRequest) -> MatchAnalysisSession:
    session = _load_session(session_id)
    updates: dict = {
        "team_a": req.team_a.model_copy(update={"id": "team_a"}),
        "team_b": req.team_b.model_copy(update={"id": "team_b"}),
    }
    if req.title and req.title.strip():
        updates["title"] = req.title.strip()
    updated = enrich_session_with_stats(session.model_copy(update=updates))
    _save_session(updated)
    return updated


@app.get("/api/sessions/{session_id}/export.csv")
async def export_session_csv(session_id: str) -> StreamingResponse:
    session = _load_session(session_id)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Set",
            "Rally",
            "Timestamp",
            "Seconds",
            "TeamCode",
            "TeamName",
            "Player",
            "Action",
            "Result",
            "ZoneFrom",
            "ZoneTo",
            "PointWinner",
            f"Score_{session.team_a.short_code}",
            f"Score_{session.team_b.short_code}",
            "Confidence",
            "Description",
        ]
    )
    for ev in session.events:
        t_profile = session.team_a if ev.team == "team_a" else session.team_b
        pw_code = ""
        if ev.point_winner == "team_a":
            pw_code = session.team_a.short_code
        elif ev.point_winner == "team_b":
            pw_code = session.team_b.short_code
        writer.writerow(
            [
                ev.set_number,
                ev.rally_number,
                ev.timestamp,
                ev.timestamp_seconds,
                t_profile.short_code,
                t_profile.name,
                ev.player or "",
                ev.action,
                ev.result,
                ev.zone_from or "",
                ev.zone_to or "",
                pw_code,
                ev.score_team_a,
                ev.score_team_b,
                round(ev.confidence, 2),
                ev.description,
            ]
        )

    filename = f"setpoint_{session.session_id}_events.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/sessions/{session_id}/export.json")
async def export_session_json(session_id: str) -> Response:
    session = _load_session(session_id)
    filename = f"setpoint_{session.session_id}_full.json"
    return Response(
        content=session.model_dump_json(indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
FRONTEND_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
async def serve_index() -> FileResponse:
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend index.html not built yet")
    return FileResponse(index_path)


@app.get("/pricing")
async def pricing():
    page = FRONTEND_DIR / "pricing.html"
    if not page.exists():
        raise HTTPException(status_code=404, detail="Frontend pricing.html not found")
    return FileResponse(page)


@app.get("/film")
async def film_room():
    film_path = FRONTEND_DIR / "film.html"
    if not film_path.exists():
        raise HTTPException(status_code=404, detail="Frontend film.html not found")
    return FileResponse(film_path)
