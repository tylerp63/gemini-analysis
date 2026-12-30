import "server-only";

import type { z } from "zod";
import { limits, MAX_WINDOW_SECONDS, MIN_WINDOW_SECONDS, TRIAL_WINDOW_SECONDS } from "@/config/plans";
import {
  type createMatchBody,
  type CreateMatchResponse,
  type MatchRow,
  type MatchStatusResponse,
  parseYouTubeId,
  type patchMatchBody,
  type SignedUrlResponse,
} from "@/lib/contracts";
import { ApiError, requireOwnedMatch } from "@/lib/http";
import { deleteMatchObjects, presignPlayback } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { failStaleJobs, toJobView } from "./jobs";
import { videoAvailable } from "./queries";

export async function assertTrialUnused(userId: string): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("free_trial_used_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.free_trial_used_at) throw new ApiError("TRIAL_USED");
}

/** The limits are checked here again, not only when the draft is made. */
export function assertWindowAllowed(match: Pick<MatchRow, "window_start" | "window_end" | "is_trial">) {
  const length = match.window_end - match.window_start;
  const max = match.is_trial ? TRIAL_WINDOW_SECONDS : MAX_WINDOW_SECONDS;
  if (!(match.window_start >= 0 && length >= MIN_WINDOW_SECONDS && length <= max)) {
    throw new ApiError("VALIDATION_FAILED", undefined, {
      window_end: `Choose ${max / 60} minutes or less.`,
    });
  }
}

export async function createMatch(
  userId: string,
  body: z.output<typeof createMatchBody>,
): Promise<CreateMatchResponse> {
  assertWindowAllowed({ ...body, is_trial: body.trial });
  // Tells people early. The database enforces the trial when the analysis starts.
  if (body.trial) await assertTrialUnused(userId);
  const { data, error } = await createAdminClient()
    .from("matches")
    .insert({
      user_id: userId,
      source_type: body.source_type,
      youtube_video_id: body.source_type === "youtube" ? parseYouTubeId(body.youtube_url ?? "") : null,
      title: body.title ?? null,
      match_date: body.match_date ?? null,
      window_start: body.window_start,
      window_end: body.window_end,
      team_a: body.team_a_hint ?? null,
      team_b: body.team_b_hint ?? null,
      my_team: body.my_team ?? null,
      my_player: body.my_player ?? null,
      is_trial: body.trial,
    })
    .select("id,status")
    .single();
  if (error) throw error;
  return data;
}

export async function updateMatch(
  match: MatchRow,
  body: z.output<typeof patchMatchBody>,
): Promise<MatchRow> {
  const { team_a, team_b, ...rest } = body;
  const patch: Partial<MatchRow> = { ...rest };
  if (team_a) patch.team_a = { ...match.team_a, ...team_a };
  if (team_b) patch.team_b = { ...match.team_b, ...team_b };

  let update = createAdminClient()
    .from("matches")
    .update(patch)
    .eq("id", match.id)
    .eq("user_id", match.user_id);
  // The analysis writes the teams when it finishes, so a change made now would be lost.
  if (team_a || team_b) update = update.not("status", "in", "(queued,processing)");
  const { data, error } = await update.select("*").maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new ApiError("INVALID_STATE", "You can change the teams when the analysis has finished.");
  }
  return data;
}

/** Deletes the files, then the rows. If the files cannot be deleted the match stays, so it can be retried. */
export async function deleteMatch(match: MatchRow): Promise<void> {
  const db = createAdminClient();
  await failStaleJobs(match.id);
  const active = await db
    .from("jobs")
    .select("id")
    .eq("match_id", match.id)
    .in("status", ["queued", "running"])
    .limit(1);
  if (active.error) throw active.error;
  if (active.data.length > 0) {
    throw new ApiError("INVALID_STATE", "Wait for this match to finish processing, then delete it.");
  }
  if (match.source_type === "upload") await deleteMatchObjects(match.user_id, match.id);
  const { data, error } = await db
    .from("matches")
    .delete()
    .eq("id", match.id)
    .eq("user_id", match.user_id)
    .not("status", "in", "(queued,processing)")
    .select("id");
  if (error) throw error;
  if (data.length === 0) throw new ApiError("CONFLICT");
}

export async function getMatchStatus(userId: string, matchId: string): Promise<MatchStatusResponse> {
  let match = await requireOwnedMatch(userId, matchId);
  if ((await failStaleJobs(matchId)) > 0) match = await requireOwnedMatch(userId, matchId);

  const db = createAdminClient();
  const [jobs, highlights] = await Promise.all([
    db
      .from("jobs")
      .select("*")
      .eq("match_id", matchId)
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from("highlights")
      .select("id,status,job_id")
      .eq("match_id", matchId)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (jobs.error) throw jobs.error;
  if (highlights.error) throw highlights.error;

  const analysis = jobs.data.find((job) => job.kind === "analysis");
  return {
    match_id: match.id,
    status: match.status,
    is_simulated: match.is_simulated,
    job: analysis ? toJobView(analysis) : null,
    highlights: highlights.data.map(({ id, status, job_id }) => ({
      id,
      status,
      progress:
        status === "ready" ? 100 : (jobs.data.find((job) => job.id === job_id)?.progress ?? 0),
    })),
  };
}

export async function getVideoUrl(match: MatchRow): Promise<SignedUrlResponse> {
  if (match.source_type !== "upload") {
    throw new ApiError("INVALID_STATE", "This match plays from YouTube.");
  }
  if (!videoAvailable(match)) {
    const gone = match.video_deleted_at !== null || match.playback_key !== null;
    throw gone
      ? new ApiError("VIDEO_EXPIRED")
      : new ApiError("INVALID_STATE", "The video is not ready to play yet.");
  }
  const ttl = limits.playbackUrlTtlSeconds;
  return { url: await presignPlayback(match.user_id, match.id, ttl), expires_in: ttl };
}
