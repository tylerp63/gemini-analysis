/** Values shared by the app and scripts/stripe-setup.ts. No secrets. */
import { planCredits } from "../../config/plans";

/** Marks the Customer Portal configuration this app owns, under the metadata key `app`. */
export const PORTAL_APP_TAG = "set-point-film";

/** Labels our Checkout Sessions in the Stripe Dashboard. */
export const INTEGRATION_IDENTIFIER = "set_point_film_qhzkwmtb";

/** Everything the webhook acts on. Subscribe the Stripe endpoint to exactly these. */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.funds_withdrawn",
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

const LIVE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);

/** True while Stripe still holds an open subscription, even one with a failed payment. */
export function isLiveStatus(status: string): boolean {
  return LIVE_STATUSES.has(status);
}

/** The extra matches an upgrade gives at this moment: the difference for the part of the period that is left. */
export function upgradeCredits(periodStart: string, periodEnd: string, now: number): number {
  const start = Date.parse(periodStart);
  const end = Date.parse(periodEnd);
  const left = Math.min(1, Math.max(0, (end - now) / (end - start)));
  return Math.round((planCredits("plus") - planCredits("player")) * left);
}
