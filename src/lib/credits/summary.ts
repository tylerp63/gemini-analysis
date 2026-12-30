import type { CreditGrantRow, GrantKind } from "@/lib/contracts";

/** Safe in the browser. Server reads and writes are in `./index`. */
export interface CreditBalance {
  /** Everything that can be spent right now. */
  total: number;
  /** Credits from the current billing period. */
  monthly: number;
  purchased: number;
  /** Replacements for monthly credits that were returned after their period ended. */
  adjustments: number;
  /** When the next unspent credits expire, and how many. Null when nothing expires. */
  nextExpiry: { at: string; credits: number } | null;
  trialAvailable: boolean;
}

export type GrantSummaryRow = Pick<CreditGrantRow, "kind" | "remaining" | "expires_at" | "revoked_at">;

export function summarizeGrants(
  grants: readonly GrantSummaryRow[],
  trialAvailable: boolean,
  now: Date = new Date(),
): CreditBalance {
  const totals: Record<GrantKind, number> = { monthly: 0, purchase: 0, adjustment: 0 };
  let nextExpiry: CreditBalance["nextExpiry"] = null;

  for (const grant of grants) {
    const expires = grant.expires_at ? Date.parse(grant.expires_at) : Infinity;
    if (grant.revoked_at || grant.remaining <= 0 || expires <= now.getTime()) continue;
    totals[grant.kind] += grant.remaining;
    if (!grant.expires_at) continue;
    const current = nextExpiry ? Date.parse(nextExpiry.at) : Infinity;
    if (expires < current) nextExpiry = { at: grant.expires_at, credits: grant.remaining };
    else if (nextExpiry && expires === current) nextExpiry.credits += grant.remaining;
  }

  return {
    total: totals.monthly + totals.purchase + totals.adjustment,
    monthly: totals.monthly,
    purchased: totals.purchase,
    adjustments: totals.adjustment,
    nextExpiry,
    trialAvailable,
  };
}
