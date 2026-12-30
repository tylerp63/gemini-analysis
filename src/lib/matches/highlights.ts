import "server-only";

import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { limits } from "@/config/plans";
import {
  type createHighlightBody,
  type HighlightRow,
  JOB_ERROR_MESSAGES,
  type MatchRow,
  playbackOffset,
  type SignedUrlResponse,
} from "@/lib/contracts";
import { workerEnv } from "@/lib/env";
import { ApiError, logError } from "@/lib/http";
import { highlightKey, playbackKey, presignGet } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { callbackUrl, dispatchJob } from "@/lib/worker";
import { failJob } from "./jobs";
import { videoAvailable } from "./queries";

export async function createHighlight(
  match: MatchRow,
  body: z.output<typeof createHighlightBody>,
): Promise<HighlightRow> {
  if (match.source_type !== "upload") {
    throw new ApiError("INVALID_STATE", "Highlight clips only work with uploaded video.");
  }
  if (match.status !== "ready") throw new ApiError("INVALID_STATE");
  if (!videoAvailable(match)) {
    throw match.playback_key || match.video_deleted_at
      ? new ApiError("VIDEO_EXPIRED")
      : new ApiError("INVALID_STATE", "This match has no video to cut clips from.");
  }
  const fields: Record<string, string> = {};
  body.clips.forEach((clip, index) => {
    if (clip.start < match.window_start || clip.end > match.window_end) {
      fields[`clips.${index}`] = "This clip is outside the analyzed part of the video.";
    }
  });
  if (Object.keys(fields).length > 0) throw new ApiError("VALIDATION_FAILED", undefined, fields);

  workerEnv();
  const db = createAdminClient();
  const id = randomUUID();
  const job = await db
    .from("jobs")
    .insert({ match_id: match.id, user_id: match.user_id, kind: "highlight", stage: "queued" })
    .select("id")
    .single();
  if (job.error) throw job.error;

  try {
    const { data, error } = await db
      .from("highlights")
      .insert({
        id,
        match_id: match.id,
        user_id: match.user_id,
        job_id: job.data.id,
        title: body.title,
        clips: body.clips,
      })
      .select("*")
      .single();
    if (error) throw error;
    const offset = playbackOffset(match);
    await dispatchJob({
      job_id: job.data.id,
      kind: "highlight",
      callback_url: callbackUrl(),
      playback_key: playbackKey(match.user_id, match.id),
      output_key: highlightKey(match.user_id, match.id, id),
      clips: body.clips.map((clip) => ({
        start: clip.start - offset,
        end: clip.end - offset,
        label: clip.label,
      })),
    });
    return data;
  } catch (cause) {
    logError("highlight.dispatch", cause, { job_id: job.data.id });
    await failJob(job.data.id, "DISPATCH_FAILED", cause instanceof Error ? cause.message : "");
    throw new ApiError("SERVICE_UNAVAILABLE", JOB_ERROR_MESSAGES.DISPATCH_FAILED);
  }
}

export async function getHighlightUrl(
  userId: string,
  highlightId: string,
): Promise<SignedUrlResponse> {
  const db = createAdminClient();
  const { data: highlight, error } = await db
    .from("highlights")
    .select("*")
    .eq("id", highlightId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!highlight) throw new ApiError("NOT_FOUND");
  if (highlight.status !== "ready") {
    throw new ApiError("INVALID_STATE", "These clips are not ready yet.");
  }
  const match = await db
    .from("matches")
    .select("*")
    .eq("id", highlight.match_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (match.error) throw match.error;
  // Clips are cut from the uploaded video and are deleted with it.
  if (!match.data || !videoAvailable(match.data)) throw new ApiError("VIDEO_EXPIRED");

  const ttl = limits.downloadUrlTtlSeconds;
  const key = highlightKey(userId, highlight.match_id, highlight.id);
  const name = `highlights-${highlight.id.slice(0, 8)}.mp4`;
  return { url: await presignGet(key, ttl, name), expires_in: ttl };
}
