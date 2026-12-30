-- Credits, job lifecycle and rate limits. Callable only with the secret key.
-- Row locks are always taken in this order: profile, match, job, grant. Keep it that way to avoid deadlocks.

create function public.grant_credits(
  p_user uuid,
  p_kind text,
  p_amount integer,
  p_expires timestamptz,
  p_source_ref text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.credit_grants (user_id, kind, amount, remaining, expires_at, source_ref)
  values (p_user, p_kind, p_amount, p_amount, p_expires, p_source_ref)
  on conflict (source_ref) do nothing;
  return found;
end;
$$;
comment on function public.grant_credits is
  'Adds credits once per source_ref. Returns false when that source_ref was already granted.';

create function public.revoke_grant(p_source_ref text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removed integer;
begin
  select remaining into v_removed
  from public.credit_grants
  where source_ref = p_source_ref and revoked_at is null
  for update;
  if not found then
    return 0;
  end if;
  update public.credit_grants set remaining = 0, revoked_at = now() where source_ref = p_source_ref;
  return v_removed;
end;
$$;
comment on function public.revoke_grant is
  'Removes the unspent credits of a refunded or disputed purchase. Returns how many were removed.';

create function public.reserve_match(p_user uuid, p_match uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trial_used timestamptz;
  v_match public.matches%rowtype;
  v_grant uuid;
  v_job uuid;
  v_attempt integer;
begin
  -- The profile lock serializes all spending by one user.
  select free_trial_used_at into v_trial_used from public.profiles where id = p_user for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_match from public.matches where id = p_match and user_id = p_user for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_match.status in ('queued', 'processing', 'ready')
    or exists (select 1 from public.credit_uses where match_id = p_match and refunded_at is null)
  then
    raise exception 'ALREADY_ACTIVE' using errcode = 'P0001';
  end if;

  if v_match.is_trial then
    if v_trial_used is not null then
      raise exception 'TRIAL_USED' using errcode = 'P0001';
    end if;
    update public.profiles set free_trial_used_at = now() where id = p_user;
    insert into public.credit_uses (user_id, match_id, kind) values (p_user, p_match, 'trial');
  else
    -- Whatever expires soonest first. Monthly credits always expire and purchased ones never do, so monthly
    -- credits are spent before purchased ones.
    select id into v_grant
    from public.credit_grants
    where user_id = p_user
      and remaining > 0
      and revoked_at is null
      and (expires_at is null or expires_at > now())
    order by expires_at asc nulls last, (kind = 'purchase'), created_at, id
    limit 1
    for update;
    if not found then
      raise exception 'NO_CREDITS' using errcode = 'P0001';
    end if;
    update public.credit_grants set remaining = remaining - 1 where id = v_grant;
    insert into public.credit_uses (user_id, grant_id, match_id, kind)
    values (p_user, v_grant, p_match, 'credit');
  end if;

  select coalesce(max(attempt), 0) + 1 into v_attempt
  from public.jobs where match_id = p_match and kind = 'analysis';

  insert into public.jobs (match_id, user_id, kind, stage, attempt)
  values (p_match, p_user, 'analysis', 'queued', v_attempt)
  returning id into v_job;

  update public.matches set status = 'queued' where id = p_match;
  return v_job;
end;
$$;
comment on function public.reserve_match is
  'Spends the trial or one credit and creates the queued job. Raises NO_CREDITS, TRIAL_USED, ALREADY_ACTIVE or NOT_FOUND.';

create function public.record_progress(p_job uuid, p_stage text, p_progress double precision)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
  v_kind text;
begin
  select match_id into v_match from public.jobs where id = p_job;
  perform 1 from public.matches where id = v_match for update;

  update public.jobs
  set status = 'running',
      -- A late callback refreshes the heartbeat but never moves the bar backwards.
      stage = case when p_progress >= progress then p_stage else stage end,
      progress = greatest(progress, least(100, greatest(0, p_progress))),
      heartbeat_at = now()
  where id = p_job and status in ('queued', 'running')
  returning kind into v_kind;
  if not found then
    return false;
  end if;

  if v_kind = 'analysis' then
    update public.matches set status = 'processing' where id = v_match and status = 'queued';
  else
    update public.highlights set status = 'processing' where job_id = p_job and status = 'queued';
  end if;
  return true;
end;
$$;
comment on function public.record_progress is
  'Stores a progress callback and heartbeat. Returns false when the job is unknown or finished.';

create function public.fail_job(p_job uuid, p_code text, p_message text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs%rowtype;
  v_use public.credit_uses%rowtype;
  v_grant public.credit_grants%rowtype;
begin
  select * into v_job from public.jobs where id = p_job;
  if not found then
    return false;
  end if;
  perform 1 from public.profiles where id = v_job.user_id for update;
  perform 1 from public.matches where id = v_job.match_id for update;

  update public.jobs
  set status = 'failed', error_code = p_code, error_message = left(p_message, 500), heartbeat_at = now()
  where id = p_job and status in ('queued', 'running');
  if not found then
    return false;
  end if;

  if v_job.kind = 'highlight' then
    update public.highlights set status = 'failed' where job_id = p_job;
    return true;
  end if;

  update public.matches set status = 'failed' where id = v_job.match_id;

  update public.credit_uses set refunded_at = now()
  where match_id = v_job.match_id and refunded_at is null
  returning * into v_use;
  if not found then
    return true;
  end if;

  if v_use.kind = 'trial' then
    update public.profiles set free_trial_used_at = null where id = v_job.user_id;
    return true;
  end if;

  select * into v_grant from public.credit_grants where id = v_use.grant_id for update;
  if not found or v_grant.revoked_at is not null then
    -- The purchase itself was refunded, so there is nothing to give back.
    return true;
  end if;
  if v_grant.expires_at is null or v_grant.expires_at > now() then
    update public.credit_grants set remaining = remaining + 1 where id = v_grant.id;
  else
    insert into public.credit_grants (user_id, kind, amount, remaining, expires_at, source_ref)
    values (v_job.user_id, 'adjustment', 1, 1, now() + interval '30 days', 'refund:' || v_use.id)
    on conflict (source_ref) do nothing;
  end if;
  return true;
end;
$$;
comment on function public.fail_job is
  'Fails a job and returns its credit or trial once. Returns false when the job is unknown or finished.';

create function public.complete_analysis(p_job uuid, p_payload jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
begin
  select match_id into v_match from public.jobs where id = p_job and kind = 'analysis';
  if not found then
    return false;
  end if;
  perform 1 from public.matches where id = v_match for update;

  update public.jobs
  set status = 'succeeded',
      stage = 'finishing',
      progress = 100,
      heartbeat_at = now(),
      error_code = null,
      error_message = null,
      usage = p_payload -> 'usage',
      cost_usd = (p_payload ->> 'cost_usd')::numeric
  where id = p_job and status in ('queued', 'running');
  if not found then
    return false;
  end if;

  delete from public.match_events where match_id = v_match;
  insert into public.match_events (
    match_id, set_number, rally_number, seq, t, team, player, action, result, point_winner,
    zone_from, zone_to, description, confidence, source
  )
  select
    v_match, e.set_number, e.rally_number, e.seq, e.t, e.team, e.player, e.action, e.result,
    e.point_winner, e.zone_from, e.zone_to, coalesce(e.description, ''), e.confidence, 'ai'
  from jsonb_to_recordset(p_payload -> 'events') as e(
    set_number integer, rally_number integer, seq integer, t double precision, team text, player text,
    action text, result text, point_winner text, zone_from smallint, zone_to smallint, description text,
    confidence double precision
  );

  update public.matches
  set status = 'ready',
      -- Keep the owner's title when there is one.
      title = coalesce(nullif(title, ''), nullif(left(p_payload ->> 'title', 200), '')),
      team_a = p_payload -> 'team_a',
      team_b = p_payload -> 'team_b',
      tactical_summary = nullif(p_payload -> 'tactical_summary', 'null'::jsonb),
      stats = p_payload -> 'stats',
      stats_version = stats_version + 1,
      duration_seconds = coalesce((p_payload ->> 'duration_seconds')::double precision, duration_seconds),
      playback_key = coalesce(p_payload ->> 'playback_key', playback_key),
      video_expires_at = (p_payload ->> 'video_expires_at')::timestamptz
  where id = v_match;
  return true;
end;
$$;
comment on function public.complete_analysis is
  'Stores a finished analysis. Payload: CompleteAnalysisPayload in src/lib/contracts.ts. Returns false when the job is unknown or finished.';

create function public.complete_highlight(
  p_job uuid,
  p_output_key text,
  p_usage jsonb,
  p_cost numeric
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
  set status = 'succeeded', progress = 100, heartbeat_at = now(), usage = p_usage, cost_usd = p_cost
  where id = p_job and kind = 'highlight' and status in ('queued', 'running');
  if not found then
    return false;
  end if;
  update public.highlights set status = 'ready', output_key = p_output_key where job_id = p_job;
  return true;
end;
$$;
comment on function public.complete_highlight is
  'Stores a finished highlight clip. Returns false when the job is unknown or finished.';

create function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_count integer;
begin
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.rate_limits as r (key, window_start, count)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = r.count + 1
  returning count into v_count;
  return v_count <= p_limit;
end;
$$;
comment on function public.hit_rate_limit is
  'Counts one hit in a fixed window. Returns true while the caller is within the limit.';

revoke execute on function
  public.grant_credits(uuid, text, integer, timestamptz, text),
  public.revoke_grant(text),
  public.reserve_match(uuid, uuid),
  public.record_progress(uuid, text, double precision),
  public.fail_job(uuid, text, text),
  public.complete_analysis(uuid, jsonb),
  public.complete_highlight(uuid, text, jsonb, numeric),
  public.hit_rate_limit(text, integer, integer)
from public, anon, authenticated;

grant execute on function
  public.grant_credits(uuid, text, integer, timestamptz, text),
  public.revoke_grant(text),
  public.reserve_match(uuid, uuid),
  public.record_progress(uuid, text, double precision),
  public.fail_job(uuid, text, text),
  public.complete_analysis(uuid, jsonb),
  public.complete_highlight(uuid, text, jsonb, numeric),
  public.hit_rate_limit(text, integer, integer)
to service_role;
