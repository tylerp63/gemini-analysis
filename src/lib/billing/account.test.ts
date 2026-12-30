import { beforeEach, expect, it, vi } from "vitest";
import { FakeDatabase, FakeStripeServer, stripeFailure, stubStripeEnv } from "./test-support";

let db: FakeDatabase;
let stripe: FakeStripeServer;
const deleteUserObjects = vi.fn();
vi.mock("@/lib/r2", () => ({ deleteUserObjects }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/supabase/server", () => ({ getSessionUser: async () => null }));
vi.mock("./stripe", () => ({ getStripe: () => stripe.client }));

const { deleteAccount } = await import("./account");
const DELETE = "DELETE /v1/customers/cus_1";

beforeEach(() => {
  stubStripeEnv(vi.stubEnv);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  deleteUserObjects.mockReset().mockResolvedValue(undefined);
  db = new FakeDatabase();
  db.tables.profiles!.push({ id: "user-1", stripe_customer_id: "cus_1" });
  db.tables.subscriptions!.push({ user_id: "user-1", status: "active" });
  stripe = new FakeStripeServer();
  stripe.list("GET /v1/checkout/sessions", []);
  stripe.on(DELETE, { id: "cus_1", deleted: true });
});

it("ends billing, then deletes files, then the user", async () => {
  deleteUserObjects.mockImplementationOnce(async () => {
    expect(stripe.find(DELETE)).toHaveLength(1);
    expect(db.deletedUsers).toEqual([]);
  });
  await deleteAccount("user-1");
  expect(db.deletedUsers).toEqual(["user-1"]);
  expect(deleteUserObjects).toHaveBeenCalledWith("user-1");
});

it("stops before deleting anything when billing cannot be ended", async () => {
  stripe.on(DELETE, stripeFailure(503));
  await expect(deleteAccount("user-1")).rejects.toThrow();
  expect(deleteUserObjects).not.toHaveBeenCalled();
  expect(db.deletedUsers).toEqual([]);
});

it("can be tried again after the files could not be deleted", async () => {
  deleteUserObjects.mockRejectedValueOnce(new Error("R2 is down"));
  await expect(deleteAccount("user-1")).rejects.toThrow("R2 is down");
  expect(db.deletedUsers).toEqual([]);
  expect(db.tables.subscriptions).toEqual([]);
  expect(db.tables.profiles![0]!.stripe_customer_id).toBeNull();

  await deleteAccount("user-1");
  expect(db.deletedUsers).toEqual(["user-1"]);
  expect(stripe.find(DELETE)).toHaveLength(1);
});

it("accepts a customer that is already gone, and a user who never paid", async () => {
  stripe.on(DELETE, stripeFailure(404, "resource_missing"));
  await deleteAccount("user-1");
  db.tables.profiles!.push({ id: "user-2", stripe_customer_id: null });
  await deleteAccount("user-2");
  expect(db.deletedUsers).toEqual(["user-1", "user-2"]);
});
