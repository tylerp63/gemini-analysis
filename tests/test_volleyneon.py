from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from backend.app import app
from backend.demo_data import get_demo_session
from backend.gemini_analyzer import (
    GEMINI_MODEL_ID,
    _invoke_gemini_4_neon,
    analyze_uploaded_video,
    analyze_youtube_video,
    canonicalize_youtube_url,
    extract_youtube_id,
)
from backend.models import TaggedEvent
from backend.stats import compute_match_statistics, parse_timestamp_to_seconds


def test_youtube_url_parsing():
    assert extract_youtube_id("https://www.youtube.com/watch?v=9hE5-98ZeCg&t=42s") == "9hE5-98ZeCg"
    assert extract_youtube_id("https://youtu.be/9hE5-98ZeCg?si=abc") == "9hE5-98ZeCg"
    assert extract_youtube_id("https://www.youtube.com/live/9hE5-98ZeCg") == "9hE5-98ZeCg"
    assert canonicalize_youtube_url("https://youtu.be/9hE5-98ZeCg") == "https://www.youtube.com/watch?v=9hE5-98ZeCg"

    with pytest.raises(ValueError):
        canonicalize_youtube_url("https://example.com/not-youtube")


def test_timestamp_parsing_and_demo_stats():
    assert parse_timestamp_to_seconds("02:15") == 135.0
    assert parse_timestamp_to_seconds("01:02:03") == 3723.0

    demo = get_demo_session()
    assert demo.model_used == "gemini-4-neon"
    assert len(demo.rallies) == 8
    assert demo.stats_team_a is not None
    assert demo.stats_team_b is not None

    # Pacific Coast VC wins 5 points (2 kills, 1 ace, 1 stuff block, 1 opponent attack error)
    assert demo.stats_team_a.points_won == 5
    assert demo.stats_team_a.kills == 2
    assert demo.stats_team_a.aces == 1
    assert demo.stats_team_a.stuff_blocks == 1
    assert demo.stats_team_a.earned_points == 4
    assert demo.stats_team_a.sideouts_won == 2
    assert demo.stats_team_a.sideout_opportunities == 2
    assert demo.stats_team_a.sideout_pct == 100.0

    # Sierra Ridge VC wins 3 points (2 kills, 1 PCV service error)
    assert demo.stats_team_b.points_won == 3
    assert demo.stats_team_b.kills == 2
    assert demo.stats_team_b.blocked_attacks == 1
    assert demo.stats_team_b.attack_errors == 2  # 1 blocked + 1 hit out
    assert demo.stats_team_b.attack_attempts == 4
    assert demo.stats_team_b.hitting_pct == 0.0  # (2 - 2) / 4


