/**
 * Content Security Policy and response headers.
 *
 * These are read when Next.js builds, so the public Supabase URL and R2 account id (or endpoint) must be present in the
 * build environment. Without an R2 account id the policy falls back to every R2 bucket host.
 *
 * Scripts allow 'unsafe-inline' because Next.js writes inline bootstrap scripts. A nonce would force every
 * marketing page to render per request.
 */
interface SecurityEnv {
  NODE_ENV?: string;
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  R2_ACCOUNT_ID?: string;
  R2_ENDPOINT?: string;
}

function origin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function r2Source(env: SecurityEnv): string {
  const endpoint = origin(env.R2_ENDPOINT);
  if (endpoint) return endpoint;
  const id = env.R2_ACCOUNT_ID;
  return `https://${id && /^[a-z0-9]+$/i.test(id) ? id : "*"}.r2.cloudflarestorage.com`;
}

export function contentSecurityPolicy(env: SecurityEnv): string {
  const isDev = env.NODE_ENV === "development";
  const supabase = origin(env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseSources = supabase ? [supabase, supabase.replace(/^http/, "ws")] : [];
  const r2 = r2Source(env);

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      ...(isDev ? ["'unsafe-eval'"] : []),
      "https://www.youtube.com",
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://i.ytimg.com"],
    "font-src": ["'self'"],
    "media-src": ["'self'", "blob:", r2],
    "connect-src": ["'self'", ...supabaseSources, r2, ...(isDev ? ["ws:"] : [])],
    "frame-src": ["https://www.youtube.com", "https://www.youtube-nocookie.com"],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'", "https://checkout.stripe.com", "https://billing.stripe.com"],
    "frame-ancestors": ["'none'"],
  };

  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (env.NEXT_PUBLIC_APP_URL?.startsWith("https://")) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function securityHeaders(env: SecurityEnv): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(env) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    // YouTube embeds need the origin as a referrer, so this cannot be "no-referrer". Paths, including
    // share tokens, are never sent to other origins.
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  ];
}
