import "server-only";

import { limits } from "@/config/plans";
import type { MaintenanceResponse } from "@/lib/contracts";
import { logError } from "@/lib/http";
import { deleteMatchObjects, deleteUserObjects } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { failJob, staleJobs } from "./jobs";

const BATCH = 500;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * The daily clean-up. Every step is safe to repeat. One bad item is logged and skipped, so it cannot block the
 * rest; `failures` says whether that happened. Anything over the batch size waits for the next run.
 */
export async function runMaintenance(): Promise<{ result: MaintenanceResponse; failures: number }> {
  const db = createAdminClient();
  let failures = 0;

  async function each<T extends { id: string }>(
    step: string,
    query: PromiseLike<{ data: T[] | null; error: unknown }>,
    work: (item: T) => Promise<boolean>,
  ): Promise<number> {
    const { data, error } = await query;
    if (error) {
      failures += 1;
      logError(`maintenance.${step}`, error);
      return 0;
    }
    let done = 0;
    for (const item of data ?? []) {
      try {
        if (await work(item)) done += 1;
      } catch (cause) {
        failures += 1;
        logError(`maintenance.${step}`, cause, { id: item.id });
      }
    }
    return done;
  }

  const stale_jobs_failed = await each(
    "stale_jobs",
    db
      .from("jobs")
      .select("id")
      .or(staleJobs())
      .order("heartbeat_at")
      .limit(BATCH),
    (job) => failJob(job.id, "STALE"),
  );

  // Files go first and the row second, so a failed delete is found again tomorrow.
  const videos_deleted = await each(
    "expired_videos",
    db
      .from("matches")
      .select("id,user_id")
      .is("video_deleted_at", null)
      .lt("video_expires_at", new Date().toISOString())
      .order("video_expires_at")
      .limit(BATCH),
    async (match) => {
      // A highlight job would store its clip after the files are gone. No new one can start on expired video,
      // so the next run takes this match.
      const active = await db
        .from("jobs")
        .select("id")
        .eq("match_id", match.id)
        .in("status", ["queued", "running"])
        .limit(1);
      if (active.error) throw active.error;
      if (active.data.length > 0) return false;

      await deleteMatchObjects(match.user_id, match.id);
      const { error } = await db
        .from("matches")
        .update({
          video_deleted_at: new Date().toISOString(),
          source_key: null,
          playback_key: null,
        })
        .eq("id", match.id);
      if (error) throw error;
      return true;
    },
  );

  const cutoff = ago(limits.retention.abandonedUploadHours * HOUR);
  const uploads_abandoned = await each(
    "abandoned_uploads",
    db
      .from("matches")
      .select("id,user_id,status")
      .in("status", ["draft", "uploading", "failed"])
      .not("source_key", "is", null)
      .lt("updated_at", cutoff)
      .order("updated_at")
      .limit(BATCH),
    async (match) => {
      const status = match.status === "failed" ? "failed" : "draft";
      // The row goes first here. An analysis that started since the select no longer matches, and one that starts
      // later finds no size and returns its credit. The key stays until the files are gone, so that a run that is
      // cut off is repeated a day later.
      const claimed = await db
        .from("matches")
        .update({ source_bytes: null, upload_id: null, status })
        .eq("id", match.id)
        .eq("status", match.status)
        .lt("updated_at", cutoff)
        .select("id");
      if (claimed.error) throw claimed.error;
      if (claimed.data.length === 0) return false;
      await deleteMatchObjects(match.user_id, match.id);
      const { error } = await db
        .from("matches")
        .update({ source_key: null })
        .eq("id", match.id)
        .eq("status", status)
        .is("source_bytes", null)
        .is("upload_id", null);
      if (error) throw error;
      return true;
    },
  );

  // Catches files that a job stored after its account was deleted. No job runs for as long as a day.
  const deleted_accounts_cleared = await each(
    "deleted_accounts",
    db.from("deleted_accounts").select("id,created_at").order("created_at").limit(BATCH),
    async (account) => {
      await deleteUserObjects(account.id);
      if (account.created_at > ago(24 * HOUR)) return false;
      const { error } = await db.from("deleted_accounts").delete().eq("id", account.id);
      if (error) throw error;
      return true;
    },
  );

  const purged = await db
    .from("rate_limits")
    .delete({ count: "exact" })
    .lt("window_start", ago(48 * HOUR));
  if (purged.error) {
    failures += 1;
    logError("maintenance.rate_limits", purged.error);
  }

  return {
    result: {
      stale_jobs_failed,
      videos_deleted,
      uploads_abandoned,
      rate_limits_purged: purged.count ?? 0,
      deleted_accounts_cleared,
    },
    failures,
  };
}
