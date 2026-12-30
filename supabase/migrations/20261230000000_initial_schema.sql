-- Set Point Film: tables, row level security and grants.
-- Signed-in users can read their own rows. Everything else is written by the server with the secret key.

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  age_confirmed_at timestamptz,
  terms_accepted_at timestamptz,
  terms_version text,
  stripe_customer_id text unique,
  free_trial_used_at timestamptz,
  email_reports boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subscriptions (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  stripe_subscription_id text not null unique,
  plan text not null check (plan in ('player', 'plus')),
  status text not null,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.credit_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('monthly', 'purchase', 'adjustment')),
  amount integer not null check (amount > 0),
  remaining integer not null check (remaining >= 0 and remaining <= amount),
  expires_at timestamptz,
  source_ref text not null unique,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind <> 'monthly' or expires_at is not null),
  check (revoked_at is null or remaining = 0)
);
create index credit_grants_user_idx on public.credit_grants (user_id);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text check (char_length(title) <= 200),
  source_type text not null check (source_type in ('youtube', 'upload')),
  youtube_video_id text,
  source_key text,
  upload_id text,
  playback_key text,
  source_bytes bigint check (source_bytes > 0),
  duration_seconds double precision check (duration_seconds >= 0),
  window_start double precision not null default 0 check (window_start >= 0),
  window_end double precision not null,
  status text not null default 'draft'
    check (status in ('draft', 'uploading', 'queued', 'processing', 'ready', 'failed')),
  is_trial boolean not null default false,
  is_simulated boolean not null default false,
  match_date date,
  team_a jsonb,
  team_b jsonb,
  my_team text check (my_team in ('team_a', 'team_b')),
  my_player text,
  tactical_summary jsonb,
  stats jsonb,
  stats_version integer not null default 0,
  video_expires_at timestamptz,
  video_deleted_at timestamptz,
  -- When the owner confirmed that they may use the video.
  rights_confirmed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (window_end > window_start),
  check (source_type <> 'youtube' or youtube_video_id is not null)
);
create index matches_user_created_idx on public.matches (user_id, created_at desc);
create index matches_video_expiry_idx on public.matches (video_expires_at)
  where video_deleted_at is null and video_expires_at is not null;
create index matches_unfinished_idx on public.matches (status, updated_at)
  where status in ('draft', 'uploading');

create table public.credit_uses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  grant_id uuid references public.credit_grants (id) on delete set null,
  -- Kept after the match is deleted, so deleting a match never hides a spent credit.
  match_id uuid references public.matches (id) on delete set null,
  kind text not null check (kind in ('credit', 'trial')),
  refunded_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index credit_uses_one_active_per_match on public.credit_uses (match_id)
  where refunded_at is null and match_id is not null;
create index credit_uses_user_idx on public.credit_uses (user_id, created_at desc);
create index credit_uses_grant_idx on public.credit_uses (grant_id);

create table public.stripe_events (
  id text primary key,
  type text not null,
  processed_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);

