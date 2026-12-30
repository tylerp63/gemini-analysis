# VolleyNeon — Gemini 4 Neon Volleyball Game Analyzer & Stats Workstation

VolleyNeon watches **YouTube volleyball matches** or **uploaded MP4/MOV/WebM recordings** using **Gemini 4 Neon (`gemini-4-neon`)**, automatically tags every rally contact chronologically, and computes NCAA/FIVB box-score statistics for both teams and individual players.

## Key Capabilities

- **Dual Video Input Modes**:
  - **YouTube Match URLs**: Passes public YouTube links directly to `gemini-4-neon` with optional clip-window offsets (`start_offset`, `end_offset`) and custom frame sampling (`1 FPS` or `2 FPS`), synchronized with the YouTube IFrame Player API.
  - **MP4 / Video Uploads**: Streams match recordings to the backend, uploads via the **Gemini Files API**, polls until `ACTIVE`, analyzes with `gemini-4-neon`, and serves local frame-accurate HTML5 playback.
- **Gemini 4 Neon (`gemini-4-neon`) Reasoning Engine**:
  - Configurable thinking depth (`low`, `medium`, `high` default, `xhigh`) across the 1M unified context window (`65,536` synchronous output token budget).
  - Constrained structured JSON Schema decoding for deterministic contact tagging (`serve`, `receive`, `set`, `attack`, `block`, `dig`, `freeball`, `fault`) and FIVB court zones (`1–6`).
  - Captures and displays Gemini 4 Neon's rolling reasoning summary and token breakdown.
- **Deterministic Dual-Team & Player Volleyball Box Scores**:
  - **Attacking**: Kills (`K`), Attack Errors (`E`, including stuff-blocked swings), Total Attempts (`TA`), Hitting Efficiency `(K - E) / TA`, Kill %.
  - **Serving & Passing**: Aces (`SA`), Service Errors (`SE`), Serve In-Play %, Serve Receptions (`0–3` scale), and **Pass Rating (`0.00–3.00`)**.
  - **Setting, Blocking & Defense**: Assists (`AST`), Solo/Stuff Blocks (`BLK`), Soft Block Touches (`BT`), Digs (`DIG`).
  - **Match Flow**: Sideout %, First-Ball Sideout count, Break-Point %, Earned Points vs. Unforced Errors, Rally-by-Rally Score Differential Worm, and an interactive **6-Zone SVG Court Shot & Serve Map**.
- **Interactive Coaching Editor & Exports**:
  - Click any event row, timeline marker, rally node, or court shot arrow to jump the video straight to that contact.
  - Add, edit, or delete tags (`+ Tag Contact at Playhead` or press `N`) with instant server-side stats recalculation, and export to **CSV** or **JSON**.

## Quick Start

```bash
pip install -r requirements.txt
export GEMINI_API_KEY="your-paid-tier-gemini-api-key"
uvicorn backend.app:app --host 0.0.0.0 --port 8000
```

> **Note**: Per Google AI Studio specifications, `gemini-4-neon` requires a paid-tier Gemini API project. A built-in playable 8-rally tactical court film (`Pacific Coast VC vs. Sierra Ridge VC`) is preloaded so you can explore the film room immediately.
