import { createClient } from "@/lib/supabase/client";

/** Where Google and the email link send people back to. */
export function callbackUrl(next: string): string {
  const url = new URL("/auth/callback", window.location.origin);
  url.searchParams.set("next", next);
  return url.toString();
}

const CONNECTION = "We could not reach the sign-in service. Check your connection and try again.";

export function authErrorMessage(error: { code?: string; status?: number } | null): string {
  switch (error?.code) {
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Too many tries in a short time. Wait a minute and try again.";
    case "otp_expired":
      return "That code is wrong or has expired. Check it, or send a new one.";
    case "email_address_invalid":
    case "validation_failed":
      return "Enter a valid email address.";
    case "email_address_not_authorized":
    case "signup_disabled":
    case "email_provider_disabled":
      return "New sign-ups are closed right now.";
    default:
      return error?.status ? "Something went wrong on our side. Try again." : CONNECTION;
  }
}

/**
 * Sends the email with a code and a link. Without `createAccount`, the page gives the same answer for an
 * unknown address as for a known one. Supabase's own public endpoint still tells them apart.
 */
export async function sendEmailCode(
  email: string,
  next: string,
  { createAccount }: { createAccount: boolean },
): Promise<string | null> {
  try {
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: createAccount,
        emailRedirectTo: callbackUrl(next),
      },
    });
    if (!error) return null;
    if (!createAccount && ["otp_disabled", "user_not_found"].includes(error.code ?? "")) return null;
    return authErrorMessage(error);
  } catch {
    return CONNECTION;
  }
}

/** Checks a typed code. On success the session is in place and the callback finishes the job. */
export async function verifyEmailCode(email: string, token: string): Promise<string | null> {
  try {
    const { error } = await createClient().auth.verifyOtp({ email, token, type: "email" });
    return error ? authErrorMessage(error) : null;
  } catch {
    return CONNECTION;
  }
}

/** Leaves the page for Google. Returns a message only when that failed. */
export async function goToGoogle(next: string): Promise<string | null> {
  try {
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callbackUrl(next), queryParams: { prompt: "select_account" } },
    });
    return error ? authErrorMessage(error) : null;
  } catch {
    return CONNECTION;
  }
}
