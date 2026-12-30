import "server-only";

import type { z } from "zod";
import {
  type createEventBody,
  type EventAction,
  type EventDeleteResponse,
  type EventMutationResponse,
  type EventRestoreResponse,
  type EventResult,
  type MatchEventRow,
  type MatchRow,
  type MatchStats,
  MAX_EVENTS_PER_MATCH,
  type patchEventBody,
  type WorkerEvent,
} from "@/lib/contracts";
import { ApiError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  aiVersion,
  computeMatchStats,
  formatTimestamp,
  replacesWinner,
  restoreContact,
  RESULTS_BY_ACTION,
} from "@/lib/volleyball";

const PAGE_SIZE = 1000;
const FIRST_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Reads every row of a query. The database returns at most 1,000 rows at a time and says nothing about the
 * rest, so long matches would silently lose contacts. The query must sort by id and return rows after `id`.
 */
export async function readAllRows<T extends { id: string }>(
  page: (id: string, size: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows[rows.length - 1]?.id ?? FIRST_ID, PAGE_SIZE);
    if (error) throw error;
    if (!data || data.length === 0) return rows;
    rows.push(...data);
  }
}

/** All contacts of a match that have not been deleted, in time order. Check access before calling. */
export async function fetchEvents(matchId: string): Promise<MatchEventRow[]> {
  const rows = await readAllRows<MatchEventRow>((id, size) =>
    createAdminClient()
      .from("match_events")
      .select("*")
      .eq("match_id", matchId)
      .is("deleted_at", null)
      .gt("id", id)
      .order("id")
      .limit(size),
  );
  return rows.sort((a, b) => a.t - b.t || a.seq - b.seq);
}

/**
 * Computes stats from the stored contacts and saves them. If someone else saved stats after we read the
 * contacts, ours may be missing their change, so read again.
 */
export async function recomputeStats(matchId: string): Promise<MatchStats> {
  const db = createAdminClient();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const { data: match, error } = await db
      .from("matches")
      .select("stats_version")
      .eq("id", matchId)
      .maybeSingle();
    if (error) throw error;
    if (!match) throw new ApiError("NOT_FOUND");

    const stats = computeMatchStats(await fetchEvents(matchId));
    const saved = await db
      .from("matches")
      .update({ stats, stats_version: match.stats_version + 1 })
      .eq("id", matchId)
      .eq("stats_version", match.stats_version)
      .select("id");
    if (saved.error) throw saved.error;
    if (saved.data.length > 0) return stats;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * (attempt + 1)));
  }
  throw new ApiError("CONFLICT");
}

// --- Corrections -------------------------------------------------------------------------------------------

function assertEditable(match: MatchRow): void {
  if (match.status !== "ready") {
    throw new ApiError("INVALID_STATE", "You can correct contacts once the analysis is ready.");
  }
}

function assertResultFits(action: EventAction, result: EventResult): void {
  if (!RESULTS_BY_ACTION[action].includes(result)) {
    throw new ApiError("VALIDATION_FAILED", undefined, {
      result: "That result does not go with this action.",
    });
  }
}

function assertInWindow(match: MatchRow, t: number): void {
  if (t < match.window_start || t > match.window_end) {
    const from = formatTimestamp(match.window_start);
    const to = formatTimestamp(match.window_end);
    throw new ApiError("VALIDATION_FAILED", undefined, { t: `Choose a time from ${from} to ${to}.` });
  }
}

const originalVersion = (event: MatchEventRow) => aiVersion(event) as WorkerEvent | null;

