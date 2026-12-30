import "server-only";

import type Stripe from "stripe";
import { logError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe } from "./stripe";

export async function getCustomerId(userId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data?.stripe_customer_id ?? null;
}

/** The account behind a Stripe customer. Null when it is not ours or the account was deleted. */
export async function userForCustomer(customerId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/** One Stripe customer per user. The id is stored before any payment starts, so webhooks can find the user. */
export async function getOrCreateCustomer(user: { id: string; email: string | null }): Promise<string> {
  const existing = await getCustomerId(user.id);
  if (existing) return existing;

  const stripe = getStripe();
  const customer = await stripe.customers.create({
    ...(user.email && { email: user.email }),
    metadata: { user_id: user.id },
  });
  const { data, error } = await createAdminClient()
    .from("profiles")
    .update({ stripe_customer_id: customer.id })
    .eq("id", user.id)
    .is("stripe_customer_id", null)
    .select("id");
  if (error) throw error;
  if (data.length > 0) return customer.id;

  // Another request stored a customer first. Use that one and drop ours.
  await stripe.customers
    .del(customer.id)
    .catch((cause: unknown) => logError("billing.duplicate_customer", cause));
  const winner = await getCustomerId(user.id);
  if (!winner) throw new Error("The profile is missing.");
  return winner;
}

/** Unpaid Checkout pages that can still be paid. */
export function listOpenSessions(customerId: string): Promise<Stripe.Checkout.Session[]> {
  return getStripe()
    .checkout.sessions.list({ customer: customerId, status: "open", limit: 100 })
    .autoPagingToArray({ limit: 500 });
}

/** Closes unpaid Checkout pages, so an old tab cannot start a second purchase. */
export async function expireSessions(sessions: readonly Stripe.Checkout.Session[]): Promise<void> {
  const stripe = getStripe();
  await Promise.all(
    sessions.map(async (session) => {
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (error) {
        // It may have been paid or expired since the list was read.
        const current = await stripe.checkout.sessions.retrieve(session.id);
        if (current.status === "open") throw error;
      }
    }),
  );
}
