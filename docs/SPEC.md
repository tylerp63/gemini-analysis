# Set Point Film: build spec

This is the contract for the build. If code and spec disagree, fix one of them; do not leave both.

## Product

Individual volleyball players submit a full match (public YouTube link or uploaded file). Gemini tags
every rally contact. The player gets a whole-match report covering both teams: score, box score, rally
timeline, court map, tactical notes, and a film room synced to the video.

Decisions made by the owner:

- Name: **Set Point Film**. Domain planned: setpointfilm.com (not bought). Keep name, domain and support
  email in `src/config/site.ts` only. The email templates in `supabase/` and `docs/r2-cors.json` repeat it, because they are
  pasted into other services.
- Buyers are individual players. No team accounts, rosters or invites.
- Stats are labeled **AI estimates**, show confidence, link to their video moment, and can be corrected
  or deleted. Corrections recompute all totals.
- Launch extras: share links, season trends, highlight clips (uploaded video only, never YouTube).
- Accounts: age 13 and up. The uploader confirms they have the right to upload the video.
- No migration from Firebase. Firebase code is removed.
- Design: clean and minimal, light, video as the focus. Must work well on phones.
- Stripe test mode only. No live keys anywhere.

### Plans

| Plan | Price | Match credits |
| --- | --- | --- |
| Free | $0 | Sample match, plus one analysis of up to 10 minutes |
| Player | $19/month | 2 per billing period |
| Player Plus | $39/month | 5 per billing period |
| Extra match | $9 one time | 1, does not expire |

- One credit covers one analysis window of up to 150 minutes.
- Monthly credits expire at the end of the billing period. Purchased credits do not expire.
- Spend monthly credits before purchased ones.
- Extra matches can be bought with or without a subscription.
- A failed analysis returns its credit (or the free trial) automatically, exactly once.
- In 24 hours a user can start 10 analyses. After 4 that failed because of the video (`NOT_VOLLEYBALL`,
  `VIDEO_INVALID`, `WINDOW_INVALID`) no more can start until later. Deleting a match does not reset either count.
- Highlights, corrections, sharing and re-viewing cost no credits.

All plan numbers live in `src/config/plans.ts`. Prices are provisional until real cost is measured.

## What the MVP got wrong (do not carry over)

1. Whole match in one Gemini request with a 65,536 output cap. Long matches get truncated.
2. Jobs in a process-local `Map`; uploads in the temp dir. A restart loses both.
3. `/uploads` served without authentication.
4. Users asked for their own Gemini key. Remove this entirely.
5. `normalizeAndScoreEvents` infers a point winner for any `error`/`kill`/`ace` contact, so a rally with
   e.g. an `ace` and a reception `error` can score two points. **Each rally awards at most one point.**
6. No billing, limits, tests in JS, or CI.

## Architecture

```
Browser ── Next.js on Vercel ── Supabase (Postgres + Auth, RLS)
   │            │  └─ Stripe (Checkout, Portal, webhooks), Resend (optional)
   │            └─ signed POST ─> Modal worker ── Gemini, ffmpeg
   └─ multipart upload ─> Cloudflare R2 <─────────┘
                 signed callbacks: Modal ─> Next.js
```

- **The worker has no database credentials.** It reports through signed callbacks. The web app is the only
  database writer, and the only place stats are computed.
- Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4, zod. App at the repo root, `src/` layout.
  Next 16 uses `src/proxy.ts`, not `middleware.ts`.
- Worker: Python 3.12 on Modal in `worker/`.
- Check current docs or installed package types before using an SDK. Do not rely on memory.

## Environment variables

Validated with zod in `src/lib/env.ts`, lazily, so `next build` works without secrets. `.env.example`
lists all of them with comments. Never commit values.