async function requireEvent(matchId: string, eventId: string): Promise<MatchEventRow> {
  const { data, error } = await createAdminClient()
    .from("match_events")
    .select("*")
    .eq("id", eventId)
    .eq("match_id", matchId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError("NOT_FOUND");
  return data;
}

/**
 * A rally has one point. When the owner says who won it, the other answers in the same rally are cleared. Otherwise
 * they would override the correction.
 */
async function clearOtherWinners(event: MatchEventRow): Promise<void> {
  if (!event.point_winner) return;
  const db = createAdminClient();
  const { data, error } = await db
    .from("match_events")
    .select("*")
    .eq("match_id", event.match_id)
    .eq("set_number", event.set_number)
    .eq("rally_number", event.rally_number)
    .neq("id", event.id)
    .not("point_winner", "is", null)
    .is("deleted_at", null);
  if (error) throw error;
  for (const other of data.filter((row) => replacesWinner(event, row))) {
    const update = await db
      .from("match_events")
      .update({
        // Not `edited_at`: nobody looked at this contact, so an uncertain one still has to be checked.
        point_winner: null,
        original: originalVersion(other),
      })
      .eq("id", other.id);
    if (update.error) throw update.error;
  }
}

export async function createEvent(
  match: MatchRow,
  body: z.output<typeof createEventBody>,
): Promise<EventMutationResponse> {
  assertEditable(match);
  assertInWindow(match, body.t);
  assertResultFits(body.action, body.result);
  const db = createAdminClient();
  const last = await db
    .from("match_events")
    .select("seq", { count: "exact" })
    .eq("match_id", match.id)
    .order("seq", { ascending: false })
    .limit(1);
  if (last.error) throw last.error;
  if ((last.count ?? 0) >= MAX_EVENTS_PER_MATCH) {
    throw new ApiError("INVALID_STATE", "This match has reached the limit for contacts.");
  }
  const { data: event, error } = await db
    .from("match_events")
    .insert({ ...body, match_id: match.id, seq: (last.data[0]?.seq ?? 0) + 1, source: "user" })
    .select("*")
    .single();
  if (error) throw error;
  await clearOtherWinners(event);
  return { event, stats: await recomputeStats(match.id) };
}

export async function updateEvent(
  match: MatchRow,
  eventId: string,
  body: z.output<typeof patchEventBody>,
): Promise<EventMutationResponse> {
  assertEditable(match);
  const current = await requireEvent(match.id, eventId);
  const next = { ...current, ...body };
  const changed = (field: keyof typeof body) => next[field] !== current[field];
  if (changed("t")) assertInWindow(match, next.t);
  if (changed("action") || changed("result")) assertResultFits(next.action, next.result);

  const patch: Partial<MatchEventRow> = {
    ...body,
    edited_at: new Date().toISOString(),
    original: originalVersion(current),
  };
  const outcomeChanged = changed("team") || changed("action") || changed("result");
  if (body.point_winner === undefined && outcomeChanged) patch.point_winner = null;
  const { data: event, error } = await createAdminClient()
    .from("match_events")
    .update(patch)
    .eq("id", eventId)
    .eq("match_id", match.id)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!event) throw new ApiError("NOT_FOUND");
  if (body.point_winner) await clearOtherWinners(event);
  return { event, stats: await recomputeStats(match.id) };
}

export async function removeEvent(match: MatchRow, eventId: string): Promise<EventDeleteResponse> {
  assertEditable(match);
  const { data, error } = await createAdminClient()
    .from("match_events")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", eventId)
    .eq("match_id", match.id)
    .is("deleted_at", null)
    .select("id");
  if (error) throw error;
  if (data.length === 0) throw new ApiError("NOT_FOUND");
  return { id: eventId, stats: await recomputeStats(match.id) };
}

/** Undoes a deletion, or the corrections of one contact. The rules are in `restoreContact`. Doing it twice is fine. */
export async function restoreEvent(match: MatchRow, eventId: string): Promise<EventRestoreResponse> {
  assertEditable(match);
  const db = createAdminClient();
  const target = await db
    .from("match_events")
    .select("*")
    .eq("id", eventId)
    .eq("match_id", match.id)
    .maybeSingle();
  if (target.error) throw target.error;
  if (!target.data) throw new ApiError("NOT_FOUND");

  // The contact may have been moved to another rally, so look at all of them.
  const others = (await fetchEvents(match.id)).filter((event) => event.id !== eventId);
  const changed = restoreContact([...others, target.data], eventId);
  // The contact itself comes last. If a save before it fails, trying again finds everything still to do.
  for (const event of changed.toReversed()) {
    const { id, match_id: _m, created_at: _c, source: _s, ...fields } = event;
    const { error } = await db.from("match_events").update(fields).eq("id", id).eq("match_id", match.id);
    if (error) throw error;
  }
  return {
    events: changed.length > 0 ? changed : [target.data],
    stats: await recomputeStats(match.id),
  };
}
