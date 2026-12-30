import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as StripeModule from "@/lib/billing/stripe";
import {
  FakeDatabase,
  FakeStripeServer,
  PRICES,
  stripeFailure,
  stubStripeEnv,
  WEBHOOK_SECRET,
} from "@/lib/billing/test-support";

let db: FakeDatabase;
let stripe: FakeStripeServer;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/supabase/server", () => ({ getSessionUser: async () => null }));
vi.mock("@/lib/billing/stripe", async (original) => ({
  ...(await original<typeof StripeModule>()),
  getStripe: () => stripe.client,
}));

const { POST } = await import("./route");

const USER = "user-1";
const START = 1_800_000_000;
const END = START + 30 * 86_400;
const NEXT_END = END + 30 * 86_400;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

beforeEach(() => {
  // Inside the paid period of the invoices below.
  vi.useFakeTimers({ toFake: ["Date"], now: START * 1000 });
  stubStripeEnv(vi.stubEnv);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  db = new FakeDatabase();
  db.tables.profiles!.push({ id: USER, stripe_customer_id: "cus_1" });
  stripe = new FakeStripeServer();
  stripe.list("GET /v1/subscriptions", []);
  stripe.list("GET /v1/invoice_payments", []);
  stripe.list("GET /v1/checkout/sessions", []);
});
afterEach(() => vi.useRealTimers());

let eventNumber = 0;
function makeEvent(type: string, object: object, id = `evt_${++eventNumber}`) {
  return { id, object: "event", type, created: START, livemode: false, data: { object } };
}

function send(event: object, options: { secret?: string; timestamp?: number; tamper?: boolean } = {}) {
  const payload = JSON.stringify(event);
  const header = stripe.client.webhooks.generateTestHeaderString({
    payload,
    secret: options.secret ?? WEBHOOK_SECRET,
    ...(options.timestamp && { timestamp: options.timestamp }),
  });
  const request = new Request("http://localhost:3000/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": header, "content-type": "application/json" },
    body: options.tamper ? payload.replace("evt_", "evt_x") : payload,
  });
  return POST(request, { params: Promise.resolve({}) });
}

function subscription(price: string, extra: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    object: "subscription",
    customer: "cus_1",
    status: "active",
    created: START,
    cancel_at: null,
    cancel_at_period_end: false,
    items: {
      object: "list",
      data: [
        { id: "si_1", price: { id: price }, current_period_start: START, current_period_end: END },
      ],
    },
    ...extra,
  };
}

function line(
  price: string,
  amount: number,
  options: { proration?: boolean; start?: number; end?: number } = {},
) {
  const proration = options.proration ?? false;
  return {
    id: `il_${price}_${amount}`,
    object: "line_item",
    amount,
    period: { start: options.start ?? START, end: options.end ?? END },
    pricing: { type: "price_details", price_details: { price, product: "prod" }, unit_amount_decimal: null },
    parent: {
      type: "subscription_item_details",
      invoice_item_details: null,
      subscription_item_details: {
        subscription: "sub_1",
        subscription_item: "si_1",
        invoice_item: proration ? "ii_1" : null,
        proration,
        proration_details: proration ? { credited_items: null } : null,
      },
    },
  };
}

function invoice(id: string, lines: object[], extra: Record<string, unknown> = {}) {
  stripe.on(`GET /v1/invoices/${id}`, { id, object: "invoice", customer: "cus_1", status: "paid", ...extra });
  stripe.list(`GET /v1/invoices/${id}/lines`, lines as Record<string, unknown>[]);
  return makeEvent("invoice.paid", { id, object: "invoice", customer: "cus_1" });
}

function extraSession(id: string, options: { status?: string; price?: string; charge?: object } = {}) {
  const session = {
    id,
    object: "checkout.session",
    mode: "payment",
    customer: "cus_1",
    payment_status: options.status ?? "paid",
    // Never trusted: the price decides what was bought.
    metadata: { item: "plus" },
    line_items: { object: "list", data: [{ id: "li_1", price: { id: options.price ?? PRICES.extra } }] },
    payment_intent: {
      id: "pi_1",
      object: "payment_intent",
      latest_charge: { id: "ch_1", object: "charge", refunded: false, disputed: false, ...options.charge },
    },
  };
  stripe.on(`GET /v1/checkout/sessions/${id}`, session);
  return session;
}

