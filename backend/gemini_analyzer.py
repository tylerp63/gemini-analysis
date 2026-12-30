from __future__ import annotations

import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import parse_qs, urlparse

from google import genai
from google.genai import types

from backend.models import (
    MatchAnalysisSession,
    TacticalSummary,
    TaggedEvent,
    TeamProfile,
    ThinkingLevel,
)
from backend.stats import enrich_session_with_stats, parse_timestamp_to_seconds

GEMINI_MODEL_ID = "gemini-4-neon"

# Streamlined JSON Schema optimized for Gemini 4 Neon Structured Outputs
# (flat structure, required keys with nullable primitives to minimize grammar state branching)
VOLLEYBALL_ANALYSIS_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "match_title": {
            "type": "string",
            "description": "Descriptive title for the volleyball match or segment.",
        },
        "team_a": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Team A name or jersey identifier."},
                "short_code": {"type": "string", "description": "2-4 uppercase letter code."},
                "jersey_color": {"type": "string", "description": "Primary jersey color observed."},
                "initial_court_side": {
                    "type": "string",
                    "description": "Starting side in camera view: near, far, left, or right.",
                },
            },
            "required": ["name", "short_code", "jersey_color", "initial_court_side"],
        },
        "team_b": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Team B name or jersey identifier."},
                "short_code": {"type": "string", "description": "2-4 uppercase letter code."},
                "jersey_color": {"type": "string", "description": "Primary jersey color observed."},
                "initial_court_side": {
                    "type": "string",
                    "description": "Starting side in camera view: near, far, left, or right.",
                },
            },
            "required": ["name", "short_code", "jersey_color", "initial_court_side"],
        },
        "tactical_summary": {
            "type": "object",
            "properties": {
                "headline": {"type": "string"},
                "team_a_strengths": {"type": "array", "items": {"type": "string"}},
                "team_b_strengths": {"type": "array", "items": {"type": "string"}},
                "key_adjustments": {"type": "array", "items": {"type": "string"}},
                "match_notes": {"type": "string"},
            },
            "required": [
                "headline",
                "team_a_strengths",
                "team_b_strengths",
                "key_adjustments",
                "match_notes",
            ],
        },
        "events": {
            "type": "array",
            "description": "Chronological volleyball contacts and rally-ending outcomes across both teams.",
            "items": {
                "type": "object",
                "properties": {
                    "rally_number": {"type": "integer"},
                    "set_number": {"type": "integer"},
                    "timestamp": {
                        "type": "string",
                        "description": "Exact video timestamp in MM:SS or HH:MM:SS format.",
                    },
                    "team": {"type": "string", "enum": ["team_a", "team_b"]},
                    "player": {
                        "type": ["string", "null"],
                        "description": "Jersey number and role if visible, e.g. '#12 OH', or null.",
                    },
                    "action": {
                        "type": "string",
                        "enum": [
                            "serve",
                            "receive",
                            "set",
                            "attack",
                            "block",
                            "dig",
                            "freeball",
                            "fault",
                        ],
                    },
                    "result": {
                        "type": "string",
                        "enum": [
                            "ace",
                            "kill",
                            "assist",
                            "stuff_block",
                            "block_touch",
                            "dig_success",
                            "pass_3",
                            "pass_2",
                            "pass_1",
                            "pass_0",
                            "in_play",
                            "blocked",
                            "error",
                        ],
                    },
                    "point_winner": {
                        "type": ["string", "null"],
                        "enum": ["team_a", "team_b", None],
                        "description": "Set to team_a or team_b ONLY on the final event that ends a rally.",
                    },
                    "zone_from": {
                        "type": ["integer", "null"],
                        "description": "Origin court zone 1-6 (1=right back, 2=right front, 3=middle front, 4=left front, 5=left back, 6=middle back), or null.",
                    },
                    "zone_to": {
                        "type": ["integer", "null"],
                        "description": "Target/landing court zone 1-6 on opponent or own court, or null.",
                    },
                    "description": {
                        "type": "string",
                        "description": "Concise coaching call of the play.",
                    },
                    "confidence": {"type": "number"},
                },
                "required": [
                    "rally_number",
                    "set_number",
                    "timestamp",
                    "team",
                    "player",
                    "action",
                    "result",
                    "point_winner",
                    "zone_from",
                    "zone_to",
                    "description",
                    "confidence",
                ],
            },
        },
    },
    "required": ["match_title", "team_a", "team_b", "tactical_summary", "events"],
}

