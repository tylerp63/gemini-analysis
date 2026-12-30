import { beforeEach, describe, expect, it } from "vitest";
import { plans } from "@/config/plans";
import { assertTestKey, CATALOG, setUpStripe } from "./setup";
import { FakeStripeServer } from "./test-support";

type Entry = Record<string, unknown> & { id: string };
let stripe: FakeStripeServer;
let prices: Entry[];
let configurations: Entry[];

/** Behaves like Stripe's catalog: what is created can be found again. */
beforeEach(() => {
  stripe = new FakeStripeServer();
  prices = [];
  configurations = [];
  stripe.on("POST /v1/products", ({ params }) => {
    const id = params.get("id")!;
    const product = {
      id,
      object: "product",
      active: true,
      name: params.get("name"),
      description: params.get("description"),
    };
    stripe.on(`GET /v1/products/${id}`, product);
    return product;
  });
  stripe.list("GET /v1/prices", ({ params }) =>
    prices.filter((price) => price.lookup_key === params.get("lookup_keys[0]")),
  );
  stripe.on("POST /v1/prices", ({ params }) => {
    const price: Entry = {
      id: `price_${prices.length + 1}`,
      object: "price",
      active: true,
      currency: params.get("currency"),
      unit_amount: Number(params.get("unit_amount")),
      product: params.get("product"),
      lookup_key: params.get("lookup_key"),
      recurring: params.has("recurring[interval]")
        ? { interval: params.get("recurring[interval]"), interval_count: 1 }
        : null,
    };
    for (const other of prices) if (other.lookup_key === price.lookup_key) other.lookup_key = null;
    stripe.on(`POST /v1/prices/${price.id}`, (call) =>
      Object.assign(price, { active: call.params.get("active") === "true" }),
    );
    prices.push(price);
    return price;
  });
  stripe.list("GET /v1/billing_portal/configurations", () => configurations);
  stripe.on("POST /v1/billing_portal/configurations", ({ params }) => {
    const entry = { id: "bpc_1", metadata: { app: params.get("metadata[app]") } };
    stripe.on("POST /v1/billing_portal/configurations/bpc_1", entry);
    configurations.push(entry);
    return entry;
  });
});

const creates = () =>
  stripe.calls.filter((call) => call.method === "POST" && /\/(products|prices|configurations)$/.test(call.path));

describe("assertTestKey", () => {
  it("accepts only test keys", () => {
    for (const key of ["sk_test_x", "rk_test_x"]) expect(() => assertTestKey(key)).not.toThrow();
    for (const key of [undefined, "", "sk_live_x", "rk_live_x", "pk_test_x", " sk_test_x"]) {
      expect(() => assertTestKey(key)).toThrow();
    }
  });
});

describe("setUpStripe", () => {
  it("creates one product per plan and prices that match the pricing page", async () => {
    const result = await setUpStripe(stripe.client, "http://localhost:3000");
    expect(result.portalConfiguration).toBe("bpc_1");
    expect(prices.map((price) => [price.product, price.unit_amount, price.recurring !== null])).toEqual([
      ["spf_player", plans.player.priceUsd * 100, true],
      ["spf_plus", plans.plus.priceUsd * 100, true],
      ["spf_extra", 900, false],
    ]);
  });

  it("charges upgrades now and holds downgrades until the period ends", async () => {
    await setUpStripe(stripe.client, "http://localhost:3000");
    const { params } = stripe.find("POST /v1/billing_portal/configurations")[0]!;
    const update = (key: string) => params.get(`features[subscription_update]${key}`);
    expect(update("[proration_behavior]")).toBe("always_invoice");
    expect(update("[schedule_at_period_end][conditions][0][type]")).toBe("decreasing_item_amount");
    expect(params.get("features[subscription_cancel][mode]")).toBe("at_period_end");
  });

  it("creates nothing the second time", async () => {
    const first = await setUpStripe(stripe.client, "http://localhost:3000");
    const count = creates().length;
    const second = await setUpStripe(stripe.client, "http://localhost:3000");
    expect(creates()).toHaveLength(count);
    expect(second.prices).toEqual(first.prices);
    expect(second.changes).toEqual(["Refreshed the portal configuration"]);
  });

  it("replaces a price whose amount changed and says what that means", async () => {
    const first = await setUpStripe(stripe.client, "http://localhost:3000");
    prices[0]!.unit_amount = 1;
    const second = await setUpStripe(stripe.client, "http://localhost:3000");
    expect(second.prices.player).not.toBe(first.prices.player);
    expect(prices[0]!.active).toBe(false);
    expect(second.changes[0]).toContain(`Replaced price ${CATALOG[0]!.lookupKey}`);
  });
});