const grants = () =>
  db.tables.credit_grants!.map(({ kind, amount, remaining, expires_at, source_ref }) => ({
    kind,
    amount,
    remaining,
    expires_at,
    source_ref,
  }));

describe("signatures", () => {
  it("rejects a missing, wrong, stale or tampered signature and stores nothing", async () => {
    const event = makeEvent("invoice.paid", { id: "in_1" });
    const unsigned = new Request("http://localhost:3000/api/stripe/webhook", {
      method: "POST",
      body: JSON.stringify(event),
    });
    const responses = [
      await POST(unsigned, { params: Promise.resolve({}) }),
      await send(event, { secret: "whsec_other" }),
      await send(event, { timestamp: Math.floor(Date.now() / 1000) - 3600 }),
      await send(event, { tamper: true }),
    ];
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe("INVALID_SIGNATURE");
    }
    expect(db.tables.stripe_events).toEqual([]);
    expect(stripe.calls).toEqual([]);
  });

  it("accepts an event it does not use", async () => {
    expect((await send(makeEvent("customer.created", { id: "cus_1" }))).status).toBe(200);
    expect(db.tables.stripe_events![0]!.processed_at).toBeTruthy();
  });
});

describe("monthly credits", () => {
  it("grants the plan's credits until the end of the paid period", async () => {
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.player)]);
    expect((await send(invoice("in_1", [line(PRICES.player, 1900)]))).status).toBe(200);
    expect(grants()).toEqual([
      { kind: "monthly", amount: 2, remaining: 2, expires_at: iso(END), source_ref: "in_1" },
    ]);
    expect(db.tables.subscriptions![0]).toMatchObject({
      user_id: USER,
      plan: "player",
      status: "active",
      current_period_end: iso(END),
    });
  });

  it("handles the same event once, and a second event for the same invoice without a second grant", async () => {
    const event = invoice("in_1", [line(PRICES.player, 1900)]);
    await send(event);
    const calls = stripe.calls.length;
    const repeat = await send(event);
    expect(await repeat.json()).toMatchObject({ duplicate: true });
    expect(stripe.calls.length).toBe(calls);

    await send(makeEvent("invoice.paid", { id: "in_1" }));
    expect(db.credits()).toBe(2);
  });

  it("does not grant twice when two copies arrive at once", async () => {
    const event = invoice("in_1", [line(PRICES.player, 1900)]);
    const responses = await Promise.all([send(event), send(event)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(db.credits()).toBe(2);
  });

  it("answers 500 when a handler fails, then processes the retry", async () => {
    const event = invoice("in_1", [line(PRICES.player, 1900)]);
    db.failNextGrant = true;
    expect((await send(event)).status).toBe(500);
    expect(db.credits()).toBe(0);
    expect(db.tables.stripe_events![0]).toMatchObject({ error: "08006" });
    expect(db.tables.stripe_events![0]!.processed_at ?? null).toBeNull();

    expect((await send(event)).status).toBe(200);
    expect(db.credits()).toBe(2);
    expect(db.tables.stripe_events![0]).toMatchObject({ error: null });
    expect(db.tables.stripe_events![0]!.processed_at).toBeTruthy();
  });

  it("also retries after Stripe itself fails", async () => {
    const event = invoice("in_1", [line(PRICES.player, 1900)]);
    stripe.on("GET /v1/invoices/in_1", stripeFailure(503));
    expect((await send(event)).status).toBe(500);
    invoice("in_1", [line(PRICES.player, 1900)]);
    expect((await send(event)).status).toBe(200);
    expect(db.credits()).toBe(2);
  });

  it("gives 30 days to use the credits of an invoice paid after its period ended", async () => {
    const late = END + 5 * 86_400;
    vi.setSystemTime(late * 1000);
    await send(invoice("in_1", [line(PRICES.player, 1900)]));
    expect(grants()).toMatchObject([{ amount: 2, remaining: 2, expires_at: iso(late + 30 * 86_400) }]);
  });

  it("ignores other prices, unpaid invoices and unknown customers", async () => {
    await send(invoice("in_foreign", [line("price_other", 9900)]));
    await send(invoice("in_open", [line(PRICES.plus, 3900)], { status: "open" }));
    await send(invoice("in_stranger", [line(PRICES.plus, 3900)], { customer: "cus_other" }));
    await send(invoice("in_mixed", [line("price_other", 9900), line(PRICES.player, 1900)]));
    expect(grants().map((grant) => [grant.source_ref, grant.amount])).toEqual([["in_mixed", 2]]);
  });
});

