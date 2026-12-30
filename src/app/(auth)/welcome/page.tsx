import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/supabase/proxy";
import { getSessionUser } from "@/lib/supabase/server";
import { onboardingState } from "../_lib/consent";
import { WelcomeForm } from "./welcome-form";

export const metadata: Metadata = { title: "Finish your account", robots: { index: false } };

export default async function WelcomePage({ searchParams }: PageProps<"/welcome">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if ((await onboardingState(user.id)) === "done") redirect(next);
  return <WelcomeForm next={next} />;
}
