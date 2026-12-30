import Stripe from "stripe";
import { type CheckoutItem, extraMatch, plans } from "../../config/plans";
import { site } from "../../config/site";
import { PORTAL_APP_TAG } from "./constants";

/**
 * Creates the Stripe catalog and portal settings. Used by scripts/stripe-setup.ts, outside Next.js, so it
 * takes its client as an argument and reads no environment. Safe to run again: it finds what exists by fixed
 * product ids, price lookup keys and a metadata tag, and changes only what differs.
 */
export interface SetupResult {
  prices: Record<CheckoutItem, string>;
  portalConfiguration: string;
  /** What was created or changed, for the console. */
  changes: string[];
}

/** Only test keys pass, whatever ALLOW_LIVE_STRIPE says. */
export function assertTestKey(key: string | undefined): asserts key is string {
  if (!key) throw new Error("Set STRIPE_SECRET_KEY to a test key.");
  if (!/^(sk|rk)_test_/.test(key)) {
    throw new Error("This script only accepts test keys (sk_test_ or rk_test_). Nothing was changed.");
  }
}

interface CatalogEntry {
  item: CheckoutItem;
  productId: string;
  lookupKey: string;
  name: string;
  description: string;
  unitAmount: number;
  recurring: boolean;
}

const cents = (usd: number) => Math.round(usd * 100);

export const CATALOG: readonly CatalogEntry[] = [
  ...([plans.player, plans.plus] as const).map((plan) => ({
    item: plan.id as "player" | "plus",
    productId: `spf_${plan.id}`,
    lookupKey: `spf_${plan.id}_monthly`,
    name: `${site.name} ${plan.name}`,
    description: `${plan.creditsPerPeriod} full matches per month`,
    unitAmount: cents(plan.priceUsd),
    recurring: true,
  })),
  {
    item: extraMatch.id,
    productId: "spf_extra",
    lookupKey: "spf_extra_once",
    name: `${site.name} ${extraMatch.name}`,
    description: "One full match. Does not expire.",
    unitAmount: cents(extraMatch.priceUsd),
    recurring: false,
  },
];

export async function setUpStripe(stripe: Stripe, appUrl: string): Promise<SetupResult> {
  const changes: string[] = [];
  const prices = {} as Record<CheckoutItem, string>;
  for (const entry of CATALOG) {
    await ensureProduct(stripe, entry, changes);
    prices[entry.item] = await ensurePrice(stripe, entry, changes);
  }
  const portalConfiguration = await ensurePortal(stripe, prices, appUrl, changes);
  return { prices, portalConfiguration, changes };
}

async function ensureProduct(stripe: Stripe, entry: CatalogEntry, changes: string[]): Promise<void> {
  const { productId, name, description } = entry;
  let product: Stripe.Product;
  try {
    product = await stripe.products.retrieve(productId);
  } catch (error) {
    const missing =
      error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing";
    if (!missing) throw error;
    await stripe.products.create({ id: productId, name, description });
    changes.push(`Created product ${productId}`);
    return;
  }
  if (product.name !== name || product.description !== description || !product.active) {
    await stripe.products.update(productId, { name, description, active: true });
    changes.push(`Updated product ${productId}`);
  }
}

async function ensurePrice(stripe: Stripe, entry: CatalogEntry, changes: string[]): Promise<string> {
  const { data } = await stripe.prices.list({ lookup_keys: [entry.lookupKey], limit: 1 });
  const existing = data[0];
  if (existing && matches(existing, entry)) {
    if (!existing.active) {
      await stripe.prices.update(existing.id, { active: true });
      changes.push(`Reactivated price ${entry.lookupKey}`);
    }
    return existing.id;
  }

  // Amounts on a Stripe price cannot change, so a new price takes over the lookup key.
  const created = await stripe.prices.create({
    product: entry.productId,
    currency: "usd",
    unit_amount: entry.unitAmount,
    lookup_key: entry.lookupKey,
    transfer_lookup_key: true,
    ...(entry.recurring && { recurring: { interval: "month" } }),
  });
  if (existing) {
    await stripe.prices.update(existing.id, { active: false });
    changes.push(
      `Replaced price ${entry.lookupKey}. Subscriptions still on ${existing.id} get no credits until they are moved to ${created.id}`,
    );
  } else {
    changes.push(`Created price ${entry.lookupKey}`);
  }
  return created.id;
}

function matches(price: Stripe.Price, entry: CatalogEntry): boolean {
  const product = typeof price.product === "string" ? price.product : price.product.id;
  const intervalMatches = entry.recurring
    ? price.recurring?.interval === "month" && price.recurring.interval_count === 1
    : price.recurring === null;
  return (
    product === entry.productId &&
    price.currency === "usd" &&
    price.unit_amount === entry.unitAmount &&
    intervalMatches
  );
}

async function ensurePortal(
  stripe: Stripe,
  prices: Record<CheckoutItem, string>,
  appUrl: string,
  changes: string[],
): Promise<string> {
  const settings = {
    name: site.name,
    default_return_url: `${appUrl}/settings`,
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "address", "name"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        // Upgrades are charged now, so the webhook can grant the difference in credits once they are paid.
        proration_behavior: "always_invoice",
        billing_cycle_anchor: "unchanged",
        // Downgrades wait for the next period.
        schedule_at_period_end: { conditions: [{ type: "decreasing_item_amount" }] },
        products: [
          { product: "spf_player", prices: [prices.player] },
          { product: "spf_plus", prices: [prices.plus] },
        ],
      },
    },
    metadata: { app: PORTAL_APP_TAG },
  } satisfies Stripe.BillingPortal.ConfigurationCreateParams;

  const configurations = await stripe.billingPortal.configurations
    .list({ limit: 100 })
    .autoPagingToArray({ limit: 1000 });
  const existing = configurations.find((entry) => entry.metadata?.app === PORTAL_APP_TAG);
  if (existing) {
    await stripe.billingPortal.configurations.update(existing.id, { ...settings, active: true });
    changes.push("Refreshed the portal configuration");
    return existing.id;
  }
  const created = await stripe.billingPortal.configurations.create(settings);
  changes.push("Created the portal configuration");
  return created.id;
}
