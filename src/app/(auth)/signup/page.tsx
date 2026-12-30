import type { Metadata } from "next";
import { googleAuthEnabled } from "@/lib/env.public";
import { safeNextPath } from "@/lib/supabase/proxy";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = {
  title: "Create an account",
  description: "Create an account and analyze up to 10 minutes of your own match for free.",
};

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const { next } = await searchParams;
  return (
    <SignupForm
      next={safeNextPath(typeof next === "string" ? next : null)}
      google={googleAuthEnabled()}
    />
  );
}
