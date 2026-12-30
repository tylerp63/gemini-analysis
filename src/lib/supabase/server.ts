import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";
import { hasSupabaseEnv, publicEnv } from "@/lib/env.public";
import type { Database } from "./database";

/**
 * Supabase on the server, acting as the signed-in user, with row level security. Create one per request;
 * never keep it in a module variable.
 */
export async function createClient() {
  const cookieStore = await cookies();
  const { supabaseUrl, supabasePublishableKey } = publicEnv();
  return createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot write cookies. src/proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

export interface SessionUser {
  id: string;
  email: string | null;
}

/** The signed-in user from verified token claims, or null. Cached for the length of one render. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  if (!hasSupabaseEnv()) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims.sub || data.claims.is_anonymous) return null;
  return { id: data.claims.sub, email: data.claims.email ?? null };
});
