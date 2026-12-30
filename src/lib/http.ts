import "server-only";

import { NextResponse } from "next/server";
import type { z } from "zod";
import { limits } from "@/config/plans";
import {
  API_ERRORS,
  type ApiErrorBody,
  type ApiErrorCode,
  DB_ERROR_CODES,
  type MatchRow,
} from "@/lib/contracts";
import { appUrl } from "@/lib/env.public";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser, type SessionUser } from "@/lib/supabase/server";

/** Throw this from a route handler to send a specific error. `message` is shown to the user. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly fields?: Record<string, string>;

  constructor(code: ApiErrorCode, message?: string, fields?: Record<string, string>) {
    super(message ?? API_ERRORS[code].message);
    this.name = "ApiError";
    this.code = code;
    this.fields = fields;
  }

  get status(): number {
    return API_ERRORS[this.code].status;
  }
}

export function jsonError(
  code: ApiErrorCode,
  message?: string,
  options: { fields?: Record<string, string>; headers?: HeadersInit } = {},
): NextResponse<ApiErrorBody> {
  const { status, message: fallback } = API_ERRORS[code];
  const error = { code, message: message ?? fallback, ...(options.fields && { fields: options.fields }) };
  const headers = new Headers(options.headers);
  headers.set("Cache-Control", "no-store");
  return NextResponse.json({ error }, { status, headers });
}

export function json<T>(body: T, init: ResponseInit = {}): NextResponse<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return NextResponse.json(body, { ...init, headers });
}

function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join(".")] ??= issue.message;
  return fields;
}

/** Turns an exception raised by our database functions into an ApiError, or null for anything else. */
export function fromDatabaseError(error: { message?: string } | null | undefined): ApiError | null {
  const code = DB_ERROR_CODES.find((value) => value === error?.message);
  return code ? new ApiError(code) : null;
}

/** Logs an error by name and code only. Messages can hold emails, URLs or bodies, so they stay out. */
export function logError(where: string, error: unknown, ids: Record<string, string> = {}): void {
  const info = error as { name?: unknown; code?: unknown } | null;
  console.error(
    JSON.stringify({
      level: "error",
      where,
      name: typeof info?.name === "string" ? info.name : typeof error,
      code: typeof info?.code === "string" ? info.code : undefined,
      ...ids,
    }),
  );
}

type Handler<C> = (request: Request, context: C) => Promise<Response>;

/** Wraps a route handler so that every failure becomes a safe JSON error. */
export function route<C = { params: Promise<Record<string, never>> }>(
  name: string,
  handler: Handler<C>,
): Handler<C> {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof ApiError) {
        const headers = error instanceof RateLimitError ? error.headers : undefined;
        return jsonError(error.code, error.message, { fields: error.fields, headers });
      }
      logError(name, error);
      return jsonError("INTERNAL");
    }
  };
}

/** Validates route params. A malformed id is reported as not found. */
export async function parseParams<S extends z.ZodType>(
  context: { params: Promise<unknown> },
  schema: S,
): Promise<z.output<S>> {
  const result = schema.safeParse(await context.params);
  if (!result.success) throw new ApiError("NOT_FOUND");
  return result.data;
}

// --- Reading bodies ----------------------------------------------------------------------------------------

export const DEFAULT_BODY_LIMIT = 64 * 1024;

/** Reads the raw body and stops as soon as it passes the limit, whatever Content-Length claims. */
export async function readBody(request: Request, maxBytes = DEFAULT_BODY_LIMIT): Promise<Uint8Array> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    throw new ApiError("PAYLOAD_TOO_LARGE");
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ApiError("PAYLOAD_TOO_LARGE");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The exact body text, for signature checks. */
export async function readText(request: Request, maxBytes = DEFAULT_BODY_LIMIT): Promise<string> {
  return new TextDecoder().decode(await readBody(request, maxBytes));
}

/** Reads and validates a JSON body. An empty body counts as `{}`, so all-optional bodies may be left out. */
export async function readJson<S extends z.ZodType>(
  request: Request,
  schema: S,
  options: { maxBytes?: number } = {},
): Promise<z.output<S>> {
  const text = await readText(request, options.maxBytes);
  let value: unknown = {};
  if (text.trim()) {
    if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
      throw new ApiError("BAD_REQUEST", "Send JSON.");
    }
    try {
      value = JSON.parse(text);
    } catch {
      throw new ApiError("BAD_REQUEST", "That was not valid JSON.");
    }
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError("VALIDATION_FAILED", undefined, fieldErrors(result.error));
  }
  return result.data;
}

