import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdminEnv } from "@/lib/env";
import type { Database } from "./database";

export type AdminClient = SupabaseClient<Database>;

let client: AdminClient | undefined;

/**
 * Supabase with the secret key. It bypasses row level security, so check ownership before every use. It holds
 * no user session, so one instance can serve all requests.
 */
export function createAdminClient(): AdminClient {
  if (!client) {
    const { url, secretKey } = supabaseAdminEnv();
    client = createClient<Database>(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}
