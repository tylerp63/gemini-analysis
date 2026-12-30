import "server-only";

import { createHash } from "node:crypto";
import { limits } from "@/config/plans";
import {
  type HighlightRow,
  JOB_USER_COLUMNS,
  type JobView,
  type MatchEventRow,
  type MatchRow,
  type MatchStats,
  playbackOffset,
  SHARE_LINK_USER_COLUMNS,
  type ShareLinkUserRow,
  type StoredTeam,
  type TacticalSummary,
  type TeamId,
} from "@/lib/contracts";
import { workerMode } from "@/lib/env";
import { presignPlayback } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  aggregateTrends,
  computeMatchStats,
  isOverruled,
  type SeasonTrends,
  type SetSummary,
  type TrendMatch,
} from "@/lib/volleyball";
import { fetchEvents, readAllRows } from "./events";
import { toJobView } from "./jobs";

/**
 * Reads for pages. They use the secret key, so each one filters by the owner or by the share token itself.
 * Pass the id from `getSessionUser()`, never one from the request.
 */

export interface MatchListItem {
  id: string;
  title: string | null;
  status: MatchRow["status"];
  source_type: MatchRow["source_type"];
  youtube_video_id: string | null;
  match_date: string | null;
  created_at: string;
  is_trial: boolean;
  is_simulated: boolean;
  my_team: TeamId | null;
  my_player: string | null;
  team_a: StoredTeam | null;
  team_b: StoredTeam | null;
  /** Null until the analysis is ready. */
  sets: SetSummary[] | null;
  sets_won: Record<TeamId, number> | null;
  /** The running analysis, only while the match is queued or processing. */
  job: JobView | null;
}

export interface MatchList {
  /** Newest first. */
  matches: MatchListItem[];
  /** Pass as `before` to get the next page. Null on the last page. */
  next: string | null;
}

export async function listMatches(
  userId: string,
  options: { limit?: number; before?: string | null } = {},
): Promise<MatchList> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const db = createAdminClient();
  let query = db
    .from("matches")
    .select(
      "id,title,status,source_type,youtube_video_id,match_date,created_at,is_trial,is_simulated," +
        "my_team,my_player,team_a,team_b,sets:stats->sets,sets_won:stats->sets_won",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit + 1);
  if (options.before && !Number.isNaN(Date.parse(options.before))) {
    query = query.lt("created_at", options.before);
  }
  const { data, error } = await query.overrideTypes<Omit<MatchListItem, "job">[], { merge: false }>();
  if (error) throw error;

  const page = data.slice(0, limit);
  const active = page.filter((m) => m.status === "queued" || m.status === "processing");
  const jobs = new Map<string, JobView>();
  if (active.length > 0) {
    const result = await db
      .from("jobs")
      .select(JOB_USER_COLUMNS)
      .eq("user_id", userId)
      .eq("kind", "analysis")
      .in("status", ["queued", "running"])
      .in(
        "match_id",
        active.map((m) => m.id),
      );
    if (result.error) throw result.error;
    for (const job of result.data) jobs.set(job.match_id, toJobView(job));
  }
  return {
    matches: page.map((match) => ({ ...match, job: jobs.get(match.id) ?? null })),
    next: data.length > limit ? page[page.length - 1]!.created_at : null,
  };
}

/** Where the film room plays from. `offset` is subtracted from an event's `t` to get player time. */
export type MatchVideo =
  | { type: "youtube"; video_id: string; offset: 0 }
  | {
      type: "upload";
      /** Owner: fetch a link from GET /api/matches/:id/video. Shared page: use `url`. */
      url: string | null;
      offset: number;
      /** When the file is due to be deleted. */
      expires_at: string | null;
    };

export interface MatchReport {
  match: MatchRow;
  /** Contacts that have not been deleted, in time order. Use `scoreEvents` for the running score. */
  events: MatchEventRow[];
  /** Null until the match is ready. Always computed from `events`. */
  stats: MatchStats | null;
  /** The latest analysis job. */
  job: JobView | null;
  highlights: HighlightRow[];
  /** Links that still work. */
  share_links: ShareLinkUserRow[];
  /** Null when there is nothing to play, for example after the file was deleted. */
  video: MatchVideo | null;
}

export function videoAvailable(match: MatchRow, now = Date.now()): boolean {
  return (
    match.source_type === "upload" &&
    match.playback_key !== null &&
    match.video_deleted_at === null &&
    (match.video_expires_at === null || Date.parse(match.video_expires_at) > now)
  );
}