SYSTEM_INSTRUCTION = """You are an elite NCAA/FIVB volleyball video scout and DataVolley statistician powered by Gemini 4 Neon.
Watch the volleyball video carefully and annotate every visible rally chronologically for BOTH teams (team_a and team_b).

Rules for accurate volleyball scouting:
1. Identify both teams clearly by scoreboard labels, court side (near/far or left/right), and jersey colors. Note libero contrasting jerseys so libero digs/receptions are credited to the right team! If teams switch court sides between sets, continue tracking team_a and team_b consistently by jersey color/name.
2. Tag key contacts in each rally in chronological order with precise MM:SS timestamps:
   - serve: result is 'ace' (unreturnable point), 'error' (net/out/foot fault), or 'in_play'.
   - receive (serve reception): grade pass quality on the 0-3 scale:
     * 'pass_3': perfect in-system pass to target (all attack options open)
     * 'pass_2': good playable pass (2+ attack options)
     * 'pass_1': out-of-system pass (1 predictable high-ball option)
     * 'pass_0': overpass or reception error (when aced, mark the serve as 'ace' and optionally receive as 'pass_0' without double-awarding point_winner).
   - set: mark 'assist' ONLY when the set directly leads to a 'kill'; otherwise 'in_play' or 'error' (ball handling error / double).
   - attack: result is 'kill' (immediate point, including tool off block), 'blocked' (stuff-blocked for opponent point), 'error' (hit out or into net), or 'in_play' (dug or recycled).
   - block: result is 'stuff_block' (immediate point for blocking team), 'block_touch' (soft block kept in play), or 'error' (block net fault or tooled out if fault). Note: when an attack is stuff-blocked, tag the attacker's attack as 'blocked' (point_winner=null) followed by the defender's block as 'stuff_block' (point_winner=blocking team) so both the blocked attack and the stuff block are recorded cleanly without double-counting points!
   - dig: result is 'dig_success' when defending a driven/tipped attack in play, or 'error'.
   - freeball / fault: tag net violations, double contacts, lift, or freeball errors.
3. CRITICAL POINT RULE: Set `point_winner` ('team_a' or 'team_b') on EXACTLY ONE event per rally — the terminal rally-ending event. All preceding touches in that rally MUST have `point_winner` set to null.
4. Use standard volleyball court zones 1 through 6 whenever discernible:
   Zone 1 = Right Back, Zone 2 = Right Front, Zone 3 = Middle Front, Zone 4 = Left Front, Zone 5 = Left Back, Zone 6 = Middle Back.
5. Attribute jersey numbers (e.g. '#7 OH', '#14 MB', '#2 L') whenever legible; if jersey number isn't legible, use role label or null rather than guessing random numbers.
"""


def extract_youtube_id(url: str) -> Optional[str]:
    """Extract canonical 11-character YouTube video ID from watch, youtu.be, shorts, embed, or live URLs."""
    cleaned = url.strip()
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    host = (parsed.netloc or "").lower()

    candidate: Optional[str] = None
    if "youtu.be" in host:
        candidate = parsed.path.lstrip("/").split("/")[0]
    elif "youtube.com" in host or "youtube-nocookie.com" in host:
        if parsed.path == "/watch":
            qs = parse_qs(parsed.query)
            candidate = (qs.get("v") or [None])[0]
        else:
            segments = [s for s in parsed.path.split("/") if s]
            if len(segments) >= 2 and segments[0] in ("shorts", "embed", "live", "v"):
                candidate = segments[1]

    if candidate and re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate):
        return candidate
    return None


def canonicalize_youtube_url(url: str) -> str:
    """Normalize YouTube URLs to https://www.youtube.com/watch?v=<ID> as expected by Gemini API."""
    vid = extract_youtube_id(url)
    if not vid:
        raise ValueError(
            "Invalid YouTube URL. Please provide a public YouTube video link (e.g. https://www.youtube.com/watch?v=...)."
        )
    return f"https://www.youtube.com/watch?v={vid}"


def resolve_api_key(override_key: Optional[str] = None) -> Optional[str]:
    """Resolve Gemini API key from explicit override or environment variables."""
    if override_key and override_key.strip():
        return override_key.strip()
    for env_name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
        val = os.environ.get(env_name, "").strip()
        if val:
            return val
    return None


