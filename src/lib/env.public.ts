import { z } from "zod";

/** Values safe for the browser. Each variable is named in full so Next.js can inline it. */
const publicSchema = z.object({
  appUrl: z.url().default("http://localhost:3000"),
  supabaseUrl: z.url(),
  supabasePublishableKey: z.string().min(1),
  googleAuthEnabled: z.stringbool().default(false),
});

export type PublicEnv = z.infer<typeof publicSchema>;

const blank = (value: string | undefined) => (value === "" ? undefined : value);

function readRaw() {
  return {
    appUrl: blank(process.env.NEXT_PUBLIC_APP_URL),
    supabaseUrl: blank(process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabasePublishableKey: blank(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    googleAuthEnabled: blank(process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED),
  };
}

const NAMES: Record<keyof PublicEnv, string> = {
  appUrl: "NEXT_PUBLIC_APP_URL",
  supabaseUrl: "NEXT_PUBLIC_SUPABASE_URL",
  supabasePublishableKey: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  googleAuthEnabled: "NEXT_PUBLIC_GOOGLE_AUTH_ENABLED",
};

/** Throws when a public variable is missing or invalid. Names the variable, never its value. */
export function publicEnv(): PublicEnv {
  const result = publicSchema.safeParse(readRaw());
  if (result.success) return result.data;
  const names = [
    ...new Set(result.error.issues.map((issue) => NAMES[issue.path[0] as keyof PublicEnv])),
  ];
  throw new Error(`Missing or invalid environment variables: ${names.join(", ")}`);
}

/** True when Supabase is configured. Lets public pages render before setup is finished. */
export function hasSupabaseEnv(): boolean {
  const raw = readRaw();
  return Boolean(raw.supabaseUrl && raw.supabasePublishableKey);
}

export function appUrl(): string {
  return (blank(process.env.NEXT_PUBLIC_APP_URL) ?? "http://localhost:3000").replace(/\/+$/, "");
}

export function googleAuthEnabled(): boolean {
  return blank(process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED)?.toLowerCase() === "true";
}
