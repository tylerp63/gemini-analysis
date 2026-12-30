import { randomUUID } from "node:crypto";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { afterAll, inject } from "vitest";
import type { CompleteAnalysisPayload } from "@/lib/contracts";
import { computeMatchStats } from "@/lib/volleyball/stats";
import { sampleEvents, sampleMatch } from "@/lib/volleyball/sample-match";

const pool = new Pool({ connectionString: inject("databaseUrl"), max: 20 });
afterAll(() => pool.end());

export type Role = "postgres" | "service_role" | "authenticated" | "anon";

/** Runs in one transaction as a role, with the user id Supabase would put in the token. */
export async function as<T>(role: Role, user: string | null, work: (db: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      user ? JSON.stringify({ sub: user, role }) : "",
    ]);
    if (role !== "postgres") await client.query(`set local role ${role}`);
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** One query with the server's own role, which is how the app calls the functions. */
export async function server<R extends QueryResultRow>(sql: string, params: unknown[] = []) {
  return (await as("service_role", null, (db) => db.query<R>(sql, params))).rows;
}

export async function asUser<R extends QueryResultRow>(user: string, sql: string, params: unknown[] = []) {
  return as("authenticated", user, (db) => db.query<R>(sql, params));
}

/** Calls a function that returns one value. */
export async function call<T>(name: string, ...params: unknown[]): Promise<T> {
  const list = params.map((_, i) => `$${i + 1}`).join(", ");
  const [row] = await server<{ value: T }>(`select public.${name}(${list}) as value`, params);
  return row!.value;
}

export async function createUser(metadata: object = {}): Promise<string> {
  const id = randomUUID();
  await as("postgres", null, (db) =>
    db.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      `${id}@example.test`,
      metadata,
    ]),
  );
  return id;
}

export async function createMatch(user: string, options: { trial?: boolean } = {}): Promise<string> {
  const [row] = await server<{ id: string }>(
    `insert into public.matches (user_id, source_type, youtube_video_id, window_end, is_trial)
     values ($1, 'youtube', 'dQw4w9WgXcQ', 600, $2) returning id`,
    [user, options.trial ?? false],
  );
  return row!.id;
}

const DAY = 86_400_000;
export const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

export async function grant(
  user: string,
  kind: "monthly" | "purchase" | "adjustment",
  amount: number,
  expires: string | null = kind === "monthly" ? inDays(30) : null,
): Promise<string> {
  const ref = `ref_${randomUUID()}`;
  await call("grant_credits", user, kind, amount, expires, ref);
  return ref;
}

export async function remaining(ref: string): Promise<number> {
  const [row] = await server<{ remaining: number }>(
    "select remaining from public.credit_grants where source_ref = $1",
    [ref],
  );
  return row!.remaining;
}

export async function totalCredits(user: string): Promise<number> {
  const [row] = await server<{ total: number }>(
    `select coalesce(sum(remaining), 0)::int as total from public.credit_grants
     where user_id = $1 and (expires_at is null or expires_at > now())`,
    [user],
  );
  return row!.total;
}

export const reserve = (user: string, match: string) => call<string>("reserve_match", user, match);

export function samplePayload(extra: Partial<CompleteAnalysisPayload> = {}): CompleteAnalysisPayload {
  return {
    ...sampleMatch,
    playback_key: null,
    events: sampleEvents.map(({ id: _id, ...event }) => event),
    stats: computeMatchStats(sampleEvents),
    usage: { input_tokens: 10 },
    cost_usd: 0.25,
    video_expires_at: null,
    ...extra,
  };
}
