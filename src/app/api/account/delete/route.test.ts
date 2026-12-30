import { beforeEach, expect, it, vi } from "vitest";

const deleteAccount = vi.fn();
const signOut = vi.fn();
let user: { id: string; email: string | null } | null;
vi.mock("@/lib/billing/account", () => ({ deleteAccount }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: true, error: null }) }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getSessionUser: async () => user,
  createClient: async () => ({ auth: { signOut } }),
}));

const { POST } = await import("./route");

const send = (body: unknown, origin = "http://localhost:3000") =>
  POST(
    new Request("http://localhost:3000/api/account/delete", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  user = { id: "user-1", email: null };
  deleteAccount.mockReset().mockResolvedValue(undefined);
  signOut.mockReset().mockResolvedValue({ error: null });
});

it("deletes only the signed-in user, after the phrase is confirmed", async () => {
  expect((await send({ confirm: "delete" })).status).toBe(400);
  expect((await send({ confirm: "DELETE", user_id: "user-2" })).status).toBe(400);
  expect(deleteAccount).not.toHaveBeenCalled();
  expect((await send({ confirm: "DELETE" })).status).toBe(200);
  expect(deleteAccount).toHaveBeenCalledExactlyOnceWith("user-1");
  expect(signOut).toHaveBeenCalled();
});

it("refuses other sites and signed-out visitors", async () => {
  expect((await send({ confirm: "DELETE" }, "https://evil.example")).status).toBe(403);
  user = null;
  expect((await send({ confirm: "DELETE" })).status).toBe(401);
  expect(deleteAccount).not.toHaveBeenCalled();
});

it("keeps the session when the deletion fails, and ignores a failed sign-out", async () => {
  deleteAccount.mockRejectedValueOnce(new Error("R2 is down"));
  expect((await send({ confirm: "DELETE" })).status).toBe(500);
  expect(signOut).not.toHaveBeenCalled();
  signOut.mockRejectedValueOnce(new Error("offline"));
  expect((await send({ confirm: "DELETE" })).status).toBe(200);
});