def build_user_prompt(
    team_a_hint: Optional[str] = None,
    team_b_hint: Optional[str] = None,
    clip_start: Optional[float] = None,
    clip_end: Optional[float] = None,
    focus_notes: Optional[str] = None,
) -> str:
    lines = [
        "Watch this volleyball game footage and generate a complete rally-by-rally event log and tactical scouting breakdown for both teams.",
    ]
    if team_a_hint:
        lines.append(f"- Team A hint from coach: {team_a_hint}")
    if team_b_hint:
        lines.append(f"- Team B hint from coach: {team_b_hint}")
    if clip_start is not None or clip_end is not None:
        s_txt = f"{int(clip_start or 0)}s"
        e_txt = f"{int(clip_end)}s" if clip_end is not None else "end"
        lines.append(f"- Focus strictly on the video window from {s_txt} to {e_txt}. Report timestamps relative to the full video timeline in MM:SS.")
    if focus_notes:
        lines.append(f"- Additional scouting instructions: {focus_notes}")
    lines.append(
        "Ensure every rally has sequential rally_number values, accurate MM:SS timestamps, zone_from/zone_to (1-6) where visible, and point_winner set only on each rally's final contact."
    )
    return "\n".join(lines)


def _build_video_metadata(
    fps: float = 1.0,
    clip_start: Optional[float] = None,
    clip_end: Optional[float] = None,
) -> Optional[types.VideoMetadata]:
    kwargs: dict = {}
    if fps and fps != 1.0:
        kwargs["fps"] = float(fps)
    if clip_start is not None and clip_start > 0:
        kwargs["start_offset"] = f"{int(clip_start)}s"
    if clip_end is not None and clip_end > 0:
        kwargs["end_offset"] = f"{int(clip_end)}s"
    return types.VideoMetadata(**kwargs) if kwargs else None


def _parse_gemini_payload(
    raw_json: str,
    *,
    session_id: str,
    source_type: str,
    source_url: str,
    youtube_video_id: Optional[str],
    thinking_level: ThinkingLevel,
    fps: float,
    clip_start: Optional[float],
    clip_end: Optional[float],
    thought_summary: Optional[str],
    token_usage: dict[str, int],
) -> MatchAnalysisSession:
    payload = json.loads(raw_json)

    ta_raw = payload.get("team_a") or {}
    tb_raw = payload.get("team_b") or {}

    team_a = TeamProfile(
        id="team_a",
        name=ta_raw.get("name") or "Team A",
        short_code=(ta_raw.get("short_code") or "TMA")[:4].upper(),
        jersey_color=ta_raw.get("jersey_color") or "Home Jersey",
        initial_court_side=ta_raw.get("initial_court_side") or "near",
    )
    team_b = TeamProfile(
        id="team_b",
        name=tb_raw.get("name") or "Team B",
        short_code=(tb_raw.get("short_code") or "TMB")[:4].upper(),
        jersey_color=tb_raw.get("jersey_color") or "Away Jersey",
        initial_court_side=tb_raw.get("initial_court_side") or "far",
    )

    tac_raw = payload.get("tactical_summary") or {}
    tactical = TacticalSummary(
        headline=tac_raw.get("headline") or f"{team_a.name} vs. {team_b.name} Film Breakdown",
        team_a_strengths=tac_raw.get("team_a_strengths") or [],
        team_b_strengths=tac_raw.get("team_b_strengths") or [],
        key_adjustments=tac_raw.get("key_adjustments") or [],
        match_notes=tac_raw.get("match_notes") or "",
    )

    events: list[TaggedEvent] = []
    for idx, item in enumerate(payload.get("events") or [], start=1):
        ts_str = str(item.get("timestamp") or "00:00")
        sec = parse_timestamp_to_seconds(ts_str)
        z_from = item.get("zone_from")
        if not isinstance(z_from, int) or not (1 <= z_from <= 6):
            z_from = None
        z_to = item.get("zone_to")
        if not isinstance(z_to, int) or not (1 <= z_to <= 6):
            z_to = None

        pw = item.get("point_winner")
        if pw not in ("team_a", "team_b"):
            pw = None

        conf = item.get("confidence", 0.9)
        try:
            conf_val = max(0.0, min(1.0, float(conf)))
        except (TypeError, ValueError):
            conf_val = 0.9

        events.append(
            TaggedEvent(
                id=f"ev-{idx:04d}",
                rally_number=max(1, int(item.get("rally_number") or 1)),
                set_number=max(1, int(item.get("set_number") or 1)),
                timestamp=ts_str,
                timestamp_seconds=sec,
                team="team_b" if item.get("team") == "team_b" else "team_a",
                player=item.get("player") or None,
                action=item.get("action") if item.get("action") in (
                    "serve", "receive", "set", "attack", "block", "dig", "freeball", "fault"
                ) else "attack",
                result=item.get("result") if item.get("result") in (
                    "ace", "kill", "assist", "stuff_block", "block_touch", "dig_success",
                    "pass_3", "pass_2", "pass_1", "pass_0", "in_play", "blocked", "error"
                ) else "in_play",
                point_winner=pw,
                zone_from=z_from,
                zone_to=z_to,
                description=str(item.get("description") or "").strip() or "Volleyball contact",
                confidence=conf_val,
            )
        )

    session = MatchAnalysisSession(
        session_id=session_id,
        title=payload.get("match_title") or f"{team_a.name} vs. {team_b.name}",
        source_type="youtube" if source_type == "youtube" else "upload",
        source_url=source_url,
        youtube_video_id=youtube_video_id,
        model_used=GEMINI_MODEL_ID,
        thinking_level=thinking_level,
        fps_sampled=fps,
        clip_start_seconds=clip_start,
        clip_end_seconds=clip_end,
        created_at=datetime.now(timezone.utc).isoformat(),
        thought_summary=thought_summary,
        token_usage=token_usage,
        team_a=team_a,
        team_b=team_b,
        tactical_summary=tactical,
        events=events,
    )
    return enrich_session_with_stats(session)


