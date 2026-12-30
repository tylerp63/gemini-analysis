import "server-only";

import type Stripe from "stripe";
import { extraMatch, limits } from "@/config/plans";
import { grantCredits, revokeGrant } from "@/lib/credits";
import { stripeEnv } from "@/lib/env";
import { logError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { userForCustomer } from "./customers";
import { creditsForInvoice, hasPlanLine } from "./invoices";
import { getStripe, idOf } from "./stripe";
import { syncSubscription } from "./subscriptions";

const DAY_MS = 86_400_000;

/**
 * Handles one verified event. Events are used only for their type and ids; the objects are read again from
 * Stripe. That keeps late and repeated events harmless, and the endpoint's API version irrelevant.
 *
 * Every handler can run twice, so two deliveries at the same moment are also safe.
 */
export async function processStripeEvent(event: Stripe.Event): Promise<"processed" | "duplicate"> {
  const events = () => createAdminClient().from("stripe_events");

  const inserted = await events().upsert(
    { id: event.id, type: event.type },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (inserted.error) throw inserted.error;
  const stored = await events().select("processed_at").eq("id", event.id).maybeSingle();
  if (stored.error) throw stored.error;
  if (stored.data?.processed_at) return "duplicate";

  try {
    await handleEvent(event);
  } catch (error) {
    const failed = await events().update({ error: describe(error) }).eq("id", event.id);
    if (failed.error) logError("stripe.webhook.record", failed.error, { event: event.id });
    throw error;
  }

  const done = await events()
    .update({ processed_at: new Date().toISOString(), error: null })
    .eq("id", event.id);
  if (done.error) throw done.error;
  return "processed";
}

/** Name and code only. Stripe's messages can contain customer details. */
function describe(error: unknown): string {
  const info = error as { name?: unknown; type?: unknown; code?: unknown } | null;
  return [info?.type ?? info?.name, info?.code]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(":")
    .slice(0, 200) || "Error";
}

async function handleEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckout(event.data.object.id);
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed": {
      const customer = idOf(event.data.object.customer);
      if (customer) await syncSubscription(customer);
      return;
    }
    case "invoice.payment_failed": {
      const customer = idOf(event.data.object.customer);
      if (customer) await syncSubscription(customer);
      return;
    }
    case "invoice.paid":
      return event.data.object.id ? handleInvoicePaid(event.data.object.id) : undefined;
    case "charge.refunded":
      return handleRefund(event.data.object.id);
    case "charge.dispute.created":
    case "charge.dispute.funds_withdrawn":
      return handleDispute(event.data.object.id);
    default:
      // Not one of ours. Answer 200 so Stripe does not retry it.
      return;
  }
}

async function handleCheckout(sessionId: string): Promise<void> {
  const session = await getStripe().checkout.sessions.retrieve(sessionId, {
    expand: ["line_items", "payment_intent.latest_charge"],
  });
  const customer = idOf(session.customer);
  if (!customer) return;
  if (session.mode === "subscription") await syncSubscription(customer);
  if (session.mode !== "payment" || session.payment_status !== "paid") return;

  const bought = session.line_items?.data.some((line) => line.price?.id === stripeEnv().prices.extra);
  if (!bought) return;
  const userId = await userForCustomer(customer);
  if (!userId) return unknownCustomer("checkout", session.id);

  // The refund may have been handled before this event arrived.
  const intent = session.payment_intent;
  if (intent && typeof intent !== "string" && isTakenBack(intent.latest_charge)) return;

  await grantCredits({
    userId,
    kind: "purchase",
    amount: extraMatch.credits,
    expiresAt: null,
    sourceRef: session.id,
  });
}

