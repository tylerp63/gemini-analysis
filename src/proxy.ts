import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Everything except static files, share pages, and server-to-server routes. Those carry no session, and
     * webhook bodies must reach their handler untouched.
     */
    "/((?!_next/static|_next/image|sample/|s/|api/stripe/webhook|api/worker/|api/cron/|api/health|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|mp4|txt|xml|webmanifest)$).*)",
  ],
};
