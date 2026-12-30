"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { site } from "@/config/site";
import type { SignupMetadata } from "@/lib/contracts";
import { logError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeNextPath } from "@/lib/supabase/proxy";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { type BirthDate, checkAge } from "./age";
import {
  destinationAfterSignIn,
  forgetConsent,
  onboardingState,
  recordConsent,
  rememberConsent,
} from "./consent";

const birthDateSchema = z.strictObject({ year: z.int(), month: z.int(), day: z.int() });

export type BirthDateResult = { status: "ok" | "under_age" | "invalid" | "error" };
export type AcceptResult =
  | { status: "ok"; metadata: SignupMetadata }
  | { status: "under_age" | "invalid" | "gone" | "error" };

const verdict = (input: unknown) => {
  const parsed = birthDateSchema.safeParse(input);
  return parsed.success ? checkAge(parsed.data) : "invalid";
};

async function endSession(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
}

/**
 * Checks the date of birth and forgets it. If someone under age got this far through Google, the sign-in that
 * Google created is deleted, so no account and no data remain.
 */
export async function submitBirthDate(input: BirthDate): Promise<BirthDateResult> {
  let removed = false;
  try {
    const status = verdict(input);
    if (status === "under_age") {
      await forgetConsent();
      const user = await getSessionUser();
      if (user && (await onboardingState(user.id)) === "needed") {
        const { error } = await createAdminClient().auth.admin.deleteUser(user.id);
        if (error) throw error;
        await endSession();
        removed = true;
      }
    }
    if (!removed) return { status };
  } catch (error) {
    logError("auth.birth_date", error);
    return { status: "error" };
  }
  // The page they were on needs a session, which is gone now.
  redirect("/not-eligible");
}

/**
 * Called when the terms are accepted, with the same date of birth, because the browser's own "passed" flag
 * cannot be trusted. Someone already signed in is recorded now. Otherwise a short cookie carries it through
 * the sign-in, and the returned metadata goes with an email signup.
 */
export async function acceptTerms(input: BirthDate): Promise<AcceptResult> {
  try {
    const status = verdict(input);
    if (status !== "ok") return { status };
    const user = await getSessionUser();
    if (user) {
      if (!(await recordConsent(user.id))) {
        await endSession();
        return { status: "gone" };
      }
    } else {
      await rememberConsent();
    }
    return { status: "ok", metadata: { age_confirmed: true, terms_version: site.termsVersion } };
  } catch (error) {
    logError("auth.accept_terms", error);
    return { status: "error" };
  }
}

/** The login page calls this first, so one person's answer is never used for the next person's account. */
export async function startLogin(): Promise<void> {
  await forgetConsent();
}

const EMAIL_LINK_TYPES = ["email", "signup", "magiclink"] as const;
const confirmSchema = z.object({
  token_hash: z.string().min(1).max(512),
  type: z.enum(EMAIL_LINK_TYPES),
});

/** Uses the token from an email link. It runs on a button press, so mail scanners cannot use the link up. */
export async function confirmEmailLink(form: FormData): Promise<void> {
  const next = safeNextPath(form.get("next")?.toString());
  const parsed = confirmSchema.safeParse({
    token_hash: form.get("token_hash"),
    type: form.get("type"),
  });
  let target = `/login?error=link&next=${encodeURIComponent(next)}`;
  if (parsed.success) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp(parsed.data);
    if (!error && data.user) target = await destinationAfterSignIn(data.user.id, next);
  }
  redirect(target);
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/");
}
