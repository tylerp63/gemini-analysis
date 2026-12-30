import "server-only";

import { after } from "next/server";
import { z } from "zod";
import { limits } from "@/config/plans";
import {
  type AnalysisResult,
  type JobErrorCode,
  type JobRow,
  type MatchRow,
  parseWorkerResult,
  type WorkerCallback,
} from "@/lib/contracts";
import { sendReportReady } from "@/lib/email";
import { logError, recordDaily } from "@/lib/http";
import {
  deleteMatchObjects,
  deleteObject,
  highlightKey,
  parseKey,
  playbackKey,
  sourceKey,
} from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { computeMatchStats } from "@/lib/volleyball";
import { recomputeStats } from "./events";
import { failJob } from "./jobs";

/** Model times can be slightly off at the edges. */
const EDGE_SECONDS = 2;

type Completed = Extract<WorkerCallback, { type: "completed" }>;

class ResultError extends Error {
  constructor(readonly code: "INTERNAL" | "NOT_VOLLEYBALL", message: string) {
    super(message);
    this.name = "ResultError";
  }
}

/**
 * Applies one verified callback. Returns false when it was not stored: the job is unknown, it had already
 * finished, or the result was unusable. That covers repeats, replays and late callbacks after a failure. The
 * worker stops a job when it sees false.
 */
export async function applyCallback(callback: WorkerCallback): Promise<boolean> {
  const db = createAdminClient();
  const { data: job, error } = await db
    .from("jobs")
    .select("*")
    .eq("id", callback.job_id)
    .maybeSingle();
  if (error) throw error;
  if (!job) {
    if (callback.type === "completed") await removeOrphans(callback.result);
    return false;
  }
  if (job.status === "succeeded" || job.status === "failed") return false;

  if (callback.type === "progress") {
    const { data, error: failed } = await db.rpc("record_progress", {
      p_job: job.id,
      p_stage: callback.stage,
      p_progress: callback.progress,
    });
    if (failed) throw failed;
    return data;
  }
  if (callback.type === "failed") return failFromWorker(job, callback.code, callback.message);

  try {
    return job.kind === "analysis"
      ? await completeAnalysis(job, callback)
      : await completeHighlight(job, callback);
  } catch (cause) {
    // A result we cannot use will not get better on a retry, so give the credit back now.
    // Anything else, such as a database error, is thrown: the worker then sends the callback again.
    if (cause instanceof ResultError || cause instanceof z.ZodError) {
      logError("callback.result", cause, { job_id: job.id });
      const code = cause instanceof ResultError ? cause.code : "INTERNAL";
      const message = cause instanceof ResultError ? cause.message : "The result was not valid.";
      await failFromWorker(job, code, message);
      // Not applied: the worker keeps the original file, so the owner can try again without a new upload.
      return false;
    }
    throw cause;
  }
}

/** Failures that come from the video, not from us. Each one may have cost a paid request. */
const UNUSABLE_VIDEO: readonly JobErrorCode[] = ["NOT_VOLLEYBALL", "VIDEO_INVALID", "WINDOW_INVALID"];

async function failFromWorker(job: JobRow, code: JobErrorCode, message: string): Promise<boolean> {
  const failed = await failJob(job.id, code, message);
  if (failed && job.kind === "analysis" && UNUSABLE_VIDEO.includes(code)) {
    await recordDaily("unusableVideos", job.user_id);
  }
  return failed;
}

