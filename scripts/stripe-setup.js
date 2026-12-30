"use strict";

// Creates the plans in src/plans.js, the customer portal and (with a URL) the webhook,
// in whichever Stripe account STRIPE_SECRET_KEY belongs to. Safe to run again.
//   npm run stripe:setup -- [--live] [https://your-site.example]

const Stripe = require("stripe");
const { PAID } = require("../src/plans");
const { APP_TAG, HANDLED_EVENTS } = require("../src/billing");

const args = process.argv.slice(2);
const site = args.find((a) => a.startsWith("https://"))?.replace(/\/+$/, "");
const key = (process.env.STRIPE_SECRET_KEY || "").trim();

async function main() {
  if (!key) throw new Error("Set STRIPE_SECRET_KEY first.");
  if (/_live_/.test(key) && !args.includes("--live")) {
    throw new Error("That is a live key, so real customers could be charged. Add --live if you mean it.");
  }
  const stripe = new Stripe(key);

  const products = [];
  for (const plan of PAID) {
    const amount = plan.price * 100;
    const current = (await stripe.prices.list({ lookup_keys: [plan.lookupKey], active: true, expand: ["data.product"] })).data[0];
    let price = current;
    if (!current || current.unit_amount !== amount || current.currency !== "usd") {
      const product =
        current?.product.id ||
        (
          await stripe.products.create({
            name: `Setpoint Film ${plan.name}`,
            description: `${plan.matches} match analyses a month`,
            metadata: { app: APP_TAG, plan: plan.id },
          })
        ).id;
      price = await stripe.prices.create({
        product,
        currency: "usd",
        unit_amount: amount,
        recurring: { interval: "month" },
        lookup_key: plan.lookupKey,
        transfer_lookup_key: true,
      });
    }
    const product = typeof price.product === "string" ? price.product : price.product.id;
    products.push({ product, prices: [price.id] });
    console.log(`${plan.name}: $${plan.price} a month, ${price.id}${price === current ? " (already there)" : ""}`);
  }

  const portal = {
    business_profile: { headline: "Setpoint Film" },
    metadata: { app: APP_TAG },
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        // Charge the difference now, because the extra matches are available now.
        proration_behavior: "always_invoice",
        products,
        // A cheaper plan starts at the next renewal. Otherwise a coach could use every
        // Club match on day one, move to Team, and be credited most of the month.
        schedule_at_period_end: { conditions: [{ type: "decreasing_item_amount" }] },
      },
    },
  };
  const existing = (await stripe.billingPortal.configurations.list({ active: true, limit: 100 })).data.find((c) => c.metadata?.app === APP_TAG);
  const saved = existing
    ? await stripe.billingPortal.configurations.update(existing.id, portal)
    : await stripe.billingPortal.configurations.create(portal);
  console.log(`Customer portal: ${saved.id}`);

  if (!site) {
    console.log("No site address given, so no webhook was made. Run this again with your https:// address.");
    return;
  }
  const url = `${site}/api/billing/webhook`;
  const hook = (await stripe.webhookEndpoints.list({ limit: 100 })).data.find((w) => w.url === url);
  if (hook) {
    await stripe.webhookEndpoints.update(hook.id, { enabled_events: HANDLED_EVENTS });
    console.log(`Webhook: ${url} (already there; its secret is in the Stripe dashboard)`);
  } else {
    const made = await stripe.webhookEndpoints.create({
      url,
      enabled_events: HANDLED_EVENTS,
      api_version: Stripe.API_VERSION,
      description: "Setpoint Film",
    });
    console.log(`Webhook: ${url}\nSet this on your server, it is shown only once:\nSTRIPE_WEBHOOK_SECRET=${made.secret}`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
