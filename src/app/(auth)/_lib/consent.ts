import "server-only";

import { cookies } from "next/headers";
import { site } from "@/config/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Carries "this person passed the age question and accepted the terms" across a Google sign-in, which returns
 * no such data. It holds the terms version only, never a date of birth or anything about the person.
 */
const COOKIE = "spf_consent";
const MAX_AGE_SECONDS = 15 * 60;

export async function rememberConsent(): Promise<void> {
  (await cookies()).set(COOKIE, site.termsVersion, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function forgetConsent(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

async function hasConsent(): Promise<boolean> {
  return (await cookies()).get(COOKIE)?.value === site.termsVersion;
}

export type Onboarding = "done" | "needed" | "missing";

/** Whether the account has a recorded age confirmation and terms acceptance. */
export async function onboardingState(userId: string): Promise<Onboarding> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("age_confirmed_at,terms_accepted_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return "missing";
  return data.age_confirmed_at && data.terms_accepted_at ? "done" : "needed";
}

/** Records both, once. Call it only after the server has checked the age. */
export async function recordConsent(userId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("profiles")
    .update({ age_confirmed_at: now, terms_accepted_at: now, terms_version: site.termsVersion })
    .eq("id", userId)
    .select("id");
  if (error) throw error;
  return data.length === 1;
}

/**
 * Where a new session goes: into the app when age and terms are on record, or can be recorded from an answer
 * given minutes ago, and otherwise to the page that asks. Ends the session of a deleted account.
 */
export async function destinationAfterSignIn(userId: string, next: string): Promise<string> {
  let state = await onboardingState(userId);
  if (state === "missing") {
    await (await createClient()).auth.signOut({ scope: "local" });
    return "/login?error=gone";
  }
  if (state === "needed" && (await hasConsent()) && (await recordConsent(userId))) state = "done";
  await forgetConsent();
  return state === "done" ? next : `/welcome?next=${encodeURIComponent(next)}`;
}
