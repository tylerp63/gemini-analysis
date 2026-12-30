import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  call,
  createMatch,
  createUser,
  grant,
  inDays,
  remaining,
  reserve,
  samplePayload,
  server,
  totalCredits,
} from "./helpers";

const fail = (job: string) => call<boolean>("fail_job", job, "INTERNAL", "test");
const one = async (sql: string, id: string) => (await server(sql, [id]))[0]!;
const matchRow = (id: string) => one("select * from public.matches where id = $1", id);
const profile = (id: string) => one("select * from public.profiles where id = $1", id);
const outcomes = (results: PromiseSettledResult<unknown>[]) => ({
  ok: results.filter((r) => r.status === "fulfilled").length,
  errors: [...new Set(results.flatMap((r) => (r.status === "rejected" ? [r.reason.message] : [])))],
});

describe("grant_credits", () => {
  it("grants once per source, even when called at the same time", async () => {
    const user = await createUser();
    const ref = `in_${randomUUID()}`;
    const results = await Promise.all(
      Array.from({ length: 8 }, () => call<boolean>("grant_credits", user, "monthly", 2, inDays(30), ref)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await totalCredits(user)).toBe(2);
  });

  it("requires monthly credits to expire", async () => {
    const user = await createUser();
    await expect(call("grant_credits", user, "monthly", 2, null, randomUUID())).rejects.toMatchObject({
      code: "23514",
    });
  });
});

describe("reserve_match", () => {
  it("creates the use and a queued job and marks the match", async () => {
    const user = await createUser();
    const ref = await grant(user, "purchase", 1);
    const match = await createMatch(user);
    const job = await reserve(user, match);
    expect(await one("select * from public.jobs where id = $1", job)).toMatchObject({
      match_id: match,
      kind: "analysis",
      status: "queued",
      attempt: 1,
    });
    expect((await matchRow(match)).status).toBe("queued");
    expect(await remaining(ref)).toBe(0);
  });

  it("spends monthly credits before purchased ones, and the soonest to expire first", async () => {
    const user = await createUser();
    const purchase = await grant(user, "purchase", 1);
    const later = await grant(user, "monthly", 1, inDays(20));
    const sooner = await grant(user, "monthly", 1, inDays(5));
    const expired = await grant(user, "monthly", 3, inDays(-1));
    const adjustment = await grant(user, "adjustment", 1, inDays(30));
    const spent: string[] = [];
    const refs = { purchase, later, sooner, expired, adjustment };
    for (let i = 0; i < 4; i += 1) {
      const before = await Promise.all(Object.values(refs).map(remaining));
      await reserve(user, await createMatch(user));
      const after = await Promise.all(Object.values(refs).map(remaining));
      spent.push(Object.keys(refs)[before.findIndex((value, n) => value !== after[n])]!);
    }
    expect(spent).toEqual(["sooner", "later", "adjustment", "purchase"]);
    await expect(reserve(user, await createMatch(user))).rejects.toThrow("NO_CREDITS");
    expect(await remaining(expired)).toBe(3);
  });

  it("cannot overspend when many matches start at once", async () => {
    const user = await createUser();
    await grant(user, "monthly", 2);
    await grant(user, "purchase", 1);
    const matches = await Promise.all(Array.from({ length: 12 }, () => createMatch(user)));
    const results = await Promise.allSettled(matches.map((match) => reserve(user, match)));
    expect(outcomes(results)).toEqual({ ok: 3, errors: ["NO_CREDITS"] });
    expect(await totalCredits(user)).toBe(0);
    const uses = await server("select 1 from public.credit_uses where user_id = $1", [user]);
    expect(uses).toHaveLength(3);
  });

  it("charges once when the same match is started many times at once", async () => {
    const user = await createUser();
    await grant(user, "purchase", 5);
    const match = await createMatch(user);
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => reserve(user, match)));
    expect(outcomes(results)).toEqual({ ok: 1, errors: ["ALREADY_ACTIVE"] });
    expect(await totalCredits(user)).toBe(4);
  });

  it("allows one trial per account, also at the same time, and leaves credits alone", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const matches = await Promise.all(Array.from({ length: 6 }, () => createMatch(user, { trial: true })));
    const results = await Promise.allSettled(matches.map((match) => reserve(user, match)));
    expect(outcomes(results)).toEqual({ ok: 1, errors: ["TRIAL_USED"] });
    expect(await totalCredits(user)).toBe(1);
  });

  it("refuses someone else's match", async () => {
    const [owner, other] = [await createUser(), await createUser()];
    await grant(other, "purchase", 1);
    await expect(reserve(other, await createMatch(owner))).rejects.toThrow("NOT_FOUND");
    expect(await totalCredits(other)).toBe(1);
  });

  it("does not charge again for a finished match", async () => {
    const user = await createUser();
    await grant(user, "purchase", 2);
    const match = await createMatch(user);
    await call("complete_analysis", await reserve(user, match), samplePayload());
    await expect(reserve(user, match)).rejects.toThrow("ALREADY_ACTIVE");
    expect(await totalCredits(user)).toBe(1);
  });
});