async function completeAnalysis(job: JobRow, callback: Completed): Promise<boolean> {
  const db = createAdminClient();
  const { data: match, error } = await db.from("matches").select("*").eq("id", job.match_id).single();
  if (error) throw error;
  const result = checkResult(match, parseWorkerResult("analysis", callback.result));

  const { data: applied, error: failed } = await db.rpc("complete_analysis", {
    p_job: job.id,
    p_payload: {
      ...result,
      // Rows get their ids in the database, so these stats are saved again below with the real ones.
      stats: computeMatchStats(result.events.map((event) => ({ ...event, id: String(event.seq) }))),
      usage: callback.usage,
      cost_usd: callback.cost_usd,
      video_expires_at:
        match.source_type === "upload"
          ? new Date(Date.now() + limits.retention.videoDays * 86_400_000).toISOString()
          : null,
    },
  });
  if (failed) throw failed;
  if (!applied) return false;

  try {
    await recomputeStats(match.id);
  } catch (cause) {
    // The report is complete, and its page computes stats from the contacts.
    logError("callback.recompute", cause, { match_id: match.id });
  }
  after(() => finishAnalysis(match, result, job.id));
  return true;
}

function checkResult(match: MatchRow, result: AnalysisResult): AnalysisResult {
  const expected = match.source_type === "upload" ? playbackKey(match.user_id, match.id) : null;
  if (result.playback_key !== null && result.playback_key !== expected) {
    throw new ResultError("INTERNAL", "The worker returned an unexpected playback key.");
  }
  const events = result.events
    .filter(
      (event) =>
        event.t >= match.window_start - EDGE_SECONDS && event.t <= match.window_end + EDGE_SECONDS,
    )
    .map((event) => ({
      ...event,
      t: Math.min(Math.max(event.t, match.window_start), match.window_end),
    }));
  if (events.length === 0) {
    throw new ResultError("NOT_VOLLEYBALL", "The result had no contacts in the window.");
  }
  if (events.length < result.events.length) {
    console.warn(
      JSON.stringify({
        level: "warn",
        where: "callback.outside_window",
        match_id: match.id,
        dropped: result.events.length - events.length,
      }),
    );
  }
  return { ...result, events };
}

/** Runs after the answer is sent. Neither step may affect the report. */
async function finishAnalysis(match: MatchRow, result: AnalysisResult, jobId: string): Promise<void> {
  const db = createAdminClient();
  if (match.source_type === "upload" && result.playback_key) {
    try {
      // The trimmed copy is all we need from here on.
      await deleteObject(sourceKey(match.user_id, match.id));
      const { error } = await db.from("matches").update({ source_key: null }).eq("id", match.id);
      if (error) throw error;
    } catch (cause) {
      // The file is deleted with the rest of the match's video when it expires.
      logError("callback.source_cleanup", cause, { match_id: match.id });
    }
  }
  if (!match.is_simulated) {
    await sendReportReady({
      userId: match.user_id,
      matchId: match.id,
      title: match.title || result.title || null,
      jobId,
    });
  }
}

async function completeHighlight(job: JobRow, callback: Completed): Promise<boolean> {
  const { output_key } = parseWorkerResult("highlight", callback.result);
  const db = createAdminClient();
  const { data: highlight, error } = await db
    .from("highlights")
    .select("id")
    .eq("job_id", job.id)
    .maybeSingle();
  if (error) throw error;
  if (!highlight || output_key !== highlightKey(job.user_id, job.match_id, highlight.id)) {
    throw new ResultError("INTERNAL", "The worker returned an unexpected output key.");
  }
  const { data, error: failed } = await db.rpc("complete_highlight", {
    p_job: job.id,
    p_output_key: output_key,
    p_usage: callback.usage,
    p_cost: callback.cost_usd,
  });
  if (failed) throw failed;
  return data;
}

/** The account was deleted while the worker was still writing. Remove what it stored. */
async function removeOrphans(result: unknown): Promise<void> {
  const { playback_key, output_key } = (result ?? {}) as Record<string, unknown>;
  const key = playback_key ?? output_key;
  const ids = typeof key === "string" ? parseKey(key) : null;
  if (!ids) return;
  const { data, error } = await createAdminClient()
    .from("matches")
    .select("id")
    .eq("id", ids.matchId)
    .maybeSingle();
  if (error) throw error;
  if (!data) await deleteMatchObjects(ids.userId, ids.matchId);
}
