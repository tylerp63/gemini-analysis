import { z } from "zod";

/**
 * Server environment, validated one group at a time on first use, so `next build` and unrelated routes
 * work before every service is configured. Use `env.public.ts` in client components.
 */
if (typeof window !== "undefined" && process.env.NODE_ENV !== "test") {
  throw new Error("src/lib/env.ts must not be imported in the browser.");
}

const text = z.string().min(1);

function parse<T extends z.ZodRawShape>(shape: T): z.infer<z.ZodObject<T>> {
  const input = Object.fromEntries(
    Object.keys(shape).map((name) => [name, process.env[name] === "" ? undefined : process.env[name]]),
  );
  const result = z.object(shape).safeParse(input);
  if (result.success) return result.data;
  const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
  throw new Error(`Missing or invalid environment variables: ${names.join(", ")}`);
}

export type WorkerMode = "modal" | "mock";

export function workerMode(): WorkerMode {
  const { WORKER_MODE } = parse({ WORKER_MODE: z.enum(["modal", "mock"]).default("modal") });
  if (WORKER_MODE === "mock" && process.env.VERCEL_ENV === "production") {
    throw new Error("WORKER_MODE=mock is not allowed in production.");
  }
  return WORKER_MODE;
}

export function supabaseAdminEnv() {
  const env = parse({ NEXT_PUBLIC_SUPABASE_URL: z.url(), SUPABASE_SECRET_KEY: text });
  return { url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY };
}

export function assertStripeKeyAllowed(key: string | undefined): void {
  if (key && /^(sk|rk)_live_/.test(key) && process.env.ALLOW_LIVE_STRIPE !== "true") {
    throw new Error("Live Stripe keys are refused unless ALLOW_LIVE_STRIPE=true.");
  }
}

export function stripeEnv() {
  const env = parse({
    STRIPE_SECRET_KEY: text,
    STRIPE_WEBHOOK_SECRET: text,
    STRIPE_PRICE_PLAYER: text,
    STRIPE_PRICE_PLUS: text,
    STRIPE_PRICE_EXTRA: text,
  });
  assertStripeKeyAllowed(env.STRIPE_SECRET_KEY);
  return {
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    prices: {
      player: env.STRIPE_PRICE_PLAYER,
      plus: env.STRIPE_PRICE_PLUS,
      extra: env.STRIPE_PRICE_EXTRA,
    },
  };
}

export function r2Env() {
  const env = parse({
    R2_ACCOUNT_ID: text,
    R2_ACCESS_KEY_ID: text,
    R2_SECRET_ACCESS_KEY: text,
    R2_BUCKET: text,
    R2_ENDPOINT: z.url().optional(),
  });
  return {
    accountId: env.R2_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_BUCKET,
    endpoint: env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  };
}

/** `url` is null only in mock mode, where nothing is dispatched to Modal. */
export function workerEnv(): { mode: WorkerMode; url: string | null; sharedSecret: string } {
  const mode = workerMode();
  const env = parse({
    WORKER_URL: mode === "mock" ? z.url().optional() : z.url(),
    WORKER_SHARED_SECRET: z.string().min(32),
  });
  return { mode, url: env.WORKER_URL ?? null, sharedSecret: env.WORKER_SHARED_SECRET };
}

export function cronEnv() {
  return { secret: parse({ CRON_SECRET: z.string().min(16) }).CRON_SECRET };
}

/** Null when email is not configured. Email is optional. */
export function emailEnv(): { apiKey: string; from: string } | null {
  const env = parse({ RESEND_API_KEY: text.optional(), EMAIL_FROM: text.optional() });
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return null;
  return { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM };
}

/** Called once when the server starts. Stops unsafe configurations early. */
export function assertSafeStartup(): void {
  workerMode();
  assertStripeKeyAllowed(process.env.STRIPE_SECRET_KEY);
}
