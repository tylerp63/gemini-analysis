import "server-only";

import { randomBytes } from "node:crypto";
import type { CreateShareResponse, MatchRow } from "@/lib/contracts";
import { appUrl } from "@/lib/env.public";
import { ApiError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashShareToken } from "./queries";

export async function createShareLink(
  match: MatchRow,
  includeVideo: boolean,
): Promise<CreateShareResponse> {
  if (match.status !== "ready") {
    throw new ApiError("INVALID_STATE", "You can share this match once the analysis is ready.");
  }
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await createAdminClient()
    .from("share_links")
    .insert({
      match_id: match.id,
      user_id: match.user_id,
      token_hash: hashShareToken(token),
      include_video: includeVideo && match.source_type === "upload",
    })
    .select("id,include_video")
    .single();
  if (error) throw error;
  return { id: data.id, url: `${appUrl()}/s/${token}`, include_video: data.include_video };
}

/** Turns a link off. Doing it twice is fine. */
export async function revokeShareLink(userId: string, linkId: string): Promise<void> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("share_links")
    .select("id,revoked_at")
    .eq("id", linkId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError("NOT_FOUND");
  if (data.revoked_at) return;
  const update = await db
    .from("share_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", linkId)
    .eq("user_id", userId);
  if (update.error) throw update.error;
}
