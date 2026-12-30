"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stripe = require("stripe");
const { createBilling } = require("../src/billing");
const { FREE, PAID } = require("../src/plans");

const DAY = 86400;
const START = 1_800_000_000;
const user = { uid: "coach-1", name: "Coach" };
const ORIGIN = "https://film.example";

function fakeDb() {
  const rows = new Map();
  const ref = (id) => ({ id, get: async () => ({ id, exists: rows.has(id), data: () => structuredClone(rows.get(id)) }) });
  let queue = Promise.resolve();
  return {
    rows,
    collection: () => ({
      doc: ref,
      where: (field, _op, value) => ({
        limit: () => ({
          get: async () => {
            const docs = [...rows].filter(([, d]) => d[field] === value).map(([id]) => ({ id }));
            return { empty: docs.length === 0, docs };
          },
        }),
      }),
    }),
    runTransaction(work) {
      const run = queue.then(async () => {
        const writes = [];
        const result = await work({ get: (r) => r.get(), set: (r, d) => writes.push([r.id, structuredClone(d)]) });
        writes.forEach(([id, d]) => rows.set(id, d));
        return result;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

function fakeStripe() {
  const s = { subs: [], calls: { checkout: [], portal: [], expired: [] }, open: [] };
  s.client = {
    webhooks: new Stripe("sk_test_unused").webhooks,
    prices: { list: async () => ({ data: PAID.map((p) => ({ id: `price_${p.id}`, product: `prod_${p.id}`, lookup_key: p.lookupKey, unit_amount: p.price * 100, currency: "usd" })) }) },
    customers: { create: async () => ({ id: "cus_1" }) },
    charges: { retrieve: async () => ({ customer: "cus_1" }) },
    subscriptions: { list: async () => ({ data: structuredClone(s.subs) }) },
    checkout: {
      sessions: {
        list: async () => ({ data: s.open }),
        expire: async (id) => s.calls.expired.push(id),
        create: async (p) => (s.calls.checkout.push(p), { url: "https://checkout.stripe.test/1" }),
      },
    },
    billingPortal: {
      configurations: { list: async () => ({ data: [{ id: "bpc_other", metadata: {} }, { id: "bpc_1", metadata: { app: "setpoint-film" } }] }) },
      sessions: { create: async (p) => (s.calls.portal.push(p), { url: "https://billing.stripe.test/1" }) },
    },
  };
  return s;
}

const sub = (plan, over = {}, start = START) => ({
  id: "sub_1",
  status: "active",
  created: start,
  cancel_at_period_end: false,
  cancel_at: null,
  items: { data: [{ id: "si_1", current_period_start: start, current_period_end: start + 30 * DAY, price: { product: `prod_${plan}` } }] },
  ...over,
});

function setup(options = {}) {
  const clock = { t: START * 1000 + 1000 };
  const db = options.db || fakeDb();
  const stripe = fakeStripe();
  const billing = createBilling({ db, stripe: stripe.client, webhookSecret: "whsec_test", now: () => clock.t, ...options.create });
  const send = (type, object) => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object } });
    return billing.handleWebhook(Buffer.from(payload), stripe.client.webhooks.generateTestHeaderString({ payload, secret: "whsec_test" }));
  };
  const use = async (n, prefix = "j") => {
    for (let i = 0; i < n; i++) {
      await billing.reserve(user.uid, `${prefix}${i}`);
      await billing.settle(user.uid, `${prefix}${i}`, true);
    }
  };
  const subscribe = async (plan) => {
    await billing.choosePlan(user, plan, ORIGIN);
    stripe.subs = [sub(plan)];
    await send("checkout.session.completed", { customer: "cus_1" });
  };
  return { clock, db, stripe, billing, send, use, subscribe };
}

test("a new coach gets one free match, and a failed analysis does not use it", async () => {
  const { billing } = setup();
  await billing.reserve(user.uid, "a");
  await billing.settle(user.uid, "a", false);
  assert.equal((await billing.getAccount(user.uid)).left, 1);
  await billing.reserve(user.uid, "b");
  await billing.settle(user.uid, "b", true);
  await assert.rejects(billing.reserve(user.uid, "c"), { status: 402, code: "limit" });
  await assert.rejects(billing.check(user.uid), { status: 402 });
});

test("two analyses started at once cannot share the last match", async () => {
  const { billing } = setup();
  const results = await Promise.allSettled([billing.reserve(user.uid, "a"), billing.reserve(user.uid, "b")]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
});

test("a match held by a crashed server comes back after an hour", async () => {
  const { billing, clock } = setup();
  await billing.reserve(user.uid, "a");
  assert.equal((await billing.getAccount(user.uid)).left, 0);
  clock.t += 61 * 60 * 1000;
  assert.equal((await billing.getAccount(user.uid)).left, 1);
});

test("paying opens the plan, and its matches reset at renewal", async () => {
  const { billing, stripe, subscribe, use, send, clock } = setup();
  await subscribe("team");
  assert.equal(stripe.calls.checkout[0].mode, "subscription");
  assert.equal(stripe.calls.checkout[0].line_items[0].price, "price_team");
  await use(10);
  await assert.rejects(billing.reserve(user.uid, "x"), /used all 10 matches.*Club gives you 40/);
  clock.t += 30 * DAY * 1000;
  stripe.subs = [sub("team", {}, START + 30 * DAY)];
  await send("invoice.paid", { customer: "cus_1" });
  assert.equal((await billing.getAccount(user.uid)).left, 10);
});

test("a renewal is noticed even if the webhook never arrives", async () => {
  const { billing, stripe, subscribe, use, clock } = setup();
  await subscribe("team");
  await use(10);
  clock.t += 30 * DAY * 1000 + 5000;
  stripe.subs = [sub("team", {}, START + 30 * DAY)];
  await billing.reserve(user.uid, "y");
  assert.equal((await billing.getAccount(user.uid)).left, 9);
});

test("upgrading keeps this month's count and never sells a second subscription", async () => {
  const { billing, stripe, subscribe, use, send } = setup();
  await subscribe("team");
  await use(10);
  await billing.choosePlan(user, "club", ORIGIN);
  assert.equal(stripe.calls.checkout.length, 1);
  assert.equal(stripe.calls.portal[0].flow_data.subscription_update_confirm.items[0].price, "price_club");
  assert.equal(stripe.calls.portal[0].configuration, "bpc_1");
  stripe.subs = [sub("club")];
  await send("customer.subscription.updated", { customer: "cus_1" });
  assert.equal((await billing.getAccount(user.uid)).left, 30);
});

test("an unfinished checkout is closed before a new one opens", async () => {
  const { billing, stripe } = setup();
  stripe.open = [{ id: "cs_old" }];
  await billing.choosePlan(user, "team", ORIGIN);
  assert.deepEqual(stripe.calls.expired, ["cs_old"]);
});

test("cancelling returns to the free plan without a second free match", async () => {
  const { billing, stripe, subscribe, use, send } = setup();
  await use(1);
  await subscribe("team");
  stripe.subs = [sub("team", { status: "canceled" })];
  await send("customer.subscription.deleted", { customer: "cus_1" });
  const account = await billing.getAccount(user.uid);
  assert.equal(account.plan, "free");
  assert.equal(account.left, 0);
  assert.equal(account.can_manage, true);
});

test("a failed card holds the new month until it is paid, and an unpaid one ends the plan", async () => {
  const { billing, stripe, subscribe, send } = setup();
  await subscribe("team");
  stripe.subs = [sub("team", { status: "past_due" })];
  await send("invoice.payment_failed", { customer: "cus_1" });
  const late = await billing.getAccount(user.uid);
  assert.deepEqual([late.plan, late.payment_failed, late.left], ["team", true, 0]);
  await assert.rejects(billing.reserve(user.uid, "late"), { status: 402, code: "unpaid" });
  stripe.subs = [sub("team")];
  await send("invoice.paid", { customer: "cus_1" });
  assert.equal((await billing.getAccount(user.uid)).left, 10);
  stripe.subs = [sub("team", { status: "unpaid" })];
  await send("customer.subscription.updated", { customer: "cus_1" });
  assert.equal((await billing.getAccount(user.uid)).plan, "free");
});

test("a disputed payment pauses the plan until the dispute is won", async () => {
  const { billing, subscribe, send } = setup();
  await subscribe("club");
  await send("charge.dispute.created", { charge: "ch_1", status: "needs_response" });
  assert.equal((await billing.getAccount(user.uid)).on_hold, true);
  assert.equal((await billing.getAccount(user.uid)).plan, "free");
  await send("charge.dispute.closed", { charge: "ch_1", status: "won" });
  assert.equal((await billing.getAccount(user.uid)).plan, "club");
});

test("webhooks with a bad signature or another product's customer change nothing", async () => {
  const { billing, send, db } = setup();
  await assert.rejects(billing.handleWebhook(Buffer.from("{}"), "t=1,v1=nope"), { status: 400 });
  assert.equal(await send("invoice.paid", { customer: "cus_someone_else" }), "ignored");
  assert.equal(db.rows.size, 0);
});

test("a test-mode plan does not carry over to live mode", async () => {
  const first = setup();
  await first.subscribe("club");
  const live = setup({ db: first.db, create: { livemode: true } });
  assert.equal((await live.billing.getAccount(user.uid)).plan, "free");
});

test("without Stripe the free match still works and plans say they are not open", async () => {
  const { billing } = setup({ create: { stripe: null } });
  assert.equal((await billing.getAccount(user.uid)).left, 1);
  await assert.rejects(billing.choosePlan(user, "team", ORIGIN), { status: 503, code: "not_open" });
});

test("the public pages quote the prices and matches the server enforces", () => {
  for (const page of ["index.html", "pricing.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "../frontend", page), "utf8");
    for (const plan of [FREE, ...PAID]) {
      const block = html.match(new RegExp(`data-plan="${plan.id}"[\\s\\S]*?</article>`))?.[0] || "";
      assert.match(block, new RegExp(`\\$${plan.price}\\b`), `${page}: ${plan.name} price`);
      assert.match(block, new RegExp(`>${plan.matches} match`), `${page}: ${plan.name} matches`);
    }
  }
});
