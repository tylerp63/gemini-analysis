import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { hasSupabaseEnv, publicEnv } from "@/lib/env.public";

const PROTECTED = ["/matches", "/trends", "/settings"];
const AUTH_PAGES = ["/login", "/signup"];

const matches = (path: string, prefixes: string[]) =>
  prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

/** A same-site path to return to after signing in, or the fallback. Blocks redirects to other sites. */
export function safeNextPath(value: string | null | undefined, fallback = "/matches"): string {
  if (!value || !value.startsWith("/")) return fallback;
  try {
    const base = "http://internal.invalid";
    const url = new URL(value, base);
    if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

/**
 * Refreshes the session cookie and sends signed-out visitors to the login page. This is a convenience, not
 * the security boundary: pages and routes still check the user themselves.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const isProtected = matches(pathname, PROTECTED);

  const toLogin = () => {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  };

  if (!hasSupabaseEnv()) return isProtected ? toLogin() : NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const { supabaseUrl, supabasePublishableKey } = publicEnv();
  const supabase = createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    },
  });

  // Nothing may run between creating the client and this call, or sessions can drop at random.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims.sub);

  let redirect: NextResponse | null = null;
  if (isProtected && !signedIn) {
    redirect = toLogin();
  } else if (signedIn && matches(pathname, AUTH_PAGES)) {
    const next = safeNextPath(request.nextUrl.searchParams.get("next"));
    redirect = NextResponse.redirect(new URL(next, request.url));
  }
  if (!redirect) return response;

  // Carry refreshed or cleared session cookies, and their no-store headers, onto the redirect.
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  for (const name of ["cache-control", "expires", "pragma"]) {
    const value = response.headers.get(name);
    if (value) redirect.headers.set(name, value);
  }
  return redirect;
}
