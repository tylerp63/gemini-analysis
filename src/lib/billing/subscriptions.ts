import "server-only";

import type Stripe from "stripe";
import type { PaidPlanId } from "@/config/plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { isLiveStatus } from "./constants";
import { userForCustomer } from "./customers";
import { getStripe, planForPrice } from "./stripe";

export interface PlanSubscription {
  subscription: Stripe.Subscription;
  item: Stripe.SubscriptionItem;
  plan: PaidPlanId;
}

/**
 * The customer's current subscription to one of our plans, read from Stripe: the live one if there is one,
 * otherwise the most recent. Subscriptions to other prices are ignored.
 */
export async function findPlanSubscription(customerId: string): Promise<PlanSubscription | null> {
  const subscriptions = await getStripe()
    .subscriptions.list({ customer: customerId, status: "all", limit: 100 })
    .autoPagingToArray({ limit: 1000 });

  const candidates = subscriptions.flatMap((subscription): PlanSubscription[] => {
    for (const item of subscription.items.data) {
      const plan = planForPrice(item.price.id);
      if (plan) return [{ subscription, item, plan }];
    }
    return [];
  });
  candidates.sort(
    (a, b) =>
      Number(isLiveStatus(b.subscription.status)) - Number(isLiveStatus(a.subscription.status)) ||
      b.subscription.created - a.subscription.created,
  );
  return candidates[0] ?? null;
}

const iso = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString();

/** The Customer Portal schedules a cancellation with `cancel_at` on flexible billing, the current default. */
function endsWithPeriod({ subscription, item }: PlanSubscription): boolean {
  return (
    subscription.cancel_at_period_end ||
    (subscription.cancel_at !== null && subscription.cancel_at <= item.current_period_end)
  );
}

/**
 * Copies the customer's current subscription into our table. It reads Stripe rather than the event, so the
 * order in which events arrive does not matter.
 */
export async function syncSubscription(customerId: string): Promise<void> {
  const userId = await userForCustomer(customerId);
  if (!userId) return;

  // `last_event_at` holds when Stripe was read. A slower sync that read earlier cannot overwrite a newer one.
  const readAt = new Date().toISOString();
  const current = await findPlanSubscription(customerId);
  if (!current) return;

  const row = {
    stripe_subscription_id: current.subscription.id,
    plan: current.plan,
    status: current.subscription.status,
    current_period_start: iso(current.item.current_period_start),
    current_period_end: iso(current.item.current_period_end),
    cancel_at_period_end: endsWithPeriod(current),
    last_event_at: readAt,
  };
  const table = () => createAdminClient().from("subscriptions");
  const updated = await table()
    .update(row)
    .eq("user_id", userId)
    .lte("last_event_at", readAt)
    .select("user_id");
  if (updated.error) throw updated.error;
  if (updated.data.length > 0) return;

  // No row yet, or a newer sync won. Inserting does nothing in the second case.
  const inserted = await table().upsert(
    { user_id: userId, ...row },
    { onConflict: "user_id", ignoreDuplicates: true },
  );
  if (inserted.error) throw inserted.error;
}
