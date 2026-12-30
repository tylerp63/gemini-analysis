# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Club and high school volleyball coaches. Often a one-person staff reviewing match film on a laptop, at night or between matches at a tournament. The job: turn a recording into contacts, stats and two or three things to change at the next practice, without hand-tagging. (Confirmed by the owner.)

College and pro analysts, players and parents are secondary at most; do not design for them first.

## Product Purpose
Setpoint Film watches a volleyball match (public YouTube link or uploaded MP4/MOV/WebM), tags every contact in every rally, and computes box scores for both teams and each player. Success: a coach can open a match, jump to the plays that mattered, trust the numbers because each one leads back to film, and correct anything the model got wrong.

## Positioning
Every number is tied to a moment on film. Contacts are tagged by Gemini 4 Neon; statistics are then computed deterministically from those contacts, so editing a tag recalculates the box score. Both teams are covered, not only the coach's own.

## Operating Context
- Input: public YouTube URL or video file, optional clip window, team hints, focus notes, frame sampling (1 or 2 FPS), thinking level.
- Work: watch, step by rally or by 3 seconds, filter contacts, read the shot map and box score, fix or add tags (shortcut N), export CSV or JSON.
- Vocabulary coaches already use: kill, ace, stuff block, dig, sideout, break point, pass rating (0-3), hitting percentage written as .667, zones 1-6, OH / MB / OPP / S / L.

## Capabilities and Constraints
- Contacts: serve, receive, set, attack, block, dig, freeball, fault. FIVB zones 1-6.
- Google sign-in is needed to analyze a match or save edits; the sample match is open to anyone.
- Sold as a subscription (owner's decision): Free 1 match, Team $49 a month for 10, Club $179 a month for 40. Every plan has every feature. `src/plans.js` is the one source for these numbers.
- The site's own Gemini key pays for each analysis, and matches count against the plan. A server with no key falls back to asking each coach for theirs, and counts nothing.
- One plan is one Google sign-in. There are no shared team accounts yet; do not imply them.
- Saved matches live in Firestore. Firebase project and database identifiers, API routes and the export formats must not change.
- The film room is vanilla JS bundled by esbuild from `src/client.js`; no framework.
- Served by `server.js` (Express) and by `backend/app.py` (FastAPI).

## Brand Commitments
- Name: Setpoint Film (renamed from VolleyNeon). No existing logo, palette or typeface is binding.
- The owner asked for a high-quality, premium feel.

## Evidence on Hand
- One synthetic sample match, Pacific Coast VC vs. Sierra Ridge VC: 48 seconds, 8 rallies, 33 contacts, with a rendered top-down court animation (`frontend/demo_match.mp4`). It is a demonstration and must be labelled as a sample.
- Absent, never to be invented: customers, testimonials, accuracy figures, processing times, a "most popular" plan, team logos, match photography.

## Product Principles
1. A number is only useful if it takes you to the play.
2. The coach has the last word: every tag can be corrected.
3. Use the words coaches use; keep model jargon out of the way.
4. Show the product working rather than describing it.
5. Say plainly what is needed (sign-in, matches left, sample data) before someone hits it.

## Accessibility & Inclusion
Team and outcome must never be carried by color alone. Keyboard use of the film room must work. WCAG AA contrast.
