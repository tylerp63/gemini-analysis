import "server-only";

import { limits } from "@/config/plans";
import {
  type JobErrorCode,
  jobErrorMessage,
  JOB_ERROR_CODES,
  type JobUserRow,
  type JobView,
} from "@/lib/contracts";
import { createAdminClient } from "@/lib/supabase/admin";

export function toJobView(job: JobUserRow): JobView {
  const known = JOB_ERROR_CODES.find((code) => code === job.error_code);
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    error:
      job.status === "failed"
        ? { code: known ?? "INTERNAL", message: jobErrorMessage(job.error_code) }
        : null,
  };
}

/** Fails a job and returns its credit once. False when it had already finished. `message` is internal. */
export async function failJob(jobId: string, code: JobErrorCode, message = ""): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("fail_job", {
    p_job: jobId,
    p_code: code,
    p_message: message,
  });
  if (error) throw error;
  return data;
}

export const staleCutoff = () =>
  new Date(Date.now() - limits.retention.staleJobMinutes * 60_000).toISOString();

/** Fails jobs of one match that stopped reporting. Called on reads, so nobody waits for the daily run. */
export async function failStaleJobs(matchId: string): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("jobs")
    .select("id")
    .eq("match_id", matchId)
    .in("status", ["queued", "running"])
    .lt("heartbeat_at", staleCutoff());
  if (error) throw error;
  let failed = 0;
  for (const job of data) if (await failJob(job.id, "STALE")) failed += 1;
  return failed;
}
