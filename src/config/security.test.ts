import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "./security";

const parse = (csp: string) =>
  Object.fromEntries(
    csp.split("; ").map((part) => {
      const [name, ...values] = part.split(" ");
      return [name, values];
    }),
  );
const production = {
  NODE_ENV: "production",
  NEXT_PUBLIC_APP_URL: "https://app.test",
  NEXT_PUBLIC_SUPABASE_URL: "https://ref.supabase.co",
  R2_ACCOUNT_ID: "abc123",
};

describe("content security policy", () => {
  it("allows exactly the services the app uses", () => {
    const csp = parse(contentSecurityPolicy(production));
    expect(csp["connect-src"]).toEqual([
      "'self'",
      "https://ref.supabase.co",
      "wss://ref.supabase.co",
      "https://abc123.r2.cloudflarestorage.com",
    ]);
    expect(csp["script-src"]).toEqual(["'self'", "'unsafe-inline'", "https://www.youtube.com"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp).toHaveProperty("upgrade-insecure-requests");
  });
  it("uses the storage endpoint when one is set", () => {
    const csp = parse(contentSecurityPolicy({ ...production, R2_ENDPOINT: "https://abc123.eu.r2.cloudflarestorage.com/" }));
    expect(csp["media-src"]).toEqual(["'self'", "blob:", "https://abc123.eu.r2.cloudflarestorage.com"]);
  });
  it("loosens only what development needs", () => {
    const csp = parse(contentSecurityPolicy({ NODE_ENV: "development" }));
    expect(csp["script-src"]).toContain("'unsafe-eval'");
    expect(csp).not.toHaveProperty("upgrade-insecure-requests");
  });
  it("cannot be extended through the environment", () => {
    const csp = contentSecurityPolicy({ ...production, R2_ACCOUNT_ID: "x; script-src *" });
    expect(csp).not.toContain("script-src *");
  });
  it("keeps a referrer origin for YouTube", () => {
    const headers = securityHeaders(production);
    expect(headers.find((h) => h.key === "Referrer-Policy")?.value).toBe("strict-origin-when-cross-origin");
  });
});