function matchVideo(match: MatchRow): MatchVideo | null {
  if (match.source_type === "youtube") {
    return match.youtube_video_id
      ? { type: "youtube", video_id: match.youtube_video_id, offset: 0 }
      : null;
  }
  if (!videoAvailable(match)) return null;
  return {
    type: "upload",
    url: null,
    offset: playbackOffset(match),
    expires_at: match.video_expires_at,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The owner's report, or null when the match does not exist or belongs to someone else. */
export async function getMatchReport(userId: string, matchId: string): Promise<MatchReport | null> {
  if (!UUID.test(matchId)) return null;
  const db = createAdminClient();
  const { data: match, error } = await db
    .from("matches")
    .select("*")
    .eq("id", matchId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!match) return null;

  const [events, jobs, highlights, links] = await Promise.all([
    match.status === "ready" ? fetchEvents(matchId) : [],
    db
      .from("jobs")
      .select(JOB_USER_COLUMNS)
      .eq("match_id", matchId)
      .eq("kind", "analysis")
      .order("created_at", { ascending: false })
      .limit(1),
    db
      .from("highlights")
      .select("*")
      .eq("match_id", matchId)
      .order("created_at", { ascending: false })
      .limit(100),
    db
      .from("share_links")
      .select(SHARE_LINK_USER_COLUMNS)
      .eq("match_id", matchId)
      .is("revoked_at", null)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  const failed = jobs.error ?? highlights.error ?? links.error;
  if (failed) throw failed;

  return {
    match,
    events,
    stats: match.status === "ready" ? computeMatchStats(events) : null,
    job: jobs.data?.[0] ? toJobView(jobs.data[0]) : null,
    highlights: highlights.data ?? [],
    share_links: links.data ?? [],
    video: matchVideo(match),
  };
}

/**
 * What a stranger with the link may see. No "my team" or "my player", and no owner id or storage key, except that
 * the address of a shared upload contains both. The ids are random and give no access. That address works until
 * it expires, up to an hour, even if the link is turned off in the meantime. Deleting the video ends it at once.
 */
export interface SharedReport {
  match: {
    title: string | null;
    match_date: string | null;
    window_start: number;
    window_end: number;
    is_simulated: boolean;
    team_a: StoredTeam | null;
    team_b: StoredTeam | null;
    tactical_summary: TacticalSummary | null;
  };
  events: SharedEvent[];
  stats: MatchStats;
  /** YouTube is always included. An uploaded file is included only if the owner turned that on. */
  video: MatchVideo | null;
}
export type SharedEvent = Omit<
  MatchEventRow,
  "match_id" | "source" | "original" | "created_at" | "deleted_at"
>;

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The report behind a share link, or null for an unknown or revoked token. Never cache the result. */
export async function getSharedReport(token: string): Promise<SharedReport | null> {
  // 32 random bytes in base64url.
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const db = createAdminClient();
  const link = await db
    .from("share_links")
    .select("match_id,include_video")
    .eq("token_hash", hashShareToken(token))
    .is("revoked_at", null)
    .maybeSingle();
  if (link.error) throw link.error;
  if (!link.data) return null;

  const { data: match, error } = await db
    .from("matches")
    .select("*")
    .eq("id", link.data.match_id)
    .eq("status", "ready")
    .maybeSingle();
  if (error) throw error;
  if (!match) return null;

  const events = await fetchEvents(match.id);
  let video = matchVideo(match);
  if (video?.type === "upload") {
    video = link.data.include_video
      ? {
          ...video,
          url: await presignPlayback(match.user_id, match.id, limits.playbackUrlTtlSeconds),
        }
      : null;
  }
  return {
    match: {
      title: match.title,
      match_date: match.match_date,
      window_start: match.window_start,
      window_end: match.window_end,
      is_simulated: match.is_simulated,
      team_a: match.team_a,
      team_b: match.team_b,
      tactical_summary: match.tactical_summary,
    },
    // The page does not learn what a person changed, so claims that a correction overruled are left out here.
    events: events.map((event) => {
      const { match_id: _m, source: _s, original: _o, created_at: _c, deleted_at: _d, ...shared } = event;
      return isOverruled(event, events) ? { ...shared, point_winner: null } : shared;
    }),
    stats: computeMatchStats(events),
    video,
  };
}

/**
 * The user's own line across all finished matches. Matches without a chosen player are in `skipped`. Simulated
 * matches count only where every match is simulated, which is local work and tests.
 */
export async function getTrends(userId: string): Promise<SeasonTrends> {
  type Row = Omit<TrendMatch, "stats"> & { players: MatchStats["players"] | null };
  const shown = workerMode() === "mock" ? [true, false] : [false];
  const rows = await readAllRows<Row>((id, size) =>
    createAdminClient()
      .from("matches")
      // Only the player lines: a full report is far larger and trends do not read the rest.
      .select("id,title,match_date,created_at,my_team,my_player,players:stats->players")
      .eq("user_id", userId)
      .eq("status", "ready")
      .in("is_simulated", shown)
      .gt("id", id)
      .order("id")
      .limit(size)
      .overrideTypes<Row[], { merge: false }>(),
  );
  return aggregateTrends(
    rows.map(({ players, ...match }) => ({
      ...match,
      stats: players ? ({ players } as MatchStats) : null,
    })),
  );
}
