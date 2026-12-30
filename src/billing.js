"use strict";

/*
 * Plans, match allowances and Stripe subscriptions.
 *
 * Firestore: accounts/{uid}, written only by this server (firestore.rules deny clients).
 *   stripeCustomerId, livemode, onHold
 *   subscription: { id, itemId, plan, status, periodStart, periodEnd, cancels } | null
 *   freeDone: free matches used, ever
 *   period: { key, done }: matches used in the current paid month
 *   pending: { [jobId]: { at, bucket } }: analyses still running
 */

const { FREE, PAID, paidPlan } = require("./plans");

const APP_TAG = "setpoint-film";
// Longer than any analysis can take, so a crashed server never keeps a coach's match.
const PENDING_MS = 60 * 60 * 1000;
// Stripe retries a failed card for a while. The plan stays, but see allowance().
const PAID_STATUSES = ["active", "trialing", "past_due"];
const CATALOG_MS = 10 * 60 * 1000;

const HANDLED_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.dispute.created",
  "charge.dispute.closed",
];

class BillingError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const idOf = (ref) => (typeof ref === "string" ? ref : ref?.id || null);

function createBilling({ db, stripe = null, livemode = false, webhookSecret = "", now = Date.now }) {
  const accounts = db.collection("accounts");
  let catalog = null;

  /* ---------- Accounts ---------- */

  function normalize(data = {}) {
    const a = {
      stripeCustomerId: null,
      livemode,
      onHold: false,
      subscription: null,
      freeDone: 0,
      period: { key: "", done: 0 },
      ...data,
    };
    // Customers and subscriptions made in test mode mean nothing in live mode.
    if (a.livemode !== livemode) Object.assign(a, { stripeCustomerId: null, livemode, onHold: false, subscription: null });
    a.pending = Object.fromEntries(Object.entries(data.pending || {}).filter(([, p]) => now() - p.at < PENDING_MS));
    return a;
  }

  async function mutate(uid, change) {
    const ref = accounts.doc(uid);
    return db.runTransaction(async (tx) => {
      const account = normalize((await tx.get(ref)).data());
      const result = change(account);
      tx.set(ref, account);
      return result === undefined ? account : result;
    });
  }

  function allowance(a) {
    const sub = a.subscription;
    const plan = sub && !a.onHold && PAID_STATUSES.includes(sub.status) ? paidPlan(sub.plan) : null;
    const bucket = plan ? `${sub.id}:${sub.periodStart}` : "free";
    const done = plan ? (a.period.key === bucket ? a.period.done : 0) : a.freeDone;
    const running = Object.values(a.pending).filter((p) => p.bucket === bucket).length;
    const limit = (plan || FREE).matches;
    const used = done + running;
    // The renewal has not been paid, so this month's matches wait until it is.
    const unpaid = Boolean(plan) && sub.status === "past_due";
    return { plan: plan || FREE, bucket, limit, used, unpaid, left: unpaid ? 0 : Math.max(0, limit - used) };
  }

  function summarize(a) {
    const { plan, limit, used, left } = allowance(a);
    const paid = plan !== FREE;
    return {
      plan: plan.id,
      plan_name: plan.name,
      limit,
      used,
      left,
      renews_at: paid ? a.subscription.periodEnd : null,
      cancels: paid && a.subscription.cancels,
      payment_failed: a.subscription?.status === "past_due",
      on_hold: a.onHold,
      can_manage: Boolean(stripe && a.stripeCustomerId),
    };
  }

  async function load(uid) {
    const a = normalize((await accounts.doc(uid).get()).data());
    // A renewal whose webhook never arrived: ask Stripe rather than guess.
    const stale = a.subscription && PAID_STATUSES.includes(a.subscription.status) && a.subscription.periodEnd * 1000 < now();
    if (!stale || !stripe) return a;
    try {
      return await syncCustomer(uid, a.stripeCustomerId);
    } catch (err) {
      console.error("Could not refresh a subscription from Stripe:", err.message);
      return a;
    }
  }

  const getAccount = async (uid) => summarize(await load(uid));

  function limitError(a) {
    const { plan, limit, unpaid } = allowance(a);
    if (unpaid) return new BillingError(402, "unpaid", "Your last payment did not go through. This month’s matches open as soon as it is paid.");
    if (a.onHold) return new BillingError(402, "on_hold", "This plan is paused because a payment is being disputed with the bank.");
    if (plan === FREE) return new BillingError(402, "limit", "You have used your free match. Choose a plan to analyze more.");
    const next = PAID.find((p) => p.matches > limit);
    return new BillingError(
      402,
      "limit",
      `You have used all ${limit} matches in this month’s ${plan.name} plan.${next ? ` ${next.name} gives you ${next.matches}.` : ""}`
    );
  }

  /** Throws when no match is left. Used before accepting a large upload. */
  async function check(uid) {
    const a = await load(uid);
    if (allowance(a).left < 1) throw limitError(a);
  }

  /** Sets one match aside for a job, or throws when none is left. */
  async function reserve(uid, jobId) {
    await load(uid);
    await mutate(uid, (a) => {
      const { bucket, left } = allowance(a);
      if (left < 1) throw limitError(a);
      a.pending[jobId] = { at: now(), bucket };
    });
  }

  /** Counts the match if it worked; gives it back if it did not. */
  async function settle(uid, jobId, succeeded) {
    await mutate(uid, (a) => {
      const held = a.pending[jobId];
      delete a.pending[jobId];
      if (!held || !succeeded) return;
      if (held.bucket === "free") a.freeDone += 1;
      else a.period = { key: held.bucket, done: a.period.key === held.bucket ? a.period.done + 1 : 1 };
    });
  }

  /* ---------- Stripe ---------- */

  function requireStripe() {
    if (!stripe) throw new BillingError(503, "not_open", "Paid plans are not open yet.");
  }

  // Prices and the portal are found by tag, so no ids need configuring.
  async function getCatalog() {
    if (catalog && now() - catalog.at < CATALOG_MS) return catalog;
    const [prices, portals] = await Promise.all([
      stripe.prices.list({ lookup_keys: PAID.map((p) => p.lookupKey), active: true }),
      stripe.billingPortal.configurations.list({ active: true, limit: 100 }),
    ]);
    const priceOf = {};
    const planOf = {};
    for (const price of prices.data) {
      const plan = PAID.find((p) => p.lookupKey === price.lookup_key);
      if (!plan) continue;
      if (price.unit_amount !== plan.price * 100 || price.currency !== "usd") {
        throw new Error(`The Stripe price for ${plan.name} does not match src/plans.js. Run npm run stripe:setup.`);
      }
      priceOf[plan.id] = price.id;
      planOf[idOf(price.product)] = plan.id;
    }
    const portal = portals.data.find((c) => c.metadata?.app === APP_TAG);
    if (PAID.some((p) => !priceOf[p.id]) || !portal) throw new Error("Stripe is missing the plans. Run npm run stripe:setup.");
    catalog = { at: now(), priceOf, planOf, portal: portal.id };
    return catalog;
  }

  /** Copies the customer's current subscription from Stripe. Safe to run any number of times. */
  async function syncCustomer(uid, customerId) {
    const [{ planOf }, subs] = await Promise.all([
      getCatalog(),
      stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 }),
    ]);
    const mine = subs.data
      .map((s) => ({ s, item: s.items.data[0], plan: paidPlan(planOf[idOf(s.items.data[0]?.price.product)]) }))
      .filter((x) => x.plan)
      .sort(
        (x, y) =>
          PAID_STATUSES.includes(y.s.status) - PAID_STATUSES.includes(x.s.status) ||
          y.plan.matches - x.plan.matches ||
          y.s.created - x.s.created
      )[0];
    return mutate(uid, (a) => {
      a.stripeCustomerId = customerId;
      a.subscription = mine
        ? {
            id: mine.s.id,
            itemId: mine.item.id,
            plan: mine.plan.id,
            status: mine.s.status,
            periodStart: mine.item.current_period_start,
            periodEnd: mine.item.current_period_end,
            cancels: Boolean(mine.s.cancel_at_period_end || mine.s.cancel_at),
          }
        : null;
    });
  }

  async function newCustomer(user, replacing) {
    const customer = await stripe.customers.create(
      { email: user.email || undefined, name: user.name || undefined, metadata: { app: APP_TAG, uid: user.uid } },
      { idempotencyKey: `customer-${user.uid}-${replacing || "first"}` }
    );
    await mutate(user.uid, (a) => {
      a.stripeCustomerId = customer.id;
    });
    return customer.id;
  }

  /** Returns the address of the Stripe page that finishes the change. */
  async function choosePlan(user, planId, origin) {
    requireStripe();
    const plan = paidPlan(planId);
    if (!plan) throw new BillingError(400, "bad_plan", "Choose the Team or Club plan.");
    const { priceOf, portal } = await getCatalog();

    let account = normalize((await accounts.doc(user.uid).get()).data());
    let customer = account.stripeCustomerId;
    if (customer) {
      try {
        account = await syncCustomer(user.uid, customer);
      } catch (err) {
        if (err.code !== "resource_missing") throw err;
        customer = await newCustomer(user, customer);
        account = await syncCustomer(user.uid, customer);
      }
    } else {
      customer = await newCustomer(user, null);
    }

    const sub = account.subscription;
    if (sub && ["active", "trialing", "past_due", "unpaid", "paused"].includes(sub.status)) {
      // One subscription per coach: change it in the portal instead of selling a second.
      const portalPage = { customer, configuration: portal, return_url: `${origin}/film?billing=done` };
      if (sub.status === "active" && sub.plan !== plan.id && !sub.cancels) {
        try {
          const session = await stripe.billingPortal.sessions.create({
            ...portalPage,
            flow_data: {
              type: "subscription_update_confirm",
              subscription_update_confirm: {
                subscription: sub.id,
                items: [{ id: sub.itemId, price: priceOf[plan.id], quantity: 1 }],
              },
              after_completion: { type: "redirect", redirect: { return_url: portalPage.return_url } },
            },
          });
          return session.url;
        } catch (err) {
          // Stripe refuses this shortcut in some states, such as a change already waiting.
          console.error("Could not open the plan change page:", err.message);
        }
      }
      const session = await stripe.billingPortal.sessions.create(portalPage);
      return session.url;
    }

    // Close unfinished checkouts so two open tabs cannot both be paid.
    const open = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
    await Promise.all(open.data.map((s) => stripe.checkout.sessions.expire(s.id).catch(() => {})));
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: user.uid,
      line_items: [{ price: priceOf[plan.id], quantity: 1 }],
      success_url: `${origin}/film?billing=done`,
      cancel_url: `${origin}/pricing`,
      integration_identifier: "setpoint_film_qhzvtkmw",
    });
    return session.url;
  }

  async function openPortal(uid, origin) {
    requireStripe();
    const { stripeCustomerId } = normalize((await accounts.doc(uid).get()).data());
    if (!stripeCustomerId) throw new BillingError(404, "no_plan", "There is no paid plan on this account yet.");
    const { portal } = await getCatalog();
    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      configuration: portal,
      return_url: `${origin}/film?billing=done`,
    });
    return session.url;
  }

  /** Reads the plan straight from Stripe, for a coach coming back from paying. */
  async function refresh(uid) {
    const a = normalize((await accounts.doc(uid).get()).data());
    return summarize(stripe && a.stripeCustomerId ? await syncCustomer(uid, a.stripeCustomerId) : a);
  }

  async function handleWebhook(rawBody, signature) {
    requireStripe();
    if (!webhookSecret) throw new BillingError(503, "no_secret", "STRIPE_WEBHOOK_SECRET is not set.");
    let event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    } catch (_) {
      throw new BillingError(400, "bad_signature", "The webhook signature did not match.");
    }
    if (!HANDLED_EVENTS.includes(event.type)) return "ignored";

    const object = event.data.object;
    const disputed = event.type.startsWith("charge.dispute.");
    const customer = disputed ? idOf((await stripe.charges.retrieve(idOf(object.charge))).customer) : idOf(object.customer);
    if (!customer) return "ignored";
    const found = await accounts.where("stripeCustomerId", "==", customer).limit(1).get();
    // The Stripe account may also serve other products; their customers are not ours.
    if (found.empty) return "ignored";
    const uid = found.docs[0].id;
    if (disputed) {
      const settled = event.type === "charge.dispute.closed" && ["won", "warning_closed", "prevented"].includes(object.status);
      await mutate(uid, (a) => {
        a.onHold = !settled;
      });
    } else {
      await syncCustomer(uid, customer);
    }
    return "handled";
  }

  return { getAccount, check, reserve, settle, choosePlan, openPortal, refresh, handleWebhook, ready: Boolean(stripe) };
}

module.exports = { createBilling, BillingError, HANDLED_EVENTS, APP_TAG };