describe("fail_job", () => {
  it("returns the credit exactly once, even when called at the same time", async () => {
    const user = await createUser();
    const ref = await grant(user, "monthly", 2);
    const match = await createMatch(user);
    const job = await reserve(user, match);
    const results = await Promise.all(Array.from({ length: 8 }, () => fail(job)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await remaining(ref)).toBe(2);
    expect((await matchRow(match)).status).toBe("failed");
    expect(await one("select * from public.jobs where id = $1", job)).toMatchObject({
      status: "failed",
      error_code: "INTERNAL",
    });
  });

  it("returns the trial, and the match can be tried again", async () => {
    const user = await createUser();
    const match = await createMatch(user, { trial: true });
    const job = await reserve(user, match);
    expect((await profile(user)).free_trial_used_at).not.toBeNull();
    await fail(job);
    expect((await profile(user)).free_trial_used_at).toBeNull();
    const second = await reserve(user, match);
    expect((await one("select attempt from public.jobs where id = $1", second)).attempt).toBe(2);
    // A late failure of the first job must not refund the second.
    expect(await fail(job)).toBe(false);
    expect((await profile(user)).free_trial_used_at).not.toBeNull();
  });

  it("replaces an expired monthly credit with one that lasts 30 days", async () => {
    const user = await createUser();
    const ref = await grant(user, "monthly", 1);
    const job = await reserve(user, await createMatch(user));
    await server("update public.credit_grants set expires_at = now() - interval '1 hour' where source_ref = $1", [
      ref,
    ]);
    await fail(job);
    await fail(job);
    expect(await remaining(ref)).toBe(0);
    const extra = await server(
      `select amount, remaining, expires_at - now() > interval '29 days' as lasts
       from public.credit_grants where user_id = $1 and kind = 'adjustment'`,
      [user],
    );
    expect(extra).toEqual([{ amount: 1, remaining: 1, lasts: true }]);
  });

  it("does not bring back a credit whose purchase was refunded", async () => {
    const user = await createUser();
    const ref = await grant(user, "purchase", 1);
    const job = await reserve(user, await createMatch(user));
    expect(await call("revoke_grant", ref)).toBe(0);
    await fail(job);
    expect(await totalCredits(user)).toBe(0);
  });

  it("fails a highlight without touching the match or its credit", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const match = await createMatch(user);
    await call("complete_analysis", await reserve(user, match), samplePayload());
    const [job] = await server<{ id: string }>(
      "insert into public.jobs (match_id, user_id, kind) values ($1, $2, 'highlight') returning id",
      [match, user],
    );
    await server(
      "insert into public.highlights (match_id, user_id, job_id, title, clips) values ($1, $2, $3, 'x', '[]')",
      [match, user, job!.id],
    );
    expect(await fail(job!.id)).toBe(true);
    expect((await matchRow(match)).status).toBe("ready");
    expect(await totalCredits(user)).toBe(0);
    expect((await one("select status from public.highlights where job_id = $1", job!.id)).status).toBe("failed");
  });

  it("reports an unknown job without raising", async () => {
    expect(await fail(randomUUID())).toBe(false);
  });
});

describe("revoke_grant", () => {
  it("removes unspent credits once", async () => {
    const user = await createUser();
    const ref = await grant(user, "purchase", 1);
    expect(await call("revoke_grant", ref)).toBe(1);
    expect(await call("revoke_grant", ref)).toBe(0);
    await expect(reserve(user, await createMatch(user))).rejects.toThrow("NO_CREDITS");
  });
});