def _invoke_gemini_4_neon(
    client: genai.Client,
    video_part: types.Part,
    prompt_text: str,
    thinking_level: ThinkingLevel = "high",
) -> tuple[str, Optional[str], dict[str, int]]:
    """Call gemini-4-neon with video part placed before prompt text, no sampling params, and structured output."""
    # Note: Per Gemini 4 Neon specs, omit temperature/top_p/top_k and use thinking_level + 65536 max_output_tokens.
    config = types.GenerateContentConfig(
        system_instruction=SYSTEM_INSTRUCTION,
        thinking_config=types.ThinkingConfig(
            thinking_level=thinking_level,
            include_thoughts=True,
        ),
        max_output_tokens=65536,
        response_mime_type="application/json",
        response_json_schema=VOLLEYBALL_ANALYSIS_SCHEMA,
    )

    response = client.models.generate_content(
        model=GEMINI_MODEL_ID,
        contents=[
            types.Content(
                role="user",
                parts=[
                    video_part,
                    types.Part.from_text(text=prompt_text),
                ],
            )
        ],
        config=config,
    )

    thoughts: list[str] = []
    answer_chunks: list[str] = []

    if response.candidates:
        content = response.candidates[0].content
        if content and content.parts:
            for part in content.parts:
                if getattr(part, "thought", False) and part.text:
                    thoughts.append(part.text.strip())
                elif part.text:
                    answer_chunks.append(part.text)

    raw_json = "".join(answer_chunks).strip() or (response.text or "").strip()
    if not raw_json:
        raise RuntimeError("Gemini 4 Neon returned an empty response. Check video visibility or clip window.")

    usage: dict[str, int] = {}
    if response.usage_metadata:
        um = response.usage_metadata
        for field_name, out_key in (
            ("prompt_token_count", "input_tokens"),
            ("candidates_token_count", "output_tokens"),
            ("thoughts_token_count", "thinking_tokens"),
            ("total_token_count", "total_tokens"),
        ):
            val = getattr(um, field_name, None)
            if isinstance(val, int):
                usage[out_key] = val

    thought_summary = "\n\n".join(thoughts) if thoughts else None
    return raw_json, thought_summary, usage


