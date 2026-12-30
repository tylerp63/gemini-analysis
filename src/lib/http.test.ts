import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => ({ user: vi.fn(), rpc: vi.fn(), row: vi.fn(), eq: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({ getSessionUser: mocks.user }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => {
        mocks.eq(...args);
        return query;
      },
      maybeSingle: mocks.row,
    };
    return { rpc: mocks.rpc, from: () => query };
  },
}));

import {
  ApiError,
  assertSameOrigin,
  enforceRateLimit,
  fromDatabaseError,
  json,
  parseParams,
  readJson,
  readText,
  requireMutation,
  requireOnboarded,
  requireOwnedMatch,
  route,
} from "./http";

const URL_ = "https://app.test/api/x";
const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request(URL_, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
    ...(body instanceof ReadableStream && { duplex: "half" }),
  } as RequestInit);
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "none";
  } catch (error) {
    return error instanceof ApiError ? error.code : String(error);
  }
};
const context = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("route", () => {
  it("returns the error envelope for an ApiError", async () => {
    const handler = route("t", async () => {
      throw new ApiError("NO_CREDITS");
    });
    const response = await handler(post(null), context);
    expect(response.status).toBe(402);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: { code: "NO_CREDITS", message: "You have no match credits left." },
    });
  });

  it("hides unexpected errors from the response and keeps messages out of the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const handler = route("t", async () => {
      throw new Error("secret someone@example.com");
    });
    const response = await handler(post(null), context);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret");
    expect(JSON.stringify(log.mock.calls)).not.toContain("someone@example.com");
  });

  it("passes normal responses through", async () => {
    const response = await route("t", async () => json({ ok: true }))(post(null), context);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe("bodies", () => {
  const schema = z.strictObject({ name: z.string().min(1, "Enter a name.") });

  it("parses valid JSON and reports each invalid field", async () => {
    expect(await readJson(post('{"name":"a"}'), schema)).toEqual({ name: "a" });
    await expect(readJson(post('{"name":""}'), schema)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      fields: { name: "Enter a name." },
    });
  });
  it("refuses bad JSON and other content types", async () => {
    expect(await code(readJson(post("{"), schema))).toBe("BAD_REQUEST");
    expect(await code(readJson(post("{}", { "content-type": "text/plain" }), schema))).toBe("BAD_REQUEST");
  });
  it("treats an empty body as an empty object", async () => {
    expect(await readJson(post(null), z.object({ a: z.boolean().default(false) }))).toEqual({ a: false });
  });
  it("stops at the limit even when no length is declared", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    expect(await code(readText(post(endless), 4096))).toBe("PAYLOAD_TOO_LARGE");
    expect(pulled).toBeLessThan(12);
    expect(await code(readText(post("x", { "content-length": "999999" }), 10))).toBe("PAYLOAD_TOO_LARGE");
  });
  it("keeps multi-byte text intact", async () => {
    expect(await readText(post("né — ✓"))).toBe("né — ✓");
  });
});

describe("same origin", () => {
  const check = (headers: Record<string, string>) => {
    try {
      assertSameOrigin(new Request(URL_, { method: "POST", headers }));
      return true;
    } catch {
      return false;
    }
  };
  it("accepts the app and the host being called", () => {
    expect(check({ origin: "https://app.test" })).toBe(true);
    expect(check({ origin: "https://preview.test", "x-forwarded-host": "preview.test" })).toBe(true);
    expect(check({ "sec-fetch-site": "same-origin" })).toBe(true);
  });
  it("refuses other sites, opaque origins and missing headers", () => {
    expect(check({ origin: "https://evil.test", host: "app.test" })).toBe(false);
    expect(check({ origin: "https://app.test.evil.test" })).toBe(false);
    expect(check({ origin: "null" })).toBe(false);
    expect(check({ "sec-fetch-site": "cross-site" })).toBe(false);
    expect(check({})).toBe(false);
  });
});

describe("guards", () => {
  it("checks the origin before the session", async () => {
    mocks.user.mockResolvedValue(null);
    expect(await code(requireMutation(post(null, { origin: "https://evil.test" })))).toBe("BAD_ORIGIN");
    expect(mocks.user).not.toHaveBeenCalled();
    expect(await code(requireMutation(post(null, { origin: "https://app.test" })))).toBe("UNAUTHENTICATED");
  });
  it("filters a match by its owner and hides other people's", async () => {
    mocks.row.mockResolvedValue({ data: null, error: null });
    expect(await code(requireOwnedMatch("user-1", "match-1"))).toBe("NOT_FOUND");
    expect(mocks.eq.mock.calls).toEqual([
      ["id", "match-1"],
      ["user_id", "user-1"],
    ]);
  });
  it("requires age and terms", async () => {
    mocks.row.mockResolvedValue({ data: { age_confirmed_at: "x", terms_accepted_at: null }, error: null });
    expect(await code(requireOnboarded("u"))).toBe("ONBOARDING_REQUIRED");
    mocks.row.mockResolvedValue({ data: { age_confirmed_at: "x", terms_accepted_at: "x" }, error: null });
    expect(await code(requireOnboarded("u"))).toBe("none");
  });
  it("reports a malformed id as not found", async () => {
    const schema = z.object({ id: z.uuid() });
    expect(await code(parseParams({ params: Promise.resolve({ id: "1 or 1=1" }) }, schema))).toBe("NOT_FOUND");
  });
});

describe("rate limits", () => {
  it("passes when allowed and sends Retry-After when not", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    await enforceRateLimit("analyze", "u1");
    expect(mocks.rpc).toHaveBeenCalledWith("hit_rate_limit", {
      p_key: "analyze:u1",
      p_limit: 20,
      p_window_seconds: 3600,
    });
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const response = await route("t", async () => {
      await enforceRateLimit("analyze", "u1");
      return json({});
    })(post(null), context);
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

it("maps only our own database errors", () => {
  expect(fromDatabaseError({ message: "TRIAL_USED" })?.status).toBe(402);
  expect(fromDatabaseError({ message: "duplicate key value" })).toBeNull();
});
