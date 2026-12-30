import type { Metadata } from "next";
import { googleAuthEnabled } from "@/lib/env.public";
import { safeNextPath } from "@/lib/supabase/proxy";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in", robots: { index: false } };

const NOTICES: Record<string, string> = {
  link: "That link has expired, was already used, or was opened in a different browser. Ask for a new code below.",
  cancelled: "The Google sign-in was cancelled.",
  gone: "That account no longer exists. You can create a new one.",
  unavailable: "Signing in is not available right now. Try again in a few minutes.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error } = await searchParams;
  return (
    <LoginForm
      next={safeNextPath(typeof next === "string" ? next : null)}
      google={googleAuthEnabled()}
      notice={typeof error === "string" ? (NOTICES[error] ?? null) : null}
    />
  );
}