def test_gemini_4_neon_invocation_follows_model_constraints(monkeypatch):
    captured = {}

    sample_payload = {
        "match_title": "Test Match",
        "team_a": {"name": "Alpha VC", "short_code": "ALP", "jersey_color": "Blue", "initial_court_side": "near"},
        "team_b": {"name": "Beta VC", "short_code": "BET", "jersey_color": "White", "initial_court_side": "far"},
        "tactical_summary": {
            "headline": "Alpha dominates serve-receive.",
            "team_a_strengths": ["Fast tempo"],
            "team_b_strengths": ["Strong digs"],
            "key_adjustments": ["Serve Zone 1"],
            "match_notes": "Clean set.",
        },
        "events": [
            {
                "rally_number": 1,
                "set_number": 1,
                "timestamp": "00:05",
                "team": "team_a",
                "player": "#10 OH",
                "action": "serve",
                "result": "ace",
                "point_winner": "team_a",
                "zone_from": 1,
                "zone_to": 5,
                "description": "Ace down the line",
                "confidence": 0.96,
            }
        ],
    }

    fake_response = SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=SimpleNamespace(
                    parts=[
                        SimpleNamespace(thought=True, text="Verified scoreboard and jersey colors."),
                        SimpleNamespace(thought=False, text=json.dumps(sample_payload)),
                    ]
                )
            )
        ],
        text=json.dumps(sample_payload),
        usage_metadata=SimpleNamespace(
            prompt_token_count=1200,
            candidates_token_count=400,
            thoughts_token_count=600,
            total_token_count=2200,
        ),
    )

    class FakeClient:
        def __init__(self, **kwargs):
            captured["client_kwargs"] = kwargs
            self.models = SimpleNamespace(generate_content=self._generate_content)
            self.files = SimpleNamespace(
                upload=self._upload,
                get=self._get,
                delete=self._delete,
            )

        def _generate_content(self, *, model, contents, config):
            captured["model"] = model
            captured["contents"] = contents
            captured["config"] = config
            return fake_response

        def _upload(self, *, file, config=None):
            captured["uploaded_file"] = file
            return SimpleNamespace(
                name="files/abc123",
                uri="https://generativelanguage.googleapis.com/v1beta/files/abc123",
                mime_type="video/mp4",
                state=SimpleNamespace(name="ACTIVE"),
            )

        def _get(self, *, name):
            return SimpleNamespace(
                name=name,
                uri="https://generativelanguage.googleapis.com/v1beta/files/abc123",
                mime_type="video/mp4",
                state=SimpleNamespace(name="ACTIVE"),
            )

        def _delete(self, *, name):
            captured["deleted_file"] = name

    monkeypatch.setattr("backend.gemini_analyzer.genai.Client", FakeClient)

    # Test YouTube analysis
    yt_session = analyze_youtube_video(
        "https://youtu.be/9hE5-98ZeCg",
        api_key="test-key",
        thinking_level="xhigh",
        fps=2.0,
        clip_start=10,
        clip_end=70,
    )
    assert captured["model"] == GEMINI_MODEL_ID == "gemini-4-neon"
    cfg_dump = captured["config"].model_dump(exclude_none=True)
    # Gemini 4 Neon must NOT receive temperature/top_p/top_k or thinking_budget
    assert "temperature" not in cfg_dump
    assert "top_p" not in cfg_dump
    assert "top_k" not in cfg_dump
    assert cfg_dump["max_output_tokens"] == 65536
    assert cfg_dump["thinking_config"]["thinking_level"].value == "XHIGH"

    # Video part MUST precede text prompt part
    parts = captured["contents"][0].parts
    assert parts[0].file_data.file_uri == "https://www.youtube.com/watch?v=9hE5-98ZeCg"
    assert parts[0].video_metadata.fps == 2.0
    assert parts[1].text is not None

    assert yt_session.thought_summary == "Verified scoreboard and jersey colors."
    assert yt_session.stats_team_a.aces == 1
    assert yt_session.stats_team_a.points_won == 1

    # Test MP4 upload via Files API
    dummy_mp4 = Path("/tmp/test_volleyneon_clip.mp4")
    dummy_mp4.write_bytes(b"\x00\x00\x00\x18ftypmp42")
    try:
        mp4_session = analyze_uploaded_video(
            dummy_mp4,
            public_playback_url="/uploads/test.mp4",
            api_key="test-key",
            thinking_level="high",
        )
        assert mp4_session.source_type == "upload"
        assert captured["deleted_file"] == "files/abc123"
    finally:
        dummy_mp4.unlink(missing_ok=True)


def test_fastapi_endpoints_and_live_recalculation():
    with TestClient(app) as client:
        cfg = client.get("/api/config")
        assert cfg.status_code == 200
        assert cfg.json()["model"] == "gemini-4-neon"

        sess_list = client.get("/api/sessions")
        assert sess_list.status_code == 200
        assert any(s["session_id"] == "demo-match-01" for s in sess_list.json()["sessions"])

        demo = client.get("/api/sessions/demo-match-01").json()
        assert demo["stats_team_a"]["points_won"] == 5

        # Test CSV export
        csv_res = client.get("/api/sessions/demo-match-01/export.csv")
        assert csv_res.status_code == 200
        assert "Pacific Coast VC" in csv_res.text

        # Test homepage & generated demo MP4
        idx_res = client.get("/")
        assert idx_res.status_code == 200
        assert "Setpoint Film" in idx_res.text

        film_res = client.get("/film")
        assert film_res.status_code == 200
        assert "Film room | Setpoint Film" in film_res.text

        vid_res = client.get("/static/demo_match.mp4")
        assert vid_res.status_code == 200
        assert len(vid_res.content) > 10_000
