import "server-only";

import type { z } from "zod";
import { limits } from "@/config/plans";
import type {
  completeUploadBody,
  CompleteUploadResponse,
  MatchRow,
  MatchStatus,
  startUploadBody,
  StartUploadResponse,
  UploadPartsResponse,
} from "@/lib/contracts";
import { ApiError } from "@/lib/http";
import {
  abortMultipartUpload,
  completeMultipartUpload,
  createMultipartUpload,
  deleteMatchObjects,
  deleteObject,
  headObject,
  PART_SIZE,
  partCount,
  playbackKey,
  presignParts,
  sourceKey,
} from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertTrialUnused } from "./manage";

/**
 * Upload states. `upload_id` is set only while an upload is open.
 *
 *   no file:   status draft,     source_key null
 *   uploading: status uploading, source_key set, upload_id set, source_bytes = the declared size
 *   stored:    status draft,     source_key set, upload_id null, source_bytes = the checked size
 *
 * A failed match may start again from any of these.
 */
const NOT_ANALYZED: MatchStatus[] = ["draft", "uploading", "failed"];

/** Files a user may have waiting for an analysis. Stops storage from being filled without spending credits. */
export const MAX_WAITING_UPLOADS = 5;

export function hasStoredSource(match: MatchRow): boolean {
  return Boolean(match.source_key && match.source_bytes && !match.upload_id);
}

function assertUploadable(match: MatchRow): void {
  if (match.source_type !== "upload") {
    throw new ApiError("INVALID_STATE", "This match uses a YouTube link.");
  }
  if (!NOT_ANALYZED.includes(match.status)) throw new ApiError("INVALID_STATE");
}

/** Updates the match only if its upload state is still what we read. Null means it changed. */
async function transition(match: MatchRow, patch: Partial<MatchRow>): Promise<MatchRow | null> {
  const query = createAdminClient()
    .from("matches")
    .update(patch)
    .eq("id", match.id)
    .eq("status", match.status);
  const { data, error } = await (
    match.upload_id === null ? query.is("upload_id", null) : query.eq("upload_id", match.upload_id)
  )
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Refuses before the upload, not after someone has sent several gigabytes. */
async function assertCanUpload(match: MatchRow): Promise<void> {
  const db = createAdminClient();
  if (match.is_trial) {
    await assertTrialUnused(match.user_id);
  } else {
    const { data, error } = await db
      .from("credit_grants")
      .select("id")
      .eq("user_id", match.user_id)
      .gt("remaining", 0)
      .is("revoked_at", null)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .limit(1);
    if (error) throw error;
    if (data.length === 0) throw new ApiError("NO_CREDITS");
  }
  const { count, error } = await db
    .from("matches")
    .select("id", { count: "exact", head: true })
    .eq("user_id", match.user_id)
    .neq("id", match.id)
    .not("source_key", "is", null)
    .in("status", NOT_ANALYZED);
  if (error) throw error;
  if ((count ?? 0) >= MAX_WAITING_UPLOADS) {
    throw new ApiError(
      "INVALID_STATE",
      "You have several uploads waiting. Analyze or delete one before adding another.",
    );
  }
}

export async function startUpload(
  match: MatchRow,
  body: z.output<typeof startUploadBody>,
): Promise<StartUploadResponse> {
  assertUploadable(match);
  await assertCanUpload(match);
  const key = sourceKey(match.user_id, match.id);
  if (match.upload_id) await abortMultipartUpload(key, match.upload_id);

  const uploadId = await createMultipartUpload(key, body.content_type);
  let moved: MatchRow | null = null;
  try {
    moved = await transition(match, {
      status: "uploading",
      source_key: key,
      source_bytes: body.size,
      upload_id: uploadId,
    });
  } finally {
    if (!moved) await abortMultipartUpload(key, uploadId);
  }
  if (!moved) throw new ApiError("CONFLICT");
  // Keys stay the same for a match. An old file could pass for the new upload when that is checked, and the
  // worker reuses a trimmed copy left by a failed attempt.
  if (match.source_key) await deleteObject(key);
  await deleteObject(playbackKey(match.user_id, match.id));
  return { upload_id: uploadId, part_size: PART_SIZE };
}

export async function signParts(match: MatchRow, partNumbers: number[]): Promise<UploadPartsResponse> {
  assertUploadable(match);
  if (match.status !== "uploading" || !match.upload_id || !match.source_bytes) {
    throw new ApiError("INVALID_STATE", "Start the upload first.");
  }
  if (Math.max(...partNumbers) > partCount(match.source_bytes)) {
    throw new ApiError("VALIDATION_FAILED", undefined, {
      part_numbers: "That part is past the end of the file.",
    });
  }
  return {
    parts: await presignParts({
      key: sourceKey(match.user_id, match.id),
      uploadId: match.upload_id,
      size: match.source_bytes,
      partNumbers,
    }),
    expires_in: limits.upload.partUrlTtlSeconds,
  };
}

const NO_FILE = {
  status: "draft",
  source_key: null,
  source_bytes: null,
  upload_id: null,
} as const satisfies Partial<MatchRow>;

export async function finishUpload(
  match: MatchRow,
  parts: z.output<typeof completeUploadBody>["parts"],
): Promise<CompleteUploadResponse> {
  assertUploadable(match);
  // The answer to an earlier call may have been lost.
  if (hasStoredSource(match)) return { status: match.status, size: match.source_bytes! };
  if (!match.upload_id || !match.source_bytes) {
    throw new ApiError("INVALID_STATE", "Start the upload first.");
  }
  const expected = partCount(match.source_bytes);
  if (parts.length !== expected || parts.some((part) => part.part_number > expected)) {
    throw new ApiError("UPLOAD_INCOMPLETE");
  }

  const key = sourceKey(match.user_id, match.id);
  const joined = await completeMultipartUpload(key, match.upload_id, parts);
  const stored = await headObject(key);
  if (stored?.size === match.source_bytes) {
    // `joined` can be false here when an earlier call joined the parts but did not save that.
    const moved = await transition(match, { status: "draft", upload_id: null });
    if (!moved) throw new ApiError("CONFLICT");
    return { status: moved.status, size: stored.size };
  }
  if (joined) {
    // The file is not what was declared. Drop it and start over.
    if (await transition(match, NO_FILE)) await deleteObject(key);
  }
  throw new ApiError("UPLOAD_INCOMPLETE");
}

export async function abortUpload(match: MatchRow): Promise<void> {
  assertUploadable(match);
  if (!match.source_key) return;
  const key = sourceKey(match.user_id, match.id);
  if (match.upload_id) await abortMultipartUpload(key, match.upload_id);
  if (!(await transition(match, NO_FILE))) throw new ApiError("CONFLICT");
  await deleteMatchObjects(match.user_id, match.id);
}