describe("complete_analysis", () => {
  it("stores the report once and ignores everything after", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const match = await createMatch(user);
    const job = await reserve(user, match);
    expect(await call("record_progress", job, "tagging", 40)).toBe(true);
    expect((await matchRow(match)).status).toBe("processing");

    const results = await Promise.all(
      Array.from({ length: 4 }, () => call<boolean>("complete_analysis", job, samplePayload())),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const row = await matchRow(match);
    expect(row).toMatchObject({
      status: "ready",
      title: "Pacific Coast VC vs. Sierra Ridge VC",
      stats_version: 1,
      duration_seconds: 48,
      playback_key: null,
    });
    expect(row.stats.teams.team_a.points_won).toBe(5);
    const events = await server("select * from public.match_events where match_id = $1 order by seq", [match]);
    expect(events).toHaveLength(33);
    expect(events[3]).toMatchObject({ t: 4.3, player: "#15 MB", point_winner: "team_b", confidence: null });

    expect(await fail(job)).toBe(false);
    expect(await call("record_progress", job, "tagging", 10)).toBe(false);
    expect(await call("complete_analysis", job, samplePayload({ events: [] }))).toBe(false);
    expect((await matchRow(match)).status).toBe("ready");
    expect(await totalCredits(user)).toBe(0);
  });

  it("keeps the owner's title and stores nulls as nulls", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const match = await createMatch(user);
    await server("update public.matches set title = 'Regionals' where id = $1", [match]);
    const payload = samplePayload({
      tactical_summary: null,
      cost_usd: null,
      playback_key: "users/u/matches/m/playback.mp4",
      video_expires_at: inDays(90),
    });
    const job = await reserve(user, match);
    await call("complete_analysis", job, payload);
    const row = await matchRow(match);
    expect(row).toMatchObject({ title: "Regionals", tactical_summary: null });
    expect(row.playback_key).toBe(payload.playback_key);
    expect(row.video_expires_at).toEqual(new Date(payload.video_expires_at!));
    expect((await one("select cost_usd from public.jobs where id = $1", job)).cost_usd).toBeNull();
  });

  it("does not store a report after the job failed", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const match = await createMatch(user);
    const job = await reserve(user, match);
    await fail(job);
    expect(await call("complete_analysis", job, samplePayload())).toBe(false);
    expect((await matchRow(match)).status).toBe("failed");
  });

  it("settles a race between success and failure one way only", async () => {
    for (let i = 0; i < 10; i += 1) {
      const user = await createUser();
      await grant(user, "purchase", 1);
      const match = await createMatch(user);
      const job = await reserve(user, match);
      const [done, failed] = await Promise.all([
        call<boolean>("complete_analysis", job, samplePayload()),
        fail(job),
      ]);
      expect(done).not.toBe(failed);
      expect((await matchRow(match)).status).toBe(done ? "ready" : "failed");
      expect(await totalCredits(user)).toBe(done ? 0 : 1);
    }
  });

  it("rolls back completely when one contact is invalid", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const match = await createMatch(user);
    const job = await reserve(user, match);
    const payload = samplePayload();
    const bad = { ...payload, events: [...payload.events, { ...payload.events[0]!, zone_to: 9 }] };
    await expect(call("complete_analysis", job, bad)).rejects.toMatchObject({ code: "23514" });
    expect((await matchRow(match)).status).toBe("queued");
    expect(await call("complete_analysis", job, payload)).toBe(true);
  });
});

describe("record_progress", () => {
  it("never moves backwards but still counts as a heartbeat", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const job = await reserve(user, await createMatch(user));
    await call("record_progress", job, "tagging", 60);
    await server("update public.jobs set heartbeat_at = now() - interval '1 hour' where id = $1", [job]);
    await call("record_progress", job, "preparing", 10);
    const row = await one(
      "select *, heartbeat_at > now() - interval '1 minute' as fresh from public.jobs where id = $1",
      job,
    );
    expect(row).toMatchObject({ stage: "tagging", progress: 60, status: "running", fresh: true });
  });
});

describe("credit history", () => {
  it("keeps the use after the match is deleted", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const match = await createMatch(user);
    await reserve(user, match);
    await server("delete from public.matches where id = $1", [match]);
    expect(await server("select match_id, kind from public.credit_uses where user_id = $1", [user])).toEqual([
      { match_id: null, kind: "credit" },
    ]);
    expect(await totalCredits(user)).toBe(0);
  });
});

describe("hit_rate_limit", () => {
  it("allows exactly the limit under concurrency and separates keys", async () => {
    const key = randomUUID();
    const hits = await Promise.all(
      Array.from({ length: 15 }, () => call<boolean>("hit_rate_limit", key, 5, 86_400)),
    );
    expect(hits.filter(Boolean)).toHaveLength(5);
    expect(await call("hit_rate_limit", randomUUID(), 5, 86_400)).toBe(true);
  });
});