describe("plan changes", () => {
  const upgradeLines = [
    line(PRICES.player, -950, { proration: true }),
    line(PRICES.plus, 1950, { proration: true }),
  ];

  it("grants only the difference for an upgrade", async () => {
    await send(invoice("in_1", [line(PRICES.player, 1900)]));
    await send(invoice("in_up", upgradeLines));
    expect(grants()[1]).toEqual({
      kind: "monthly",
      amount: 3,
      remaining: 3,
      expires_at: iso(END),
      source_ref: "in_up",
    });
    expect(db.credits()).toBe(5);
  });

  it.each([
    [30, 3],
    [16, 2],
    [8, 1],
    [5, 0],
    [1, 0],
  ])("scales the difference to the %i days that are left: %i", async (days, credits) => {
    const options = { proration: true, start: END - days * 86_400 };
    const part = days / 31;
    await send(invoice("in_1", [line(PRICES.player, 1900)]));
    const response = await send(
      invoice("in_up", [
        line(PRICES.player, Math.round(-1900 * part), options),
        line(PRICES.plus, Math.round(3900 * part), options),
      ]),
    );
    expect(response.status).toBe(200);
    expect(db.credits()).toBe(2 + credits);
  });

  it("measures a period that started on a longer month's last day", async () => {
    // 28 February to 31 March, for a plan that renews on the 31st.
    const end = Date.UTC(2027, 2, 31) / 1000;
    const options = { proration: true, start: Date.UTC(2027, 1, 28) / 1000, end };
    await send(
      invoice("in_up", [line(PRICES.player, -1900, options), line(PRICES.plus, 3900, options)]),
    );
    expect(grants()).toMatchObject([{ amount: 3, expires_at: iso(end) }]);
  });

  it("uses the subscription's own dates when the period ends in a shorter month", async () => {
    // 31 January to 28 February, with half of its 28 days left.
    const start = Date.UTC(2027, 0, 31) / 1000;
    const end = Date.UTC(2027, 1, 28) / 1000;
    const item = { id: "si_1", price: { id: PRICES.plus }, current_period_start: start, current_period_end: end };
    stripe.list("GET /v1/subscriptions", [
      subscription(PRICES.plus, { items: { object: "list", data: [item] } }),
    ]);
    const options = { proration: true, start: end - 14 * 86_400, end };
    await send(
      invoice("in_up", [line(PRICES.player, -950, options), line(PRICES.plus, 1950, options)]),
    );
    expect(grants()).toMatchObject([{ amount: 2, expires_at: iso(end) }]);
  });

  it("gives the same total when the upgrade arrives before the first invoice", async () => {
    await send(invoice("in_up", upgradeLines));
    await send(invoice("in_1", [line(PRICES.player, 1900)]));
    expect(db.credits()).toBe(5);
  });

  it("does not add credits again for going down and up in one period", async () => {
    await send(invoice("in_1", [line(PRICES.player, 1900)]));
    await send(invoice("in_up", upgradeLines));
    await send(
      invoice("in_down", [
        line(PRICES.plus, -1900, { proration: true }),
        line(PRICES.player, 900, { proration: true }),
      ]),
    );
    await send(invoice("in_up_again", upgradeLines));
    expect(db.credits()).toBe(5);
  });

  it("applies a scheduled downgrade at renewal", async () => {
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.plus)]);
    await send(invoice("in_1", [line(PRICES.plus, 3900)]));
    expect(db.tables.subscriptions![0]!.plan).toBe("plus");

    stripe.list("GET /v1/subscriptions", [subscription(PRICES.player)]);
    await send(invoice("in_2", [line(PRICES.player, 1900, { end: NEXT_END })]));
    expect(db.tables.subscriptions![0]!.plan).toBe("player");
    expect(grants().map((grant) => [grant.amount, grant.expires_at])).toEqual([
      [5, iso(END)],
      [2, iso(NEXT_END)],
    ]);
  });

  it("grants one period when a renewal also bills old prorations", async () => {
    await send(invoice("in_2", [...upgradeLines, line(PRICES.plus, 3900, { end: NEXT_END })]));
    expect(grants()).toMatchObject([{ amount: 5, expires_at: iso(NEXT_END) }]);
  });
});

