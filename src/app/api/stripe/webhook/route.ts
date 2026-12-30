import type Stripe from "stripe";
import { getStripe } from "@/lib/billing/stripe";
import { processStripeEvent } from "@/lib/billing/webhook";
import { stripeEnv } from "@/lib/env";
import { ApiError, json, logError, readText, route } from "@/lib/http";

export const maxDuration = 60;

const MAX_BYTES = 1024 * 1024;

export const POST = route("stripe.webhook", async (request) => {
  const signature = request.headers.get("stripe-signature");
  if (!signature) throw new ApiError("INVALID_SIGNATURE");
  // The signature covers the exact bytes, so the body is not parsed before the check.
  const body = await readText(request, MAX_BYTES);
  const { webhookSecret } = stripeEnv();

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(body, signature, webhookSecret);
  } catch {
    throw new ApiError("INVALID_SIGNATURE");
  }

  try {
    const outcome = await processStripeEvent(event);
    return json({ received: true, duplicate: outcome === "duplicate" });
  } catch (error) {
    logError("stripe.webhook", error, { event: event.id, type: event.type });
    // A 500 makes Stripe send the event again.
    throw new ApiError("INTERNAL");
  }
});
