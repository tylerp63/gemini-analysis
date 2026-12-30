import { type NextRequest, NextResponse } from "next/server";
import { destinationAfterSignIn } from "@/app/(auth)/_lib/consent";
import { hasSupabaseEnv } from "@/lib/env.public";
import { logError } from "@/lib/http";
import { safeNextPath } from "@/lib/supabase/proxy";
import { createClient } from "@/lib/supabase/server";

/**
 * Every sign-in ends here: Google, email links and typed codes. It starts the session if needed, then makes
 * sure age and terms are on record before letting anyone into the app.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const next = safeNextPath(params.get("next"));

  const go = (path: string, query: Record<string, string> = {}) => {
    const url = new URL(path, request.url);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const response = NextResponse.redirect(url);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  if (!hasSupabaseEnv()) return go("/login", { error: "unavailable", next });
  if (params.has("error")) {
    const cancelled = params.get("error") === "access_denied" && !params.has("error_code");
    return go("/login", { error: cancelled ? "cancelled" : "link", next });
  }

  const tokenHash = params.get("token_hash");
  if (tokenHash) {
    return go("/auth/confirm", { token_hash: tokenHash, type: params.get("type") ?? "email", next });
  }

  try {
    const supabase = await createClient();
    const code = params.get("code");
    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) return go("/login", { error: "link", next });
    }
    const { data } = await supabase.auth.getClaims();
    const userId = data?.claims.sub;
    if (!userId) return go("/login", { error: "link", next });

    return go(await destinationAfterSignIn(userId, next));
  } catch (error) {
    logError("auth.callback", error);
    return go("/login", { error: "unavailable", next });
  }
}
