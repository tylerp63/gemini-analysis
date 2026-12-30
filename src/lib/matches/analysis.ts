import "server-only";

import { limits } from "@/config/plans";
import {
  type AnalysisDispatch,
  type AnalyzeResponse,
  JOB_ERROR_MESSAGES,
  type MatchRow,
  type StoredTeam,
  type TeamHint,
  youtubeWatchUrl,
} from "@/lib/contracts";
import { reserveMatch } from "@/lib/credits";
import { workerEnv } from "@/lib/env";
import {
  ApiError,
  assertWithinDaily,
  logError,
  recordDaily,
  requireOwnedMatch,
} from "@/lib/http";
import { headObject, playbackKey, sourceKey } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { callbackUrl, dispatchJob } from "@/lib/worker";
import { failJob, failStaleJobs } from "./jobs";
import { assertWindowAllowed } from "./manage";
import { hasStoredSource } from "./uploads";

function hint(team: StoredTeam | null): TeamHint | null {
  const name = team?.name || null;
  const jersey_color = team?.jersey_color || null;
  return name || jersey_color ? { name, jersey_color } : null;
}

function analysisDispatch(match: MatchRow, jobId: string): AnalysisDispatch {
  if (match.source_type === "youtube" ? !match.youtube_video_id : !hasStoredSource(match)) {
    throw new Error("The match has no source.");
  }
  return {
    job_id: jobId,
    kind: "analysis",
    callback_url: callbackUrl(),
    source:
      match.source_type === "youtube"
        ? { type: "youtube", url: youtubeWatchUrl(match.youtube_video_id!) }
        : { type: "upload", key: sourceKey(match.user_id, match.id) },
    window: { start: match.window_start, end: match.window_end },
    hints: { team_a: hint(match.team_a), team_b: hint(match.team_b) },
    playback_key: playbackKey(match.user_id, match.id),
  };
}

/** Confirms that the uploaded file is really there before a credit is spent. */
async function assertSourceReady(match: MatchRow): Promise<void> {
  if (match.source_type === "youtube") return;
  if (!hasStoredSource(match)) throw new ApiError("UPLOAD_INCOMPLETE");
  const stored = await headObject(sourceKey(match.user_id, match.id));
  if (stored?.size !== match.source_bytes) {
    throw new ApiError("UPLOAD_INCOMPLETE", "The uploaded file is no longer stored. Upload it again.");
  }
}

/** A failed analysis gives its credit back, so without these limits it could be repeated at our cost. */
async function assertDailyLimits(userId: string): Promise<void> {
  const { analysisStarts, unusableVideos } = limits.daily;
  await assertWithinDaily(
    "unusableVideos",
    userId,
    `${unusableVideos} of your analyses failed in the last 24 hours because of the video. Check that it shows a volleyball match, and try again later.`,
  );
  await assertWithinDaily(
    "analysisStarts",
    userId,
    `You can start ${analysisStarts} analyses in 24 hours. Try again later.`,
  );
}

/** Spends a credit or the trial and starts the worker. Any failure after spending gives it back. */
export async function startAnalysis(userId: string, matchId: string): Promise<AnalyzeResponse> {
  // Fails on a missing setting before anything is spent.
  const { mode } = workerEnv();
  await requireOwnedMatch(userId, matchId);
  await failStaleJobs(matchId);
  const match = await requireOwnedMatch(userId, matchId);
  if (["queued", "processing", "ready"].includes(match.status)) throw new ApiError("ALREADY_ACTIVE");
  assertWindowAllowed(match);
  await assertDailyLimits(userId);
  await assertSourceReady(match);

  const jobId = await reserveMatch(userId, matchId);

  try {
    // Read the row again: once it is queued, no upload route can change it.
    const reserved = await createAdminClient()
      .from("matches")
      .update({ is_simulated: mode === "mock" })
      .eq("id", matchId)
      .eq("status", "queued")
      .select("*")
      .single();
    if (reserved.error) throw reserved.error;
    await dispatchJob(analysisDispatch(reserved.data, jobId));
  } catch (cause) {
    logError("analysis.dispatch", cause, { job_id: jobId });
    await failJob(jobId, "DISPATCH_FAILED", cause instanceof Error ? cause.message : "");
    throw new ApiError("SERVICE_UNAVAILABLE", JOB_ERROR_MESSAGES.DISPATCH_FAILED);
  }
  await recordDaily("analysisStarts", userId);
  return { job_id: jobId, status: "queued" };
}
