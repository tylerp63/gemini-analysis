import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { GrantKind } from "@/lib/contracts";
import { ApiError, fromDatabaseError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database";
import { type CreditBalance, summarizeGrants } from "./summary";

export { type CreditBalance, summarizeGrants } from "./summary";

/**
 * The user's spendable credits. Pass the user's own client in pages, so row level security applies. Without
 * one it uses the admin client, so `userId` must come from a verified session.
 */
export async function getCreditBalance(
  userId: string,
  client: SupabaseClient<Database> = createAdminClient(),
): Promise<CreditBalance> {
  const [grants, profile] = await Promise.all([
    client
      .from("credit_grants")
      .select("kind,remaining,expires_at,revoked_at")
      .eq("user_id", userId)
      .gt("remaining", 0),
    client.from("profiles").select("free_trial_used_at").eq("id", userId).maybeSingle(),
  ]);
  if (grants.error) throw grants.error;
  if (profile.error) throw profile.error;
  return summarizeGrants(
    grants.data,
    profile.data !== null && profile.data.free_trial_used_at === null,
  );
}

export interface GrantInput {
  userId: string;
  kind: GrantKind;
  amount: number;
  /** Null never expires. Monthly grants must expire. */
  expiresAt: Date | null;
  /** Stripe invoice or checkout session id. One grant per reference, however often this runs. */
  sourceRef: string;
}

/** Adds credits once per `sourceRef`. Returns false when they were already granted. */
export async function grantCredits(input: GrantInput): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("grant_credits", {
    p_user: input.userId,
    p_kind: input.kind,
    p_amount: input.amount,
    p_expires: input.expiresAt?.toISOString() ?? null,
    p_source_ref: input.sourceRef,
  });
  if (error) throw error;
  return data;
}

/** Removes the unspent credits of one grant for good. Returns how many were removed. */
export async function revokeGrant(sourceRef: string): Promise<number> {
  const { data, error } = await createAdminClient().rpc("revoke_grant", { p_source_ref: sourceRef });
  if (error) throw error;
  return data;
}

/**
 * Spends the free trial or one credit on a match and creates its queued job, atomically. Returns the job id.
 * Throws ApiError with NO_CREDITS, TRIAL_USED, ALREADY_ACTIVE or NOT_FOUND. Failed jobs give the credit back
 * through the database function `fail_job`.
 */
export async function reserveMatch(userId: string, matchId: string): Promise<string> {
  const { data, error } = await createAdminClient().rpc("reserve_match", {
    p_user: userId,
    p_match: matchId,
  });
  if (error) throw fromDatabaseError(error) ?? error;
  if (!data) throw new ApiError("INTERNAL");
  return data;
}
