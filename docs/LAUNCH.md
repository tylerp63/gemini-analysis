# Launch checklist

What the owner has to do. Go in order: later steps use values from earlier ones. Keep every key in a password
manager, never in the repository or a chat.

Use separate Supabase projects, R2 buckets, Modal environments and Vercel projects for testing and for production.
Steps 1 to 8 give a working test site. Do step 9 before anyone pays.

## 1. Name and domain

- [ ] Search for conflicts with "Set Point Film" in the [USPTO trademark search](https://tmsearch.uspto.gov) and in
      app stores and search engines. Ask a trademark lawyer if anything is close. No search has been done.
- [ ] Buy the domain. `setpointfilm.com` is only planned. If you choose another, change `src/config/site.ts`,
      `docs/r2-cors.json` and the subjects and text of the email templates.
- [ ] Set up a mailbox for `support@` on that domain. The site tells people to write there about refunds, children's
      accounts and videos they want removed.

## 2. Supabase

1. [ ] Create a project on Postgres 17. Choose a region close to the Vercel region.
2. [ ] Apply the migrations: `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
3. [ ] From **API keys**, copy the project URL, the publishable key and a secret key.
4. [ ] **Authentication > URL configuration**: set the site URL to the site's address. Add
       `https://<your domain>/auth/callback**` to the redirect URLs. The `**` is needed.
5. [ ] **Authentication > Email templates**: paste `supabase/templates/code.html` into both **Confirm sign up** and
       **Magic link**, with the subject "Your Set Point Film code". With the default templates, people get no code.
6. [ ] **Authentication > Sign in / Providers**: keep Email on with email confirmation on. Turn anonymous sign-ins off.
       Supabase has no switch that keeps emailed codes but turns passwords off, and its public API accepts a password
       at sign-up. Someone could use that to sign up with another person's address, wait for the owner to confirm it,
       and then get in with the password. The `clear_password` trigger from the migrations prevents this by never
       storing one. Do not remove it. Codes, links and Google do not use passwords and are not affected.
7. [ ] **Custom SMTP** (required, because the built-in sender is only for testing): verify your sending domain
       with a mail provider, including its SPF, DKIM and DMARC records. For Resend use host `smtp.resend.com`, port
       `465`, user `resend` and an API key as the password. Then raise the email rate limit under
       **Authentication > Rate limits** to what you expect.
8. [ ] Turn on backups or point-in-time recovery for the production project.

### Google sign-in (optional)

1. [ ] In Google Cloud, set up the OAuth consent screen with your domain, privacy page and terms page. Ask only for
       email and profile.
2. [ ] Create an OAuth client of type **Web application** with the redirect URI
       `https://<project ref>.supabase.co/auth/v1/callback`.
3. [ ] Put the client id and secret into the Google provider in Supabase.
4. [ ] Set `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` in Vercel and deploy again.
5. [ ] Sign in with a new Google account. It must ask for a date of birth before anything else.

## 3. Cloudflare R2

1. [ ] Create a private bucket. Do not turn on public access or a custom domain for it.
2. [ ] Edit the origin in `docs/r2-cors.json` to the exact site address, then run
       `npx wrangler r2 bucket cors set <bucket> --file docs/r2-cors.json`. It must expose `ETag`, or every upload
       fails at the end.
3. [ ] Remove abandoned upload parts after a day:
       `npx wrangler r2 bucket lifecycle add <bucket> abort-uploads --abort-multipart-days 1`.
4. [ ] Create an API token with **Object Read & Write** for this bucket only. Copy the account id, access key id and
       secret access key. The web app and the worker can use the same token.
5. [ ] Only for a bucket with a jurisdiction, such as the EU: set `R2_ENDPOINT` on both sides.

## 4. Stripe in test mode

1. [ ] Create a [sandbox](https://docs.stripe.com/sandboxes) for this app alone. A test account shared with another
       product sends each product's events to the other's webhook. Copy its test secret key.
2. [ ] Put the test secret key (`sk_test_...`) in `.env.local` as `STRIPE_SECRET_KEY`, and set `NEXT_PUBLIC_APP_URL` to
       the test site's address.
3. [ ] Run `npm run stripe:setup`. It creates the products, prices and the billing portal settings, and prints three
       price ids and a list of events.
4. [ ] In Stripe, add a webhook endpoint at `https://<test site>/api/stripe/webhook` with exactly those events. Copy
       its signing secret.
5. [ ] After step 6, pay with card `4242 4242 4242 4242`: buy a plan, buy an extra match, upgrade, cancel, and refund
       the extra match. Check the credits in Settings after each.

To test locally: `stripe listen --forward-to localhost:3000/api/stripe/webhook`, and use the secret it prints.

## 5. Modal worker

1. [ ] In Google AI Studio, create a Gemini API key on a paid plan. Set a budget alert in Google Cloud.
2. [ ] Generate the shared secret: `openssl rand -hex 32`. The web app needs the same value.
3. [ ] Put `WORKER_SHARED_SECRET`, `GEMINI_API_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
       `R2_BUCKET` (and `R2_ENDPOINT` if you use one) in a file outside the repository, then run
       `modal secret create set-point-film-worker --from-dotenv <file>` and delete the file.
4. [ ] From the repository root: `modal deploy -m worker.app`. The address it prints for `dispatch` is `WORKER_URL`.
5. [ ] Set a spending limit in Modal.

## 6. Vercel

Make two projects from the same repository, one for the test site and one for the real site, and do these steps in each.
The test site is the **Production** deployment of its own project, not a Preview: Vercel runs cron jobs only on
Production, and the clean-up in step 6 is one.

1. [ ] Import the repository. The framework is detected; no build settings need changing. Selling something needs a
       paid Vercel plan, because Hobby is for non-commercial use.
2. [ ] Add the variables below for Production, using each site's own keys. `.env.example` explains each one.
       `WORKER_MODE=mock` is refused when `VERCEL_ENV` is `production`, so the test site also needs a Modal worker.

   | Needed for the build as well | Only while running |
   | --- | --- |
   | `NEXT_PUBLIC_APP_URL` | `SUPABASE_SECRET_KEY` |
   | `NEXT_PUBLIC_SUPABASE_URL` | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `STRIPE_PRICE_PLAYER`, `STRIPE_PRICE_PLUS`, `STRIPE_PRICE_EXTRA` |
   | `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` |
   | `R2_ACCOUNT_ID`, and `R2_ENDPOINT` if used | `WORKER_MODE=modal`, `WORKER_URL`, `WORKER_SHARED_SECRET` |
   | | `CRON_SECRET`: `openssl rand -hex 32` |
   | | `RESEND_API_KEY`, `EMAIL_FROM`: optional, for "your report is ready" emails |

   Deploy again after changing one in the left column. The security policy is built from them.
3. [ ] Add the domain. `NEXT_PUBLIC_APP_URL` must be the address people use, without a slash at the end.
4. [ ] The worker must be able to reach `NEXT_PUBLIC_APP_URL`, so Vercel's deployment protection must not cover that
       address. Give the test site its own domain too.
5. [ ] Open `/api/health`. Every check except `email` should say `ok`. It checks that the database answers and that the
       other services have settings, not that their keys work.
6. [ ] **Settings > Cron jobs** should list `/api/cron/maintenance` once a day. Run it by hand once and check that
       it returns 200. It deletes old videos, so the privacy promises depend on it.

## 7. Try real matches and measure

The analysis has not been run on real match video. Do this before setting prices or promising anything.

- [ ] Run `python -m worker.eval` on at least three matches you have the rights to, filmed differently. Compare the
      result with a hand count of one set each. The commands are in [worker/README.md](../worker/README.md).
- [ ] Note the cost of a full match. The prices in `src/config/plans.ts` are provisional: Player is $9.50 a match and
      Player Plus $7.80, before Stripe's fee, storage and Modal. The free analysis costs you money too.
- [ ] Analyze one public YouTube video and one file of several GB from a phone through the site. Pause and resume the
      upload, close the tab and continue it.
- [ ] Do not publish accuracy numbers unless you have measured them this way.

## 8. Legal review

- [ ] Have a lawyer review `/terms`, `/privacy` and `/acceptable-use`. They are drafts. Ask about: users aged 13 to 17
      and purchases by them, video of minors, consent of the people filmed, state privacy laws and COPPA, GDPR if you
      sell in Europe, refund rules, and automatic renewal laws.
- [ ] Add the operator's legal name and postal address to the terms and the privacy page.
- [ ] Accept the data processing terms of Supabase, Cloudflare, Modal, Google, Stripe, Vercel and the mail provider.
      Check that your Gemini plan does not use your data for training.
- [ ] Read YouTube's API terms with the lawyer. The app plays videos in YouTube's own player and never downloads them,
      but it does have Google's API analyze them.
- [ ] When the text is final, change `termsVersion` in `src/config/site.ts`. It is stored with each acceptance.

## 9. Take real payments

The app is in test mode on purpose, with two locks. Open them only after steps 7 and 8.

1. [ ] Complete Stripe's account activation, and set the public business name, support email and statement text.
2. [ ] Decide about sales tax. Stripe Tax is off, so the app charges no tax.
3. [ ] The setup script refuses live keys. To create the live products, prices and portal settings, change
       `assertTestKey` in `src/lib/billing/setup.ts` to accept a live key, run it once with the live key, and change it
       back. The portal settings must come from the script, because the app looks for the tag it sets.
4. [ ] In Stripe's Checkout settings, limit customers to one subscription and send them to `https://<your domain>/settings`
       to manage it. The app already closes extra Checkout pages; this is a second guard against paying for two plans.
5. [ ] Add a live webhook endpoint with the same events. Live and test have different signing secrets and price ids.
6. [ ] In the real site's Vercel project, set the live key, webhook secret and price ids, and
       `ALLOW_LIVE_STRIPE=true`. Without it the app refuses to start with a live key.
7. [ ] Buy one extra match with a real card, analyze a match, and refund it.

## 10. On the day

- [ ] Set up an uptime check on `/api/health` and error alerts on Vercel's and Modal's logs.
- [ ] In GitHub, require the CI checks on `main`.
- [ ] Retire the prototype's Firebase project: export anything you need, then delete it. Its web API key is still in the
      git history. Such keys are public by design, but nothing uses this one any more.
- [ ] Sign up as a new person on a phone and go all the way through: code, free analysis, correction, share link in a
      private window, turning the link off, deleting the account.
