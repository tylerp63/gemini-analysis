import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";
import { onboardingState } from "@/app/(auth)/_lib/consent";
import { getSessionUser, type SessionUser } from "@/lib/supabase/server";

/**
 * The signed-in user, once age and terms are on record. Every page under `(app)` must call this itself: a
 * layout does not run again when someone moves between pages. The result is shared within one render.
 */
export const requireAppUser = cache(async (): Promise<SessionUser> => {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if ((await onboardingState(user.id)) !== "done") redirect("/welcome");
  return user;
});
