# Set Point Film

Turns a volleyball match video into a rally-by-rally report: score, box score, court map, notes and a film
room synced to the video. Stats are AI estimates that the player can check and correct.

- [docs/SPEC.md](docs/SPEC.md): how it is meant to work. The contract for changes.
- [docs/LAUNCH.md](docs/LAUNCH.md): what the owner sets up before real people use it.
- [docs/OPERATIONS.md](docs/OPERATIONS.md): running it, and what to do when something breaks.
- [worker/README.md](worker/README.md): the Python video worker.

## Run it locally

You need Node.js 22.12 or newer and Docker.

```bash
npm install
npm run local:start   # Supabase and a storage server in Docker; writes .env.local
npm run dev           # http://localhost:3000
```

Sign up with any address. Emails are not sent; read them at http://127.0.0.1:54324. Analyses are simulated
(`WORKER_MODE=mock`): the app replays sample data through the real upload, callback and report code, and labels
the result as simulated. Payments need Stripe test keys; see [docs/LAUNCH.md](docs/LAUNCH.md#4-stripe-in-test-mode).

`npm run local:stop` stops the services and deletes their data. To use hosted services instead, copy
`.env.example` to `.env.local` and fill it in.

## Check a change

| Command | What it does |
| --- | --- |
| `npm run check` | Lint, types, unit and component tests, build |
| `npm run test:db` | Applies the migrations to a temporary Postgres and tests access rules and credits. Uses a local Postgres install, or a disposable server in `TEST_DATABASE_ADMIN_URL` |
| `npm run test:e2e` | Builds the app and runs the browser tests at phone and desktop width. Needs `npm run local:start`, and once `npx playwright install chromium` |

Some route tests need a [PostgREST](https://github.com/PostgREST/postgrest/releases) binary in `POSTGREST_BIN`
and are skipped without it. The worker has its own checks in [worker/README.md](worker/README.md#test). GitHub
Actions runs all of these.

## Layout

| Path | Contents |
| --- | --- |
| `src/app` | Pages and API routes |
| `src/config` | Product name, plans, limits, security headers |
| `src/lib/contracts.ts` | Request, response, worker and database types shared by the whole app |
| `src/lib/volleyball` | Stats engine, player advice, season trends and the sample match |
| `src/lib/billing`, `src/lib/credits` | Stripe and match credits |
| `src/lib/matches`, `src/lib/worker`, `src/lib/r2` | Uploads, jobs, callbacks, storage and clean-up |
| `src/components` | Interface components and the film room |
| `supabase` | Database schema, access rules, functions and local settings |
| `worker` | Python video worker on Modal |
| `tests` | Database and browser tests |