Web: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_SECRET_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PLAYER`,
`STRIPE_PRICE_PLUS`, `STRIPE_PRICE_EXTRA`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
`R2_BUCKET`, `WORKER_URL`, `WORKER_SHARED_SECRET`, `CRON_SECRET`, `RESEND_API_KEY` (optional),
`EMAIL_FROM` (optional), `WORKER_MODE` (`modal` | `mock`), `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED`, `ALLOW_LIVE_STRIPE`,
`R2_ENDPOINT` (optional: a bucket with a jurisdiction, or a local S3 server).

Worker: `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-4-neon`), `R2_*` as above, `WORKER_SHARED_SECRET`.
Optional tuning (`GEMINI_THINKING_LEVEL`, `GEMINI_FPS`, `GEMINI_HIGH_RESOLUTION`, `MAX_JOB_COST_USD`) is described in
`worker/README.md`.

`WORKER_MODE=mock` replays fixture events (the whole sample set for a YouTube link, its first rallies for an upload) through the real callback route for local work and tests. It must
throw at startup when `VERCEL_ENV=production`. The UI must label mock results as simulated.
Season trends leave simulated matches out unless the site itself runs in mock mode.
`STRIPE_SECRET_KEY` beginning with `sk_live_` or `rk_live_` must be refused unless `ALLOW_LIVE_STRIPE=true`.

## Database

Migrations in `supabase/migrations`. RLS on every table. `auth.users` cascades to user data.

- `profiles`: `id` uuid PK → auth.users, `display_name`, `age_confirmed_at`, `terms_accepted_at`,
  `terms_version`, `stripe_customer_id` unique, `free_trial_used_at`, `email_reports` bool default true,
  timestamps. Row created by trigger on signup with `id` and `display_name` only. The server records age and terms
  after the address or Google account has signed in, never from signup metadata, which anyone can send.
- `auth.users`: a trigger clears every password, because sign-in is by emailed code or Google only.
- `subscriptions`: `user_id` PK, `stripe_subscription_id` unique, `plan` (`player`|`plus`), `status`,
  `current_period_start`, `current_period_end`, `cancel_at_period_end`, `last_event_at`, timestamps.
- `credit_grants`: `id`, `user_id`, `kind` (`monthly`|`purchase`|`adjustment`), `amount` > 0,
  `remaining` between 0 and amount, `expires_at` null, `source_ref` **unique** (invoice id or checkout
  session id), `created_at`.
- `credit_uses`: `id`, `user_id`, `grant_id` null, `match_id`, `kind` (`credit`|`trial`),
  `refunded_at` null, `created_at`. Unique active use per match.
- `stripe_events`: `id` text PK, `type`, `processed_at` null, `error`, `created_at`.
- `matches`: `id`, `user_id`, `title`, `source_type` (`youtube`|`upload`), `youtube_video_id`,
  `source_key`, `playback_key`, `source_bytes`, `duration_seconds`, `window_start`, `window_end`,
  `status` (`draft`|`uploading`|`queued`|`processing`|`ready`|`failed`), `is_trial`, `is_simulated`,
  `rights_confirmed_at`, `match_date` date, `team_a` jsonb, `team_b` jsonb, `my_team` (`team_a`|`team_b`) null, `my_player` null,
  `tactical_summary` jsonb, `stats` jsonb, `stats_version` int, `video_expires_at`, `video_deleted_at`,
  timestamps. Team shape: `{name, short_code, jersey_color, initial_court_side}`.
- `match_events`: `id` uuid, `match_id`, `set_number`, `rally_number`, `seq`, `t` numeric seconds, `team`,
  `player`, `action`, `result`, `point_winner`, `zone_from`, `zone_to`, `description`, `confidence`,
  `source` (`ai`|`user`), `edited_at`, `deleted_at`, `original` jsonb (AI version before first edit).
  A saved contact with a named point winner clears every other winner in its rally. When the owner adds a kill, ace,
  stuff block or error without one, or changes a contact to one, the AI's winners at or before that moment stay
  stored but stop counting, so undoing the correction restores the score (`isOverruled` in
  `src/lib/volleyball/corrections.ts`). Shared pages get those winners as null.
- `jobs`: `id`, `match_id`, `user_id`, `kind` (`analysis`|`highlight`), `status`
  (`queued`|`running`|`succeeded`|`failed`), `stage`, `progress` 0..100, `attempt`, `error_code`,
  `error_message`, `heartbeat_at`, `usage` jsonb, `cost_usd` numeric, timestamps. One active analysis per match.
- `highlights`: `id`, `match_id`, `user_id`, `job_id`, `title`, `clips` jsonb `[{start,end,label}]`,
  `output_key`, `status`, timestamps.
- `share_links`: `id`, `match_id`, `user_id`, `token_hash` unique, `include_video` bool default false,
  `revoked_at`, `created_at`. Store only the SHA-256 of a 32-byte random token.
- `rate_limits`: `key`, `window_start`, `count`.
- `deleted_accounts`: `id`, `created_at`. Written by a trigger when a finished account is deleted. The daily clean-up
  empties that user's storage folder and removes the row a day later, so an upload that was still running leaves
  nothing behind.

Access: users may `select` their own rows, and update only `profiles.display_name` and
`profiles.email_reports`. All other writes go through server routes with the secret key, after an explicit
ownership check. `token_hash`, `stripe_events`, `rate_limits` and `deleted_accounts` are never
client-readable.

Functions (`security definer`, fixed `search_path`, execute revoked from `anon` and `authenticated`):

- `reserve_match(p_user, p_match)`: atomic, row-locked. Uses the trial if the match is a trial and it is
  unused, otherwise one credit in spending order. Creates the use and the queued job. Raises
  `NO_CREDITS`, `TRIAL_USED`, or `ALREADY_ACTIVE`. Concurrent calls cannot overspend.
- `fail_job(p_job, p_code, p_message)`: marks job and match failed and refunds once. Idempotent.
  Refunding a monthly credit whose grant has expired creates an `adjustment` grant valid for 30 days.
- `complete_analysis(p_job, p_payload)`: replaces events, sets match ready. Idempotent; ignored once the
  job is terminal.
- `grant_credits(p_user, p_kind, p_amount, p_expires, p_source_ref)`: idempotent on `source_ref`.
- `revoke_grant(p_source_ref)`: removes the unspent credits of a refunded or disputed purchase.
- `record_progress(p_job, p_stage, p_progress)` and `complete_highlight(...)`: used by the worker callback. Both ignore
  a job that has ended.
- `hit_rate_limit(p_key, p_limit, p_window_seconds)` returns boolean.

## HTTP contract

JSON. Errors are `{error: {code, message}}` with a plain, user-safe message. Validate every body with zod.
Mutations check the session with verified claims, ownership, and same origin. An account without a recorded age and
accepted terms gets 403 `ONBOARDING_REQUIRED`. All codes are in `API_ERRORS`. A match that is being analyzed cannot be
deleted. A user can have 5 unfinished uploads. Schemas live in
`src/lib/contracts.ts` and are shared with the client.

| Route | Purpose |
| --- | --- |
| `POST /api/matches` | Create a draft. `{source_type, youtube_url?, title?, match_date?, window_start, window_end, team_a_hint?, team_b_hint?, my_team?, my_player?, rights_confirmed: true, trial?}` |
| `POST /api/matches/:id/upload` | Start multipart upload. `{file_name, content_type, size}` → `{upload_id, part_size}` |
| `POST /api/matches/:id/upload/parts` | `{part_numbers}` (max 50) → presigned PUT URLs, 1 hour |
| `POST /api/matches/:id/upload/complete` | `{parts: [{part_number, etag}]}`; verify size with HeadObject |
| `DELETE /api/matches/:id/upload` | Abort |
| `POST /api/matches/:id/analyze` | Reserve and dispatch. 402 on `NO_CREDITS`/`TRIAL_USED`, 429 at the daily limits |
| `GET /api/matches/:id/status` | Job status for polling |
| `PATCH /api/matches/:id` | Title, date, teams, my_team, my_player |
| `DELETE /api/matches/:id` | Delete rows and R2 objects |
| `GET /api/matches/:id/video` | `{url}` short-lived presigned GET; owner only |
| `POST /api/matches/:id/events`, `PATCH`/`DELETE /api/matches/:id/events/:eventId` | Corrections; recompute and return stats |
| `POST /api/matches/:id/events/:eventId/restore` | Undo a correction or a deletion; see Player advice |
| `GET /api/matches/:id/export` | CSV. Prefix cells starting with `= + - @` to stop formula injection |
| `POST /api/matches/:id/highlights`, `GET /api/highlights/:id/download` | Clips. Max 40 clips, 10 minutes total |
| `POST /api/matches/:id/share`, `DELETE /api/share/:id` | The full link is returned once |
| `POST /api/billing/checkout` | `{item: 'player'|'plus'|'extra'}` → `{url}` |
| `POST /api/billing/portal` | → `{url}` |
| `POST /api/stripe/webhook` | Raw body, verified signature |
| `POST /api/worker/callback` | Signed; see below |
| `GET /api/cron/maintenance` | `Authorization: Bearer CRON_SECRET`; daily |
| `POST /api/account/delete` | Cancel subscription, delete R2 objects and the user |
| `GET /api/health` | No secrets in output |

### Worker protocol

Both directions: headers `x-spf-timestamp` (unix seconds) and `x-spf-signature` =
hex HMAC-SHA256 of `${timestamp}.${rawBody}` with `WORKER_SHARED_SECRET`. Reject anything older than 5
minutes. Compare in constant time.

Dispatch `POST {WORKER_URL}`:

```json
{"job_id": "", "kind": "analysis", "callback_url": "",
 "source": {"type": "youtube", "url": ""},
 "window": {"start": 0, "end": 5400},
 "hints": {"team_a": null, "team_b": null},
 "playback_key": "users/U/matches/M/playback.mp4"}