describe("subscription sync", () => {
  const changed = (object: object) => makeEvent("customer.subscription.updated", object);

  it("stores what Stripe says now, not what a late event says", async () => {
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.plus)]);
    await send(changed(subscription(PRICES.plus)));
    await send(changed(subscription(PRICES.player, { status: "incomplete" })));
    expect(db.tables.subscriptions).toHaveLength(1);
    expect(db.tables.subscriptions![0]).toMatchObject({ plan: "plus", status: "active" });
  });

  it("keeps the live subscription when an old one ends", async () => {
    const old = subscription(PRICES.player, { id: "sub_old", status: "canceled", created: START + 50 });
    stripe.list("GET /v1/subscriptions", [old, subscription(PRICES.plus)]);
    await send(makeEvent("customer.subscription.deleted", old));
    expect(db.tables.subscriptions![0]).toMatchObject({ stripe_subscription_id: "sub_1", plan: "plus" });
  });

  it("records both ways Stripe schedules a cancellation, and the end", async () => {
    for (const cancel of [{ cancel_at_period_end: true, cancel_at: END }, { cancel_at: END }]) {
      stripe.list("GET /v1/subscriptions", [subscription(PRICES.player, cancel)]);
      await send(changed(subscription(PRICES.player)));
      expect(db.tables.subscriptions![0]!.cancel_at_period_end).toBe(true);
      stripe.list("GET /v1/subscriptions", [subscription(PRICES.player)]);
      await send(changed(subscription(PRICES.player)));
      expect(db.tables.subscriptions![0]!.cancel_at_period_end).toBe(false);
    }
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.player, { status: "canceled" })]);
    await send(makeEvent("customer.subscription.deleted", subscription(PRICES.player)));
    expect(db.tables.subscriptions![0]!.status).toBe("canceled");
  });

  it("does not let a slow, older read overwrite a newer one", async () => {
    const newer = { user_id: USER, plan: "plus", status: "active", last_event_at: "2999-01-01T00:00:00.000Z" };
    db.tables.subscriptions!.push({ ...newer });
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.player)]);
    await send(changed(subscription(PRICES.player)));
    expect(db.tables.subscriptions).toEqual([newer]);
  });

  it("replaces a first row that a slower sync inserted from an older read", async () => {
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.player)]);
    const from = db.from.bind(db);
    let queries = 0;
    vi.spyOn(db, "from").mockImplementation((table) => {
      // The other sync gets in after our update found no row and before our insert.
      if (table === "subscriptions" && ++queries === 2) {
        db.tables.subscriptions!.push({ user_id: USER, status: "incomplete", last_event_at: iso(START - 1) });
      }
      return from(table);
    });
    await send(changed(subscription(PRICES.player)));
    expect(db.tables.subscriptions).toMatchObject([{ status: "active", last_event_at: iso(START) }]);
  });

  it("marks a failed payment and ignores subscriptions to other prices", async () => {
    stripe.list("GET /v1/subscriptions", [subscription("price_other")]);
    await send(changed(subscription("price_other")));
    expect(db.tables.subscriptions).toEqual([]);
    stripe.list("GET /v1/subscriptions", [subscription(PRICES.player, { status: "past_due" })]);
    await send(makeEvent("invoice.payment_failed", { id: "in_1", customer: "cus_1" }));
    expect(db.tables.subscriptions![0]!.status).toBe("past_due");
    expect(db.credits()).toBe(0);
  });
});