async function handleInvoicePaid(invoiceId: string): Promise<void> {
  const stripe = getStripe();
  const invoice = await stripe.invoices.retrieve(invoiceId);
  const customer = idOf(invoice.customer);
  if (!customer || invoice.status !== "paid") return;
  const lines = await stripe.invoices
    .listLineItems(invoiceId, { limit: 100 })
    .autoPagingToArray({ limit: 1000 });

  if (!hasPlanLine(lines)) return;
  const userId = await userForCustomer(customer);
  if (!userId) return unknownCustomer("invoice", invoiceId);

  const credits = creditsForInvoice(lines, await syncSubscription(customer));
  if (!credits) return;
  if (await isInvoiceTakenBack(invoiceId)) return;

  const periodEnd = new Date(credits.periodEnd * 1000);
  let amount = credits.amount;
  if (credits.periodCap !== null) {
    // Going up, down and up again inside one period must not add credits every time.
    const granted = await upgradeCreditsGranted(userId, periodEnd, invoiceId);
    amount = Math.min(amount, credits.periodCap - granted);
  }
  if (amount <= 0) return;
  // An overdue invoice can be paid after its period has ended. Those credits still need time to be used.
  const expiresAt =
    periodEnd.getTime() > Date.now() ? periodEnd : new Date(Date.now() + limits.expiredRefundDays * DAY_MS);
  await grantCredits({ userId, kind: "monthly", amount, expiresAt, sourceRef: invoiceId });
}

/** Monthly credits already given for the period that ends at `periodEnd`, by other invoices. */
async function upgradeCreditsGranted(userId: string, periodEnd: Date, invoiceId: string) {
  const { data, error } = await createAdminClient()
    .from("credit_grants")
    .select("amount")
    .eq("user_id", userId)
    .eq("kind", "monthly")
    .eq("expires_at", periodEnd.toISOString())
    .neq("source_ref", invoiceId);
  if (error) throw error;
  return data.reduce((sum, grant) => sum + grant.amount, 0);
}

async function handleRefund(chargeId: string): Promise<void> {
  const charge = await getStripe().charges.retrieve(chargeId);
  // `refunded` is true only for a full refund. A partial one leaves the credits alone.
  if (charge.refunded) await revokeForPayment(idOf(charge.payment_intent));
}

async function handleDispute(disputeId: string): Promise<void> {
  const stripe = getStripe();
  const dispute = await stripe.disputes.retrieve(disputeId);
  // An inquiry moves no money. If it becomes a real dispute, `funds_withdrawn` follows. A won one is over.
  if (dispute.status.startsWith("warning_") || dispute.status === "won") return;
  let intent = idOf(dispute.payment_intent);
  const chargeId = idOf(dispute.charge);
  if (!intent && chargeId) intent = idOf((await stripe.charges.retrieve(chargeId)).payment_intent);
  await revokeForPayment(intent);
}

/** Removes what is left of the credits a payment bought: an extra match, or a plan's billing period. */
async function revokeForPayment(paymentIntentId: string | null): Promise<void> {
  if (!paymentIntentId) return;
  const stripe = getStripe();
  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 100 });
  const invoices = await stripe.invoicePayments
    .list({ payment: { type: "payment_intent", payment_intent: paymentIntentId }, limit: 100 })
    .autoPagingToArray({ limit: 1000 });
  const refs = new Set([
    ...sessions.data.map((session) => session.id),
    ...invoices.map((payment) => idOf(payment.invoice)).filter((id) => id !== null),
  ]);
  for (const ref of refs) await revokeGrant(ref);
}

function isTakenBack(charge: string | Stripe.Charge | null): boolean {
  return Boolean(charge && typeof charge !== "string" && (charge.refunded || charge.disputed));
}

async function isInvoiceTakenBack(invoiceId: string): Promise<boolean> {
  const payments = await getStripe().invoicePayments.list({
    invoice: invoiceId,
    status: "paid",
    limit: 100,
    expand: ["data.payment.payment_intent.latest_charge"],
  });
  return payments.data.some(({ payment }) => {
    const intent = payment.payment_intent;
    return intent && typeof intent !== "string" ? isTakenBack(intent.latest_charge) : false;
  });
}

/** Money arrived for a customer we do not know, for example an account deleted during payment. */
function unknownCustomer(kind: string, id: string): void {
  logError("stripe.webhook.unknown_customer", new Error("Unknown customer"), { [kind]: id });
}