create table public.match_events (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  set_number integer not null check (set_number >= 1),
  rally_number integer not null check (rally_number >= 1),
  seq integer not null check (seq >= 0),
  t double precision not null check (t >= 0),
  team text not null check (team in ('team_a', 'team_b')),
  player text,
  action text not null check (
    action in ('serve', 'receive', 'set', 'attack', 'block', 'dig', 'freeball', 'fault')
  ),
  result text not null check (
    result in (
      'ace', 'kill', 'assist', 'stuff_block', 'block_touch', 'dig_success',
      'pass_3', 'pass_2', 'pass_1', 'pass_0', 'in_play', 'blocked', 'error'
    )
  ),
  point_winner text check (point_winner in ('team_a', 'team_b')),
  zone_from smallint check (zone_from between 1 and 6),
  zone_to smallint check (zone_to between 1 and 6),
  description text not null default '',
  confidence double precision check (confidence between 0 and 1),
  source text not null default 'ai' check (source in ('ai', 'user')),
  edited_at timestamptz,
  deleted_at timestamptz,
  original jsonb,
  created_at timestamptz not null default now()
);
create index match_events_order_idx on public.match_events (match_id, set_number, t, seq);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('analysis', 'highlight')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  stage text,
  progress double precision not null default 0 check (progress between 0 and 100),
  attempt integer not null default 1 check (attempt >= 1),
  error_code text,
  error_message text,
  heartbeat_at timestamptz not null default now(),
  usage jsonb,
  cost_usd numeric(12, 6) check (cost_usd >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index jobs_one_active_analysis_per_match on public.jobs (match_id)
  where kind = 'analysis' and status in ('queued', 'running');
create index jobs_match_idx on public.jobs (match_id, created_at desc);
create index jobs_user_idx on public.jobs (user_id);
create index jobs_heartbeat_idx on public.jobs (heartbeat_at) where status in ('queued', 'running');

create table public.highlights (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete set null,
  title text not null check (char_length(title) <= 120),
  clips jsonb not null,
  output_key text,
  status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index highlights_match_idx on public.highlights (match_id, created_at desc);
create index highlights_user_idx on public.highlights (user_id);
create index highlights_job_idx on public.highlights (job_id);

create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- SHA-256 of the token, in hex. The token itself is never stored.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  include_video boolean not null default false,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index share_links_match_idx on public.share_links (match_id);
create index share_links_user_idx on public.share_links (user_id);

create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);
create index rate_limits_window_idx on public.rate_limits (window_start);

-- Accounts deleted in the last days. A worker job can still store a file just after the account is gone, so
-- maintenance empties the account's folder once more and then removes the row. It holds the random id only.
create table public.deleted_accounts (
  id uuid primary key,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------------------------------------

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function public.set_updated_at();
create trigger matches_updated_at before update on public.matches
  for each row execute function public.set_updated_at();
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();
create trigger highlights_updated_at before update on public.highlights
  for each row execute function public.set_updated_at();

-- Creates the profile for a new account. Age and terms stay null here, whatever the signup data says: anyone
-- can type someone else's address. The server records them once the person has signed in.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text := coalesce(meta ->> 'display_name', meta ->> 'full_name', meta ->> 'name');
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(left(trim(v_name), 80), ''));
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- People sign in with an emailed code or Google, but Supabase's public API still accepts a password. Without
-- this, someone could sign up with another person's address and a password, and get in once the owner of the
-- address confirms it. No password is ever stored, so signing in with one always fails.
create function public.clear_password()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.encrypted_password := null;
  return new;
end;
$$;

create trigger clear_password before insert or update on auth.users
  for each row execute function public.clear_password();

-- Runs however the account was deleted, including from the Supabase dashboard. Someone turned away by the age
-- question never stored a file, so nothing about them is kept.
create function public.handle_deleted_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.age_confirmed_at is not null then
    insert into public.deleted_accounts (id) values (old.id) on conflict (id) do nothing;
  end if;
  return null;
end;
$$;

create trigger on_profile_deleted after delete on public.profiles
  for each row execute function public.handle_deleted_profile();

-- ---------------------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.credit_grants enable row level security;
alter table public.credit_uses enable row level security;
alter table public.stripe_events enable row level security;
alter table public.matches enable row level security;
alter table public.match_events enable row level security;
alter table public.jobs enable row level security;
alter table public.highlights enable row level security;
alter table public.share_links enable row level security;
alter table public.rate_limits enable row level security;
alter table public.deleted_accounts enable row level security;

create policy "Read own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "Update own profile" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "Read own subscription" on public.subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own credit grants" on public.credit_grants
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own credit uses" on public.credit_uses
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own matches" on public.matches
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read events of own matches" on public.match_events
  for select to authenticated using (
    match_id in (select m.id from public.matches m where m.user_id = (select auth.uid()))
  );
create policy "Read own jobs" on public.jobs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own highlights" on public.highlights
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own share links" on public.share_links
  for select to authenticated using ((select auth.uid()) = user_id);
-- stripe_events, rate_limits and deleted_accounts have no policies: only the server can use them.

-- ---------------------------------------------------------------------------------------------------------
-- Grants. Projects differ in what new tables get by default, so start from nothing.
-- ---------------------------------------------------------------------------------------------------------

revoke all on
  public.profiles, public.subscriptions, public.credit_grants, public.credit_uses, public.stripe_events,
  public.matches, public.match_events, public.jobs, public.highlights, public.share_links,
  public.rate_limits, public.deleted_accounts
from public, anon, authenticated;

grant select, insert, update, delete on
  public.profiles, public.subscriptions, public.credit_grants, public.credit_uses, public.stripe_events,
  public.matches, public.match_events, public.jobs, public.highlights, public.share_links,
  public.rate_limits, public.deleted_accounts
to service_role;

grant select on
  public.profiles, public.subscriptions, public.credit_grants, public.credit_uses, public.matches,
  public.match_events, public.highlights
to authenticated;

grant update (display_name, email_reports) on public.profiles to authenticated;

-- Hides raw worker messages and our costs.
grant select (
  id, match_id, user_id, kind, status, stage, progress, attempt, error_code, heartbeat_at, created_at,
  updated_at
) on public.jobs to authenticated;

-- Hides token_hash.
grant select (id, match_id, user_id, include_video, revoked_at, created_at)
  on public.share_links to authenticated;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.clear_password() from public, anon, authenticated;
revoke execute on function public.handle_deleted_profile() from public, anon, authenticated;
