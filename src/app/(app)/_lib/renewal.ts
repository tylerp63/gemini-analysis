import type { SupabaseClient } from "@supabase/supabase-js";
import type { SubscriptionRow } from "@/lib/contracts";
import type { Database } from "@/lib/supabase/database";

export const RENEWING_TEXT = "Your plan is renewing. New credits usually arrive within about an hour.";

/** Stripe waits about an hour before it charges a renewal. Longer than this, something else is wrong. */
const RENEWAL_MS = 6 * 3_600_000;

type Period = Pick<
  SubscriptionRow,
  "status" | "current_period_start" | "current_period_end" | "cancel_at_period_end"
>;

/** True just after a period of an active plan began, or ended with another one to follow. */
export function periodJustChanged(subscription: Period | null, now = Date.now()): boolean {
  if (subscription?.status !== "active") return false;
  const isRecent = (time: string | null) => {
    const age = time ? now - Date.parse(time) : -1;
    return age >= 0 && age < RENEWAL_MS;
  };
  return (
    isRecent(subscription.current_period_start) ||
    (!subscription.cancel_at_period_end && isRecent(subscription.current_period_end))
  );
}

/** Whether an empty balance is only the wait between a new period and its credits, which come with payment. */
export async function isPlanRenewing(client: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const [subscription, grants] = await Promise.all([
    client
      .from("subscriptions")
      .select("status,current_period_start,current_period_end,cancel_at_period_end")
      .eq("user_id", userId)
      .maybeSingle(),
    // Spent credits count too: they mean that this period has been paid.
    client
      .from("credit_grants")
      .select("id")
      .eq("user_id", userId)
      .eq("kind", "monthly")
      .gt("expires_at", new Date().toISOString())
      .limit(1),
  ]);
  if (subscription.error) throw subscription.error;
  if (grants.error) throw grants.error;
  return grants.data.length === 0 && periodJustChanged(subscription.data);
}
