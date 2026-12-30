import { afterEach, describe, expect, it, vi } from "vitest";
import { assertSafeStartup, cronEnv, emailEnv, stripeEnv, workerEnv, workerMode } from "./env";
import { hasSupabaseEnv, publicEnv } from "./env.public";

const SECRET = "x".repeat(32);
const stub = (values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
};
const stripe = {
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_PRICE_PLAYER: "price_a",
  STRIPE_PRICE_PLUS: "price_b",
  STRIPE_PRICE_EXTRA: "price_c",
};

afterEach(() => vi.unstubAllEnvs());

describe("worker mode", () => {
  it("refuses mock mode in production, at startup too", () => {
    stub({ WORKER_MODE: "mock", VERCEL_ENV: "production" });
    expect(() => workerMode()).toThrow(/not allowed/);
    expect(() => assertSafeStartup()).toThrow(/not allowed/);
  });
  it("allows mock mode elsewhere, without a worker address", () => {
    stub({ WORKER_MODE: "mock", VERCEL_ENV: "preview", WORKER_SHARED_SECRET: SECRET, WORKER_URL: "" });
    expect(workerEnv()).toEqual({ mode: "mock", url: null, sharedSecret: SECRET });
  });
  it("needs an address in modal mode, which is the default", () => {
    stub({ WORKER_MODE: "", WORKER_SHARED_SECRET: SECRET, WORKER_URL: "" });
    expect(() => workerEnv()).toThrow(/WORKER_URL/);
  });
});

describe("stripe", () => {
  it.each(["sk_live_abc", "rk_live_abc"])("refuses %s unless allowed", (key) => {
    stub({ ...stripe, STRIPE_SECRET_KEY: key, ALLOW_LIVE_STRIPE: "" });
    expect(() => stripeEnv()).toThrow(/refused/);
    expect(() => assertSafeStartup()).toThrow(/refused/);
    stub({ ALLOW_LIVE_STRIPE: "true" });
    expect(stripeEnv().secretKey).toBe(key);
  });
});

it("names missing variables without printing values", () => {
  stub({ CRON_SECRET: "tooshort" });
  expect(() => cronEnv()).toThrow(/^Missing or invalid environment variables: CRON_SECRET$/);
});

it("treats email as optional", () => {
  stub({ RESEND_API_KEY: "", EMAIL_FROM: "" });
  expect(emailEnv()).toBeNull();
});

it("reads public values and reports missing ones by name", () => {
  stub({
    NEXT_PUBLIC_SUPABASE_URL: "",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
    NEXT_PUBLIC_GOOGLE_AUTH_ENABLED: "true",
  });
  expect(hasSupabaseEnv()).toBe(false);
  expect(() => publicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  stub({ NEXT_PUBLIC_SUPABASE_URL: "https://a.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k" });
  expect(publicEnv()).toMatchObject({ googleAuthEnabled: true });
});
