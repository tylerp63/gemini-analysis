import { beforeEach, describe, expect, it, vi } from "vitest";
import { PORTAL_APP_TAG } from "./constants";
import type * as StripeModule from "./stripe";
import { FakeDatabase, FakeStripeServer, PRICES, stripeFailure, stubStripeEnv } from "./test-support";

let db: FakeDatabase;
let stripe: FakeStripeServer;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/supabase/server", () => ({ getSessionUser: async () => null }));
vi.mock("./stripe", async (original) => ({
  ...(await original<typeof StripeModule>()),
  getStripe: () => stripe.client,
}));

const { startCheckout, startPortal } = await import("./checkout");

const user = { id: "user-1", email: "player@example.test" };
const CHECKOUT = "POST /v1/checkout/sessions";
const PORTAL = "POST /v1/billing_portal/sessions";

function subscribe(price: string, status = "active") {
  stripe.list("GET /v1/subscriptions", [
    {
      id: "sub_1",
      status,
      created: 1,
      items: { object: "list", data: [{ id: "si_1", price: { id: price } }] },
    },
  ]);
}

beforeEach(() => {
  stubStripeEnv(vi.stubEnv);
  db = new FakeDatabase();
  db.tables.profiles!.push({ id: user.id, stripe_customer_id: "cus_1" });
  stripe = new FakeStripeServer();
  stripe.list("GET /v1/subscriptions", []);
  stripe.list("GET /v1/checkout/sessions", []);
  stripe.list("GET /v1/billing_portal/configurations", [
    { id: "bpc_other", metadata: {} },
    { id: "bpc_ours", metadata: { app: PORTAL_APP_TAG } },
  ]);
  stripe.on(CHECKOUT, { id: "cs_new", url: "https://checkout.stripe.com/c/new" });
  stripe.on(PORTAL, { id: "bps_1", url: "https://billing.stripe.com/p/1" });
});

describe("startCheckout", () => {
  it("creates and stores a customer once", async () => {
    db.tables.profiles![0]!.stripe_customer_id = null;
    stripe.on("POST /v1/customers", { id: "cus_new" });
    await startCheckout(user, "extra");
    await startCheckout(user, "extra");
    expect(stripe.find("POST /v1/customers")).toHaveLength(1);
    expect(db.tables.profiles![0]!.stripe_customer_id).toBe("cus_new");
    expect(stripe.find(CHECKOUT)[0]!.params.get("customer")).toBe("cus_new");
  });

  it("keeps one customer when two requests create one at the same time", async () => {
    db.tables.profiles![0]!.stripe_customer_id = null;
    let count = 0;
    stripe.on("POST /v1/customers", () => ({ id: `cus_${++count}00` }));
    for (const id of ["cus_100", "cus_200"]) stripe.on(`DELETE /v1/customers/${id}`, { id, deleted: true });
    await Promise.all([startCheckout(user, "extra"), startCheckout(user, "extra")]);
    const kept = db.tables.profiles![0]!.stripe_customer_id;
    expect(stripe.find(CHECKOUT).map((call) => call.params.get("customer"))).toEqual([kept, kept]);
    expect(stripe.calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  it("opens Checkout with our price and lets Stripe pick payment methods", async () => {
    await expect(startCheckout(user, "plus")).resolves.toBe("https://checkout.stripe.com/c/new");
    const { params } = stripe.find(CHECKOUT)[0]!;
    expect(params.get("mode")).toBe("subscription");
    expect(params.get("line_items[0][price]")).toBe(PRICES.plus);
    expect(params.get("success_url")).toContain("session_id={CHECKOUT_SESSION_ID}");
    expect([...params.keys()].filter((key) => key.startsWith("payment_method_types"))).toEqual([]);
  });

  it("closes an older subscription page before opening another", async () => {
    let open = [
      { id: "cs_old", mode: "subscription", status: "open" },
      { id: "cs_extra", mode: "payment", status: "open" },
    ];
    stripe.list("GET /v1/checkout/sessions", () => open);
    stripe.on("POST /v1/checkout/sessions/cs_old/expire", () => {
      open = open.filter((session) => session.id !== "cs_old");
      return { id: "cs_old", status: "expired" };
    });
    await startCheckout(user, "player");
    expect(stripe.calls.map((call) => call.path).filter((path) => path.endsWith("/expire"))).toEqual([
      "/v1/checkout/sessions/cs_old/expire",
    ]);
  });

  it("leaves one page open when two plans are started at the same moment", async () => {
    const sessions: { id: string; mode: string; status: string; created: number; url: string }[] = [];
    stripe.list("GET /v1/checkout/sessions", () => sessions.filter(({ status }) => status === "open"));
    stripe.on(CHECKOUT, () => {
      const id = `cs_${sessions.length + 1}`;
      const session = { id, mode: "subscription", status: "open", created: 1, url: `https://pay.test/${id}` };
      sessions.push(session);
      stripe.on(`POST /v1/checkout/sessions/${id}/expire`, () => Object.assign(session, { status: "expired" }));
      stripe.on(`GET /v1/checkout/sessions/${id}`, session);
      return { ...session };
    });
    const urls = await Promise.all([startCheckout(user, "player"), startCheckout(user, "plus")]);
    expect(sessions).toHaveLength(2);
    const open = sessions.filter(({ status }) => status === "open");
    expect(open).toHaveLength(1);
    expect(urls).toEqual([open[0]!.url, open[0]!.url]);
  });

  it.each(["active", "past_due", "unpaid", "paused", "trialing"])(
    "sends someone with a subscription that is %s to the portal",
    async (status) => {
      subscribe(PRICES.player, status);
      await expect(startCheckout(user, "plus")).resolves.toBe("https://billing.stripe.com/p/1");
      expect(stripe.find(CHECKOUT)).toEqual([]);
      expect(stripe.find(PORTAL)).toHaveLength(1);
    },
  );

  it("opens the portal on the new plan, or on its home page when Stripe refuses that", async () => {
    subscribe(PRICES.player);
    await startCheckout(user, "plus");
    const { params } = stripe.find(PORTAL)[0]!;
    expect(params.get("flow_data[type]")).toBe("subscription_update_confirm");
    expect(params.get("flow_data[subscription_update_confirm][items][0][price]")).toBe(PRICES.plus);

    stripe.on(PORTAL, (call) =>
      call.params.has("flow_data[type]") ? stripeFailure(400) : { url: "https://billing.stripe.com/p/home" },
    );
    await expect(startCheckout(user, "plus")).resolves.toBe("https://billing.stripe.com/p/home");
  });

  it("allows a new plan after the old one was canceled, and extras alongside a plan", async () => {
    subscribe(PRICES.player, "canceled");
    await expect(startCheckout(user, "player")).resolves.toContain("checkout.stripe.com");
    subscribe(PRICES.player);
    await startCheckout(user, "extra");
    expect(stripe.find(CHECKOUT)[1]!.params.get("mode")).toBe("payment");
  });
});

describe("startPortal", () => {
  it("uses our own portal configuration", async () => {
    await startPortal(user.id);
    expect(stripe.find(PORTAL)[0]!.params.get("configuration")).toBe("bpc_ours");
  });

  it("explains when there is nothing to manage", async () => {
    db.tables.profiles![0]!.stripe_customer_id = null;
    await expect(startPortal(user.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});