describe("extra matches", () => {
  const completed = (id: string) => makeEvent("checkout.session.completed", { id });

  it("grants one credit that never expires", async () => {
    extraSession("cs_1");
    await send(completed("cs_1"));
    expect(grants()).toEqual([
      { kind: "purchase", amount: 1, remaining: 1, expires_at: null, source_ref: "cs_1" },
    ]);
  });

  it("waits for a delayed payment to clear", async () => {
    extraSession("cs_1", { status: "unpaid" });
    await send(completed("cs_1"));
    expect(db.credits()).toBe(0);
    extraSession("cs_1");
    await send(makeEvent("checkout.session.async_payment_succeeded", { id: "cs_1" }));
    await send(completed("cs_1"));
    expect(db.credits()).toBe(1);
  });

  it("ignores a session for another price", async () => {
    extraSession("cs_1", { price: "price_other" });
    expect((await send(completed("cs_1"))).status).toBe(200);
    expect(grants()).toEqual([]);
  });
});

describe("refunds and disputes", () => {
  const charge = (extra: object) =>
    stripe.on("GET /v1/charges/ch_1", { id: "ch_1", object: "charge", payment_intent: "pi_1", ...extra });
  const refunded = () => makeEvent("charge.refunded", { id: "ch_1" });
  const dispute = (status: string) =>
    stripe.on("GET /v1/disputes/dp_1", {
      id: "dp_1",
      object: "dispute",
      status,
      charge: "ch_1",
      payment_intent: null,
    });

  beforeEach(async () => {
    extraSession("cs_1");
    extraSession("cs_2");
    await send(makeEvent("checkout.session.completed", { id: "cs_1" }));
    await send(makeEvent("checkout.session.completed", { id: "cs_2" }));
    stripe.list("GET /v1/checkout/sessions", (call) =>
      call.params.get("payment_intent") === "pi_1" ? [{ id: "cs_1", object: "checkout.session" }] : [],
    );
  });

  it("removes the refunded match only, and only for a full refund", async () => {
    charge({ refunded: false, amount_refunded: 100 });
    await send(refunded());
    expect(db.credits()).toBe(2);
    charge({ refunded: true });
    await send(refunded());
    await send(refunded());
    expect(grants().map((grant) => grant.remaining)).toEqual([0, 1]);
  });

  it("does not grant when the refund is handled before the purchase", async () => {
    db.tables.credit_grants = [];
    charge({ refunded: true });
    await send(refunded());
    extraSession("cs_1", { charge: { refunded: true } });
    await send(makeEvent("checkout.session.completed", { id: "cs_1" }));
    expect(db.credits()).toBe(0);
  });

  it("removes a disputed match, but not for an inquiry", async () => {
    charge({ disputed: true });
    dispute("warning_needs_response");
    await send(makeEvent("charge.dispute.created", { id: "dp_1" }));
    expect(db.credits()).toBe(2);
    dispute("needs_response");
    await send(makeEvent("charge.dispute.funds_withdrawn", { id: "dp_1" }));
    expect(db.credits()).toBe(1);
  });

  it("removes a refunded billing period", async () => {
    await send(invoice("in_1", [line(PRICES.player, 1900)]));
    expect(db.credits()).toBe(4);
    stripe.list("GET /v1/checkout/sessions", []);
    stripe.list("GET /v1/invoice_payments", (call) =>
      call.params.get("payment[payment_intent]") === "pi_1"
        ? [{ id: "inpay_1", object: "invoice_payment", invoice: "in_1" }]
        : [],
    );
    charge({ refunded: true });
    await send(refunded());
    expect(grants().map((grant) => grant.remaining)).toEqual([1, 1, 0]);
  });
});
