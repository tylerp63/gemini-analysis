# Operations

## Where to look

| Question | Place |
| --- | --- |
| Is it up? | `/api/health`. `degraded` means a service has no settings; 503 means the database does not answer |
| Web errors | Vercel logs. One JSON line per error: `where`, `name`, `code` and ids |
| Worker errors | Modal logs, search for `job=<id>` |
| One job | Table `jobs`: `status`, `stage`, `error_code`, `heartbeat_at`, `usage`, `cost_usd` |
| Payments | Stripe's webhook deliveries, and table `stripe_events` for rows without `processed_at` |

Logs hold ids and codes only. Keep it that way: no emails, tokens, signed links or request bodies.

Cost and failures for the last week, in the Supabase SQL editor:

```sql
select date_trunc('day', created_at) as day, status, error_code, count(*), sum(cost_usd) as usd
from jobs where created_at > now() - interval '7 days'
group by 1, 2, 3 order by 1 desc, 4 desc;
```

## Daily clean-up

Vercel calls `/api/cron/maintenance` once a day. It fails jobs that went silent and returns their credits, deletes
video 90 days after its analysis, removes uploads abandoned for 24 hours, empties the storage of deleted accounts, and
clears old rate limit counters. It is safe to run again:

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/cron/maintenance
```

It answers with counts. A 500 means at least one item failed; the rest were still done, and the failed item is tried
again the next day. It handles 500 items of each kind per run, so run it again if a count is 500.

## When something breaks

**Analyses fail with `DISPATCH_FAILED`.** The worker did not accept the job. Check that it is deployed, that `WORKER_URL`
is right and that `WORKER_SHARED_SECRET` is the same on both sides. A 401 in Modal's logs means the secrets differ.

**Jobs run but the report never arrives (`STALE`).** The worker cannot reach `/api/worker/callback`. Check
`NEXT_PUBLIC_APP_URL` and that no deployment protection is in front of it. A job that never started is failed after 6
hours instead of 30 minutes.

**Matches stay queued for a long time.** Modal runs 8 analyses and 8 highlight jobs at once and the rest wait. Raise
`max_containers` in `worker/app.py` if the Modal and Gemini quotas allow it.

**Someone cannot start an analysis (429).** The daily limits are in `src/config/plans.ts`. To clear them for one person:

```sql
delete from rate_limits where key in ('analysisStarts:<user id>', 'unusableVideos:<user id>');
```

**`AI_UNAVAILABLE`.** Gemini refused or was overloaded after retries. Check quota and billing in Google AI Studio. A new
`GEMINI_MODEL` needs a rate in `worker/pricing.py`.

**`INTERNAL` with a cost close to the cap.** The safety stop ended the job. See `MAX_JOB_COST_USD` in
[worker/README.md](../worker/README.md).

**Uploads fail at once or at the end.** Almost always the bucket's CORS rules: the origin must match exactly and `ETag`
must be exposed. The browser console says so.

**Someone paid and has no credits.** Find the event in Stripe and resend it. Each invoice and checkout is granted once,
so resending is safe. If the event has a row in `stripe_events` with an `error`, fix that first.

Failed jobs return the credit or the free analysis by themselves. Do not add a second one by hand.

## By hand

Give someone credits, for example as an apology. The last value must be new each time:

```sql
select grant_credits('<user id>', 'adjustment', 1, now() + interval '90 days', 'support:<ticket>');
```

**Refund.** Refund in Stripe. A full refund of an extra match takes back the credit if it is unspent. A full refund of
a plan payment takes back the unspent credits that payment gave. A partial refund changes no credits. A refund does not
end the plan, so cancel that separately if you mean to. For a goodwill refund, or a dispute you win, give the credits
back with the command above. Early fraud warnings are not handled; watch them in Stripe.

**Someone wants a video of them removed.** With a share link, take the part after `/s/`, then:

```sql
select match_id, user_id from share_links where token_hash = encode(sha256('<token>'), 'hex');
update share_links set revoked_at = now() where match_id = '<match id>';
```

A page that is already open can play the video for up to an hour after that. Deleting the video ends access at once. To
do that but keep the report, set `video_expires_at = now()` on the match and run the clean-up. It skips a match while a
highlight job is running, so run it again if the match still has no `video_deleted_at`.

**Close an account.** The person can do it in Settings. If you must: cancel the subscription in Stripe, then delete
the user in Supabase Auth. Rows go with it, and the next clean-up removes the files.

**A child under 13 has an account.** Close it as above and run the clean-up at once.

## Known limits

**The free analysis can be repeated.** Someone who deletes their account and signs up again with the same address gets
another free analysis. This is accepted: stopping it would mean keeping a fingerprint of the email addresses of deleted
accounts, some of them minors, and a second address gets around it anyway. Each one costs an analysis of up to 10
minutes.

**Whether an address has an account can be tested.** Our login page does not show it, but Supabase's public sign-in
address answers differently for an unknown one. Testing a known address also sends its owner an email. Supabase's CAPTCHA
setting would slow down scripts, but needs a widget on the login and signup pages and a change to the security policy.

## Changing secrets

| Secret | How |
| --- | --- |
| `WORKER_SHARED_SECRET` | Change it in Modal and Vercel, then deploy both. Running jobs fail and return their credit, so choose a quiet hour |
| `SUPABASE_SECRET_KEY` | Create a second key, deploy with it, then delete the old one |
| R2 token | Create a second token, change it in Modal and Vercel, deploy both, then delete the old one. Links already handed out stop working |
| `STRIPE_WEBHOOK_SECRET` | Roll it in Stripe with an overlap, then deploy |
| `CRON_SECRET`, `GEMINI_API_KEY`, `RESEND_API_KEY` | Replace and deploy |

## Releases

- CI must pass. Apply migrations with `npx supabase db push` before deploying code that needs them. Only add in a
  migration; remove old columns in a later release. Never edit a migration that has been applied.
- Deploy the worker when `worker/` changed: `modal deploy -m worker.app`. If the messages between the two changed, deploy
  the side that accepts both shapes first.
- To go back, promote the previous deployment in Vercel. The database does not go back.
- Saved stats are not recounted when the stats rules change. A match gets the new rules when one of its contacts is
  corrected. (`matches.stats_version` only guards against two edits at once.)