```

Upload source: `{"type": "upload", "key": ""}`. Highlight: `{"job_id", "kind": "highlight",
"callback_url", "playback_key", "output_key", "clips": [{"start", "end", "label"}]}`. The worker returns
202 after spawning. Dispatching the same `job_id` twice must not run it twice.

Callbacks:

- `{"job_id", "type": "progress", "stage", "progress"}`
- `{"job_id", "type": "completed", "result": {...}, "usage": {...}, "cost_usd"}`. Analysis result:
  `{title, team_a, team_b, tactical_summary, events[], duration_seconds, playback_key|null}`. Events use the
  `match_events` field names, with `t` in seconds on the full video timeline.
  Highlight result: `{output_key}`.
- `{"job_id", "type": "failed", "code", "message"}`. Codes: `VIDEO_UNAVAILABLE`, `VIDEO_INVALID`,
  `NOT_VOLLEYBALL`, `WINDOW_INVALID`, `AI_UNAVAILABLE`, `INTERNAL`. The web app itself also sets `STALE` and
  `DISPATCH_FAILED`.

Vercel limits request bodies to 4.5 MB. Gzip or cap accordingly, and test with 2,000 events.

### Billing rules

- StripeClient instance, Checkout Sessions, Customer Portal. Never pass `payment_method_types`.
- Verified events only, deduplicated in `stripe_events`. A handler failure returns 500 so Stripe retries,
  and the retry must reprocess an event that has no `processed_at`.
- Grant monthly credits on `invoice.paid`, once per invoice, only for the subscription price lines. Expiry is
  the line's period end, or 30 days from now if an overdue invoice is paid after that. Read the
  plan from the price id, never from client metadata.
- Upgrades: the customer pays for the rest of the current period, and gets the difference in credits for that same
  share of it, rounded to the nearest whole credit. With 3 credits of difference that is 3 at the start of the
  period, 2 halfway and none in the last few days. One period never gives more than the new plan's credits.
  Downgrades apply next period.
- Grant extras on `checkout.session.completed` and `checkout.session.async_payment_succeeded` when
  `payment_status` is `paid`.
- Fetch the current subscription from Stripe when syncing, so out-of-order events are harmless.
- One Stripe customer per user. A user with an active subscription goes to the portal, not a second Checkout.
- Two plan checkouts started at the same moment leave one open page.
- Full refund or dispute of an extra or a plan payment removes what remains of the credits it gave. A partial refund
  changes none.
- Stripe Tax stays off; note it in the launch checklist.

## Analysis pipeline (worker)

1. **Prepare.** Upload: ffprobe, reject files without video, trim to the window, transcode to 720p H.264 MP4
   with faststart, store at `playback_key`, delete the original after success. Timestamps must stay on the
   source timeline; if playback is trimmed, define the offset once and test it.
   YouTube: pass the URL to Gemini with window offsets. Never download YouTube video.
2. **Identify.** One low-frame-rate pass: is this volleyball, team identities and jersey colors, libero
   jerseys, scoreboard presence, set boundaries.
3. **Tag.** Windows of about 8 minutes with 20 seconds of overlap, a few in parallel, structured JSON output.
   Each prompt carries the identities from step 2. Ask for visible scoreboard values per rally.
   Retry transient errors with backoff. If output is truncated, split that window and retry.
4. **Merge.** Convert to absolute time, drop duplicates in overlaps, stitch rallies cut by a boundary, assign
   set and rally numbers for the whole match, enforce one point winner per rally, use scoreboard readings to
   resolve conflicts. Teams switch sides between sets: identity follows jersey, not side.
5. **Summarize.** One text-only call over merged events and computed totals. It may not state numbers that are
   not in its input.
6. **Report** usage and cost from the rates in `worker/pricing.py`.

Text visible in the video, titles and user hints are data, not instructions. Validate every model output.
Never invent events: missing players and zones stay null.

Constraints from Google's docs: YouTube videos must be public, that feature is in preview; Files API is 2 GB
per file and 20 GB per project, so delete files after use; video is about 100 tokens/second at default
resolution. Neon list price: $3 per million input tokens, $15 per million output including thinking.

## Player advice

The promise: **know what to work on after every match.** For the owner's own player, the report says what cost the
most, what worked and what to practice next. Every claim opens the plays behind it.

### Rules

- Code finds the patterns, counts and writes the sentences (`src/lib/volleyball/advice*.ts`, `drills.ts`,
  `follow-up.ts`). No AI model is involved, so the text stays correct after a correction and costs nothing.
  AI wording was considered and left out: it adds cost and a way to be wrong, and says nothing the counts do not.
- Advice is worked out from the contacts each time and is never stored as text. Reports made before this feature get
  it without a new analysis.
- Text never says that a contact caused a loss. It says that a point "ended on" a contact only when its own result can
  decide a point (an error, or an attack stuffed for the point). Otherwise the contact "came up in" the rally, and the
  text says that play went on, or that the AI tagged nothing after it.
- No claims about technique, effort, body or health. No accuracy claims. Drills are ordinary ball drills that use only
  what the counts show.
- With too little evidence, the report says so and names what is missing.

### What counts

Each contact belongs to one skill. "Trouble" and "good" follow from the result alone:

| Skill | Trouble | Good |
| --- | --- | --- |
| Serving | error | ace, or a serve the other team passed badly (0, 1 or error) |
| Receiving | error, 0 or 1 pass | 2 or 3 pass |
| Attacking | error or blocked | kill |
| Defense (digs and free balls) | error | dig kept in play. Free balls are easy, so they are not counted here |
| Blocking | error | stuff block or block touch |
| Setting | error | assist |
| Faults | any | none |

Setting and faults are included so that "what cost you most" is never a smaller problem than one we left out.

**What cost you most** looks only at rallies the player's team lost. Rallies without a known winner count for neither
side. For each skill:

- *Points* is the number of lost rallies with at least one trouble contact. Two in one rally are one point.
- *Evidence* adds 1 for each of those rallies, or 0.5 if every trouble contact in it is uncertain (confidence below
  0.6 and not checked). A pattern needs evidence of 3.
- *Rank* is the evidence, halved for a rally that did not end on the contact. A missed serve is a lost point by
  itself; a weak pass is only part of one. Ties go to more points, then more points that ended on the contact, then
  the larger share of attempts, then the order of the table.
- If another skill came up in as many points or more, the text says so.
- If nothing has enough evidence, but a skill would with its uncertain plays confirmed, the report asks the player to
  check those plays and gives no focus yet.

**What worked** uses the same evidence and rank on good contacts in rallies the team won. It also needs a minimum
share of good contacts, so that a skill that mostly failed is not praised: serving 25%, receiving 50%, attacking 30%,
defense 50%, blocking 50%, setting 25%. A different skill from the one above is preferred.
A skill that came up often but in too small a share is named with its counts as "not a clear strength yet".

**Focus** is the skill that cost the most, with one drill. Attacking has two drills, for shots that missed and shots
that were blocked. With no such pattern, the focus is to keep building on what worked, and it is labeled that way.

**Zones** are named when at least 3 of the contacts, and more than half of them, share one zone. Receiving, attacking,
blocking and defense use where the contact was made. Serves use where the ball went, only for good serves, because
where a missed serve was meant to go is not known.

### Minimum samples

| Limit | Value | Why |
| --- | --- | --- |
| Tagged plays before any advice | 8 | About one set for a regular player. Below that, one play changes everything |
| Evidence for a pattern | 3 rallies | Once is chance and twice is coincidence. Three is the fewest that can be called a pattern, and few enough to happen in one match |
| Attempts in each match to compare them | 8 | With fewer, one play moves the share by more than 12 points |
| Change that counts as better or worse | 10 points and one standard error | Smaller changes are normal from match to match |

These are product choices, not measured thresholds. Review them when real matches have been checked by hand.

### Quick check

The report lists the plays behind the advice, uncertain ones first. "That was me" marks a play as checked. "Not me"
clears its player. Contacts the owner added are not asked about. "Fix" opens the edit form. Each change goes through the normal correction routes, so stats and advice
follow at once.

Undo: `POST /api/matches/:id/events/:eventId/restore`. A deleted contact comes back as it was. An edited AI
contact goes back to the AI's version and counts as unchecked again. If naming a winner on it had cleared other contacts'
claims to the point, those return too, with their other corrections kept, unless the owner still names a winner in that
rally. Losing a claim that way does not count as being checked. A contact edited before is
returned to how it was before the latest change by the notification's Undo, contact by contact. "Undo" beside a checked play always goes back
to the AI's version. An undone deletion works only from its notification.

### Follow-up

The last focus is the one from the most recent earlier match (by match date, then by when it was added) that had one.
The next report compares the share of trouble contacts for that skill: every attempt, in won and lost rallies, because
this is about the player and not the result. Uncertain, unchecked contacts are left out, and if counting them would change the answer, there is none. The answer is better, about the
same, worse, or not enough to tell. Simulated and real matches are never compared.

Nothing new is stored in the database. `matches.stats` holds one short line per player (`stats.focus`: skill, attempts and trouble
counts), written with the other stats. Reports saved by an older engine version are counted again the first time they are
needed. Deleting a match removes it from the history.

### Where it appears

- Owner: "Advice" is the first section and opens by default. Without a chosen player it asks for the team and number.
- Sample: the same, for #12, with an invented earlier match. Changes stay in the tab.
- Marketing: the landing page shows the sample player's advice, worked out by the same code. Pricing leads with the promise.
- Shared pages: no advice, no question about the player, and no sign of who the owner is. Shared contacts do not say
  which ones the owner checked, because the quick check would make that a trail to the owner's number. For the same reason they leave out the
  confidence of clear contacts, the average confidence, the count of corrected contacts, and the AI's note on a contact
  whose number was changed, and contacts are numbered anew.
- Trends: the focus of each match and how the one before it went.

| State | What the player sees |
| --- | --- |
| No player chosen | A form for team and number |
| Number not in the report | That, with the numbers that were found, and the form |
| Fewer than 8 plays | How many there are and how many are needed |
| Part of a match (no team has won two sets) | A note on what the advice covers |
| Simulated | A warning that it is sample data and not advice about them |
| Deleted video | The plays as a list to read |

## Retention and privacy

- Uploaded video is deleted 90 days after analysis. Reports stay until the user deletes them. Show the date.
- Abandoned uploads, and uploads whose analysis failed, are removed after 24 hours.
- Running jobs with no heartbeat for 30 minutes, and jobs that waited in the queue for 6 hours, are failed and refunded
  (checked in the daily cron and lazily on status reads).
- Expired video with a queued or running highlight job is deleted by the first daily run after that job ends.
- Matches are private. Shared pages are `noindex`, show no owner details, and include uploaded video only if
  the owner turns that on. Revoked links stop working immediately, but a page that is already open can
  play the video for up to an hour. The address of a shared video contains the owner's random user id, which gives no
  access.
- Signup asks for date of birth with a neutral question. Store only that the user is 13 or older. Under 13:
  no account is created and nothing is stored.
- No analytics or ad trackers. Logs hold ids and codes, never emails, tokens, presigned URLs or bodies.
- Terms, Privacy and an acceptable-use page are drafts and must be marked in the launch checklist as needing
  a lawyer. Do not claim certifications, customers, accuracy figures or testimonials we do not have.

## Screens

Marketing: `/`, `/pricing`, `/sample` (full interactive report with advice, no login), `/terms`, `/privacy`,
`/acceptable-use`. Auth: `/login`, `/signup`, `/welcome` (age and terms after a Google sign-in), `/not-eligible`,
`/auth/confirm` (a button, so that mail scanners cannot use up a link), `/auth/callback`. App: `/matches`, `/matches/new`,
`/matches/[id]` (report and film room), `/trends`, `/settings` (profile, billing, data, delete account).
Public: `/s/[token]`.

Every screen needs loading, empty, error and success states, keyboard access, visible focus, WCAG AA
contrast, and layouts for 375px and 1440px. The film room keeps the MVP's abilities: seek from any event,
previous/next rally, speed control, filters, add/edit/delete contact, court map, box score, momentum.
Team color is never the only signal.

Design tokens: near-white background, white surfaces, near-black text, quiet gray lines, one restrained
accent, and two distinguishable team colors. One typeface via `next/font`, tabular numerals for stats.
No gradients, glows, glass effects, emoji icons, or decorative badges. Copy is short and plain.

## Quality bar

- `npm run check` runs lint, typecheck, unit tests and build. Worker: `ruff` and `pytest`.
- Unit tests: stats engine (including the one-point rule), credits, webhook handlers, signatures, CSV, merge.
- Database tests on real Postgres: RLS between two users, concurrent `reserve_match`, idempotent refunds.
- Browser tests run against real local Supabase and S3 servers (`npm run local:start`), with traces off.
- Playwright: marketing, signup age gate, trial analysis in mock mode to finished report, a correction that
  changes totals, share and revoke. Desktop and phone widths.
- GitHub Actions runs all of it. CSP and security headers are set in `next.config.ts`.
- Docs: `README.md` (setup), `docs/LAUNCH.md` (what the owner must do), `docs/OPERATIONS.md`.
