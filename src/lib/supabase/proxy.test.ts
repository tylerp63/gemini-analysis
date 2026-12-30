import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SetAll = (
  cookies: { name: string; value: string; options: object }[],
  headers: Record<string, string>,
) => void;
const mocks = vi.hoisted(() => ({ claims: vi.fn(), setAll: undefined as unknown }));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: { setAll: SetAll } }) => {
    mocks.setAll = options.cookies.setAll;
    return { auth: { getClaims: mocks.claims } };
  },
}));

import { safeNextPath, updateSession } from "./proxy";

const visit = (path: string) => updateSession(new NextRequest(`https://app.test${path}`));
const location = (response: Response) => response.headers.get("location");

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://a.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "key");
  mocks.claims.mockResolvedValue({ data: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("updateSession", () => {
  it("sends signed-out visitors to login and remembers the page", async () => {
    expect(location(await visit("/matches/1?tab=a"))).toBe(
      "https://app.test/login?next=%2Fmatches%2F1%3Ftab%3Da",
    );
    expect(location(await visit("/matchesque"))).toBeNull();
    expect(location(await visit("/pricing"))).toBeNull();
  });

  it("lets signed-in users in, and past the login page", async () => {
    mocks.claims.mockResolvedValue({ data: { claims: { sub: "u" } } });
    expect(location(await visit("/settings"))).toBeNull();
    expect(location(await visit("/login?next=/trends"))).toBe("https://app.test/trends");
    expect(location(await visit("/login?next=//evil.test"))).toBe("https://app.test/matches");
  });

  it("keeps cleared cookies and no-store headers on a redirect", async () => {
    mocks.claims.mockImplementation(async () => {
      (mocks.setAll as SetAll)([{ name: "sb", value: "", options: { maxAge: 0 } }], {
        "Cache-Control": "private, no-store",
      });
      return { data: null };
    });
    const response = await visit("/trends");
    expect(location(response)).toContain("/login");
    expect(response.headers.get("set-cookie")).toContain("sb=;");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("works before Supabase is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(location(await visit("/"))).toBeNull();
    expect(location(await visit("/matches"))).toContain("/login");
  });
});

describe("safeNextPath", () => {
  it.each([
    ["/matches/1?x=1#y", "/matches/1?x=1#y"],
    ["https://evil.test", "/matches"],
    ["//evil.test", "/matches"],
    ["/\\evil.test", "/matches"],
    ["/\t/evil.test", "/matches"],
    ["/..//evil.test", "/matches"],
    ["", "/matches"],
    [null, "/matches"],
  ])("%j -> %s", (input, expected) => expect(safeNextPath(input)).toBe(expected));
});