def analyze_youtube_video(
    youtube_url: str,
    *,
    api_key: Optional[str] = None,
    thinking_level: ThinkingLevel = "high",
    fps: float = 1.0,
    clip_start: Optional[float] = None,
    clip_end: Optional[float] = None,
    team_a_hint: Optional[str] = None,
    team_b_hint: Optional[str] = None,
    focus_notes: Optional[str] = None,
    on_progress: Optional[Callable[[str], None]] = None,
) -> MatchAnalysisSession:
    """Analyze a public YouTube volleyball game directly using Gemini 4 Neon."""
    resolved_key = resolve_api_key(api_key)
    if not resolved_key:
        raise PermissionError(
            "GEMINI_API_KEY is not configured. Save your Gemini API key via the credential card or API Key settings."
        )

    canonical_url = canonicalize_youtube_url(youtube_url)
    yt_id = extract_youtube_id(canonical_url)

    if on_progress:
        on_progress(f"Connecting to Gemini 4 Neon ({GEMINI_MODEL_ID}, thinking={thinking_level})...")

    # 15-minute HTTP timeout as recommended by Gemini 4 Neon documentation for deep multimodal reasoning
    client = genai.Client(api_key=resolved_key, http_options={"timeout": 900_000})

    video_meta = _build_video_metadata(fps=fps, clip_start=clip_start, clip_end=clip_end)
    video_part = types.Part(
        file_data=types.FileData(file_uri=canonical_url),
        video_metadata=video_meta,
    )

    prompt_text = build_user_prompt(
        team_a_hint=team_a_hint,
        team_b_hint=team_b_hint,
        clip_start=clip_start,
        clip_end=clip_end,
        focus_notes=focus_notes,
    )

    if on_progress:
        on_progress("Gemini 4 Neon is watching the YouTube game film and tagging rallies...")

    raw_json, thought_summary, token_usage = _invoke_gemini_4_neon(
        client=client,
        video_part=video_part,
        prompt_text=prompt_text,
        thinking_level=thinking_level,
    )

    session_id = f"yt-{uuid.uuid4().hex[:10]}"
    return _parse_gemini_payload(
        raw_json,
        session_id=session_id,
        source_type="youtube",
        source_url=canonical_url,
        youtube_video_id=yt_id,
        thinking_level=thinking_level,
        fps=fps,
        clip_start=clip_start,
        clip_end=clip_end,
        thought_summary=thought_summary,
        token_usage=token_usage,
    )


def analyze_uploaded_video(
    file_path: Path,
    *,
    public_playback_url: str,
    mime_type: str = "video/mp4",
    api_key: Optional[str] = None,
    thinking_level: ThinkingLevel = "high",
    fps: float = 1.0,
    clip_start: Optional[float] = None,
    clip_end: Optional[float] = None,
    team_a_hint: Optional[str] = None,
    team_b_hint: Optional[str] = None,
    focus_notes: Optional[str] = None,
    on_progress: Optional[Callable[[str], None]] = None,
) -> MatchAnalysisSession:
    """Upload an MP4/video file via Gemini Files API, poll until ACTIVE, and analyze with Gemini 4 Neon."""
    resolved_key = resolve_api_key(api_key)
    if not resolved_key:
        raise PermissionError(
            "GEMINI_API_KEY is not configured. Save your Gemini API key via the credential card or API Key settings."
        )

    client = genai.Client(api_key=resolved_key, http_options={"timeout": 900_000})
    video_meta = _build_video_metadata(fps=fps, clip_start=clip_start, clip_end=clip_end)

    uploaded_remote_name: Optional[str] = None
    try:
        if on_progress:
            on_progress("Uploading video to Gemini Files API...")

        uploaded = client.files.upload(
            file=str(file_path),
            config={"mime_type": mime_type, "display_name": file_path.name},
        )
        uploaded_remote_name = uploaded.name

        poll_start = time.monotonic()
        while not uploaded.state or uploaded.state.name == "PROCESSING":
            if time.monotonic() - poll_start > 600:
                raise TimeoutError("Timed out waiting for Gemini Files API to finish processing video.")
            if on_progress:
                on_progress("Gemini Files API is indexing video frames & audio...")
            time.sleep(3)
            uploaded = client.files.get(name=uploaded.name)

        if uploaded.state.name != "ACTIVE":
            raise RuntimeError(f"Gemini Files API processing failed with state: {uploaded.state.name}")

        video_part = types.Part(
            file_data=types.FileData(
                file_uri=uploaded.uri,
                mime_type=uploaded.mime_type or mime_type,
            ),
            video_metadata=video_meta,
        )

        prompt_text = build_user_prompt(
            team_a_hint=team_a_hint,
            team_b_hint=team_b_hint,
            clip_start=clip_start,
            clip_end=clip_end,
            focus_notes=focus_notes,
        )

        if on_progress:
            on_progress(f"Gemini 4 Neon ({thinking_level} thinking) is watching game film and tagging events...")

        raw_json, thought_summary, token_usage = _invoke_gemini_4_neon(
            client=client,
            video_part=video_part,
            prompt_text=prompt_text,
            thinking_level=thinking_level,
        )
    finally:
        if uploaded_remote_name:
            try:
                client.files.delete(name=uploaded_remote_name)
            except Exception:
                pass

    session_id = f"mp4-{uuid.uuid4().hex[:10]}"
    return _parse_gemini_payload(
        raw_json,
        session_id=session_id,
        source_type="upload",
        source_url=public_playback_url,
        youtube_video_id=None,
        thinking_level=thinking_level,
        fps=fps,
        clip_start=clip_start,
        clip_end=clip_end,
        thought_summary=thought_summary,
        token_usage=token_usage,
    )
