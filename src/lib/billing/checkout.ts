import "server-only";

import Stripe from "stripe";
import type { CheckoutItem, PaidPlanId } from "@/config/plans";
import { appUrl } from "@/lib/env.public";
import { stripeEnv } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { INTEGRATION_IDENTIFIER, isLiveStatus, PORTAL_APP_TAG } from "./constants";
import { expireSessions, getCustomerId, getOrCreateCustomer, listOpenSessions } from "./customers";
import { getStripe } from "./stripe";
import { findPlanSubscription, type PlanSubscription } from "./subscriptions";

const RETURN_URL = () => `${appUrl()}/settings?billing=portal#billing`;

/**
 * Where to send someone who wants to buy `item`. Someone who already has a plan goes to the Customer Portal
 * to change it, so nobody ends up with two subscriptions.
 */
export async function startCheckout(
  user: { id: string; email: string | null },
  item: CheckoutItem,
): Promise<string> {
  const stripe = getStripe();
  const customer = await getOrCreateCustomer(user);

  if (item !== "extra") {
    const current = await findPlanSubscription(customer);
    if (current && isLiveStatus(current.subscription.status)) {
      return planChangeUrl(customer, current, item);
    }
    await expireSessions(await openPlanSessions(customer));
  }

  const session = await stripe.checkout.sessions.create({
    mode: item === "extra" ? "payment" : "subscription",
    customer,
    client_reference_id: user.id,
    line_items: [{ price: stripeEnv().prices[item], quantity: 1 }],
    success_url: `${appUrl()}/settings?checkout=${item}&session_id={CHECKOUT_SESSION_ID}#billing`,
    cancel_url: `${appUrl()}/settings?checkout=canceled#billing`,
    integration_identifier: INTEGRATION_IDENTIFIER,
  });
  const { url } = item === "extra" ? session : await keepNewestPlanSession(customer, session);
  if (!url) throw new Error("Stripe returned no Checkout address.");
  return url;
}

async function openPlanSessions(customer: string): Promise<Stripe.Checkout.Session[]> {
  return (await listOpenSessions(customer)).filter((session) => session.mode === "subscription");
}

/**
 * Two requests at the same moment can both find nothing open and both create a page. Each looks again
 * afterwards and closes all but the newest, so they agree on one page and only that one can be paid.
 */
async function keepNewestPlanSession(
  customer: string,
  created: Stripe.Checkout.Session,
): Promise<Stripe.Checkout.Session> {
  const [newest = created, ...older] = (await openPlanSessions(customer)).sort(
    (a, b) => b.created - a.created || (a.id < b.id ? 1 : -1),
  );
  await expireSessions(older);
  return newest;
}

/** The Customer Portal, for payment methods, invoices, plan changes and cancellation. */
export async function startPortal(userId: string): Promise<string> {
  const customer = await getCustomerId(userId);
  if (!customer) {
    throw new ApiError("INVALID_STATE", "You have not bought anything yet, so there is nothing to manage.");
  }
  return portalUrl(customer);
}

async function portalUrl(
  customer: string,
  flow?: Stripe.BillingPortal.SessionCreateParams.FlowData,
): Promise<string> {
  const session = await getStripe().billingPortal.sessions.create({
    customer,
    configuration: await portalConfigurationId(),
    return_url: RETURN_URL(),
    ...(flow && { flow_data: flow }),
  });
  return session.url;
}

/** Opens the portal on the confirmation page for the new plan when Stripe allows it. */
async function planChangeUrl(
  customer: string,
  current: PlanSubscription,
  plan: PaidPlanId,
): Promise<string> {
  const { subscription, item } = current;
  if (plan === current.plan || subscription.status !== "active") return portalUrl(customer);
  try {
    return await portalUrl(customer, {
      type: "subscription_update_confirm",
      subscription_update_confirm: {
        subscription: subscription.id,
        items: [{ id: item.id, price: stripeEnv().prices[plan], quantity: 1 }],
      },
      after_completion: { type: "redirect", redirect: { return_url: RETURN_URL() } },
    });
  } catch (error) {
    // For example, a downgrade is already scheduled. The portal's home page shows that and lets them undo it.
    if (error instanceof Stripe.errors.StripeInvalidRequestError) return portalUrl(customer);
    throw error;
  }
}

let configurationId: string | undefined;

/**
 * The configuration made by scripts/stripe-setup.ts. The account's default one is not used, because it may
 * apply downgrades at once instead of at the end of the period.
 */
async function portalConfigurationId(): Promise<string> {
  if (configurationId) return configurationId;
  const configurations = await getStripe()
    .billingPortal.configurations.list({ active: true, limit: 100 })
    .autoPagingToArray({ limit: 1000 });
  const found = configurations.find((entry) => entry.metadata?.app === PORTAL_APP_TAG);
  if (!found) throw new Error("The billing portal is not set up. Run scripts/stripe-setup.ts.");
  configurationId = found.id;
  return found.id;
}
