# Setpoint Film

Setpoint Film watches **YouTube volleyball matches** or **uploaded MP4/MOV/WebM recordings** using **Gemini 4 Neon (`gemini-4-neon`)**, automatically tags every rally contact chronologically, and computes NCAA/FIVB box-score statistics for both teams and individual players.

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
  - **Match Flow**: Sideout %, First-Ball Sideout count, Break-Point %, Earned Points vs. Unforced Errors, Rally-by-Rally Score Differential Worm, and an interactive **6-Zone SVG Court Shot & Serve Map** that groups busy matches into routes, with player and set filters.
- **Interactive Coaching Editor & Exports**:
  - Click any contact, timeline marker, rally or court shot to jump the video straight to it. Click any number in the box score to list the contacts behind it and play them back to back.
  - Add, edit, or delete tags (`Tag a contact` or press `N`) with instant stats recalculation, and export to **CSV** or **JSON**.

## Pages

| Path | What it is | Source |
| --- | --- | --- |
| `/` | Front page | `frontend/index.html`, `frontend/css/landing.css`, `src/landing.js` |
| `/pricing` | Plans and billing questions | `frontend/pricing.html`, `frontend/css/landing.css` |
| `/film` | Film room | `frontend/film.html`, `frontend/css/film.css`, `src/client.js` |

Both share `frontend/css/base.css` (tokens and controls), `src/volleyball.js` (stats engine) and `src/plays.js` (stat-to-film links and the court drawing). `/film?analyze=<youtube url>` and `/film?upload=1` open the new-analysis form.

## Quick Start

```bash
npm install
npm run build
export GEMINI_API_KEY="your-paid-tier-gemini-api-key"
npm start
```

`npm run build` bundles `src/` into `frontend/app.js` and `frontend/landing.js`; both are committed, so rebuild after changing `src/`. Run the JavaScript tests with `npm test`.

## Plans and billing

`src/plans.js` holds the plans. `src/billing.js` counts matches and talks to Stripe. Counts live in Firestore under `accounts/{uid}`, which only the server can read or write.

| Variable | What it does |
| --- | --- |
| `GEMINI_API_KEY` | The site pays for analyses and counts them against each coach's plan. Without it, coaches enter their own key and nothing is counted. |
| `STRIPE_SECRET_KEY` | Turns on paid plans. Without it, the free match works and paid plans show as not open yet. |
| `STRIPE_WEBHOOK_SECRET` | Lets Stripe tell the server about renewals, failed cards and cancellations. |
| `PUBLIC_URL` | Your `https://` address, for the return from Stripe. Optional; otherwise taken from the request. |

Create the plans, customer portal and webhook in the Stripe account the key belongs to. It is safe to run again, and refuses a live key unless you add `--live`:

```bash
STRIPE_SECRET_KEY=... npm run stripe:setup -- https://your-site.example
```

To change a price or match count, edit `src/plans.js`, the two public pages (`npm test` checks that they agree), rebuild, and run the setup again. Existing subscribers stay on their old price until you move them in Stripe.

## Python backend

For local use only: it has no sign-in, no plans and no match limits, so do not put it on the internet with your key. The FastAPI backend in `backend/` serves the same pages and needs `fastapi`, `uvicorn`, `google-genai`, `python-multipart`, `av` and `pillow`:

```bash
uvicorn backend.app:app --host 0.0.0.0 --port 8000
```

> **Note**: Per Google AI Studio specifications, `gemini-4-neon` requires a paid-tier Gemini API project. A built-in playable 8-rally tactical court film (`Pacific Coast VC vs. Sierra Ridge VC`) is preloaded so you can explore the film room without signing in.