// --- Guards ------------------------------------------------------------------------------------------------

/**
 * Stops cross-site requests. Browsers send Origin with every POST, PATCH and DELETE. It must be the app's
 * address or the host being called, which covers preview deployments.
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) {
    if (request.headers.get("sec-fetch-site") === "same-origin") return;
    throw new ApiError("BAD_ORIGIN");
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new ApiError("BAD_ORIGIN");
  }
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (parsed.origin === new URL(appUrl()).origin || parsed.host === host) return;
  throw new ApiError("BAD_ORIGIN");
}

/** The signed-in user, from verified claims. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new ApiError("UNAUTHENTICATED");
  return user;
}

/** The first two checks of every mutation: same origin, then signed in. */
export async function requireMutation(request: Request): Promise<SessionUser> {
  assertSameOrigin(request);
  return requireUser();
}

/** Requires that the account has confirmed its age and accepted the terms. */
export async function requireOnboarded(userId: string): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("age_confirmed_at,terms_accepted_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.age_confirmed_at || !data.terms_accepted_at) throw new ApiError("ONBOARDING_REQUIRED");
}

/** Loads a match the user owns. Someone else's match reads as not found, so ids cannot be probed. */
export async function requireOwnedMatch(userId: string, matchId: string): Promise<MatchRow> {
  const { data, error } = await createAdminClient()
    .from("matches")
    .select("*")
    .eq("id", matchId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError("NOT_FOUND");
  return data;
}

// --- Rate limits -------------------------------------------------------------------------------------------

class RateLimitError extends ApiError {
  readonly headers: HeadersInit;
  constructor(retryAfter: number, message?: string) {
    super("RATE_LIMITED", message);
    this.headers = { "Retry-After": String(retryAfter) };
  }
}

/** Limits per route. `limit` hits per `windowSeconds`. */
export const RATE_LIMITS = {
  createMatch: { limit: 20, windowSeconds: 3600 },
  analyze: { limit: 20, windowSeconds: 3600 },
  upload: { limit: 600, windowSeconds: 3600 },
  edit: { limit: 120, windowSeconds: 60 },
  highlight: { limit: 20, windowSeconds: 3600 },
  share: { limit: 30, windowSeconds: 3600 },
  billing: { limit: 20, windowSeconds: 3600 },
  read: { limit: 240, windowSeconds: 60 },
  account: { limit: 5, windowSeconds: 3600 },
} as const;
export type RateLimitName = keyof typeof RATE_LIMITS;

/** Counts one request against `name` for `subject` (a user id, never an email). Throws when over the limit. */
export async function enforceRateLimit(name: RateLimitName, subject: string): Promise<void> {
  const { limit, windowSeconds } = RATE_LIMITS[name];
  const { data, error } = await createAdminClient().rpc("hit_rate_limit", {
    p_key: `${name}:${subject}`,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  if (!data) {
    throw new RateLimitError(windowSeconds - (Math.floor(Date.now() / 1000) % windowSeconds));
  }
}

export type DailyLimitName = keyof typeof limits.daily;
const HOUR_SECONDS = 3600;
const DAY_MS = 24 * HOUR_SECONDS * 1000;

/**
 * Adds one to a user's daily count. The counts are kept by the hour and apart from matches and jobs, so deleting
 * a match does not reset them. A failure here is only logged: what is being counted has already happened.
 */
export async function recordDaily(name: DailyLimitName, userId: string): Promise<void> {
  const { error } = await createAdminClient().rpc("hit_rate_limit", {
    p_key: `${name}:${userId}`,
    p_limit: limits.daily[name],
    p_window_seconds: HOUR_SECONDS,
  });
  if (error) logError(`daily_limit.${name}`, error);
}

/** Throws when the last 24 hours already hold the full count. */
export async function assertWithinDaily(
  name: DailyLimitName,
  userId: string,
  message: string,
): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("rate_limits")
    .select("window_start,count")
    .eq("key", `${name}:${userId}`)
    .gt("window_start", new Date(Date.now() - DAY_MS).toISOString())
    .order("window_start");
  if (error) throw error;
  if (data.reduce((sum, hour) => sum + hour.count, 0) < limits.daily[name]) return;
  const oldestEnds = Date.parse(data[0]!.window_start) + DAY_MS;
  throw new RateLimitError(Math.max(1, Math.ceil((oldestEnds - Date.now()) / 1000)), message);
}
