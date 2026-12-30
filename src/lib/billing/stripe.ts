import "server-only";

import Stripe from "stripe";
import type { PaidPlanId } from "@/config/plans";
import { stripeEnv } from "@/lib/env";

let client: Stripe | undefined;

/** One Stripe client per server. The SDK pins the API version it was generated from. */
export function getStripe(): Stripe {
  client ??= new Stripe(stripeEnv().secretKey, { maxNetworkRetries: 2, timeout: 20_000 });
  return client;
}

/** The plan a price belongs to, or null for a price that is not one of our plans. */
export function planForPrice(priceId: string | null | undefined): PaidPlanId | null {
  const { prices } = stripeEnv();
  if (priceId === prices.player) return "player";
  if (priceId === prices.plus) return "plus";
  return null;
}

/** The id of a Stripe field that may be an id, an expanded object or empty. */
export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}
