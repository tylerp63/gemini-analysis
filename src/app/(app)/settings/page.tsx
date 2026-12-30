import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { isPlanRenewing } from "@/app/(app)/_lib/renewal";
import { requireAppUser } from "@/app/(app)/_lib/session";
import { limits } from "@/config/plans";
import { upgradeCredits } from "@/lib/billing/constants";
import { getCreditBalance } from "@/lib/credits";
import { createClient } from "@/lib/supabase/server";
import { BillingSection } from "./billing-section";
import { type CheckoutReturn, readCheckoutReturn } from "./checkout-return";
import { DeleteAccount } from "./delete-account";
import { formatDate } from "@/lib/format";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Settings", robots: { index: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireAppUser();
  const [settings, params] = await Promise.all([loadSettings(user.id), searchParams]);
  const checkout = readCheckoutReturn(params);

  return (
    <main id="main" className="page py-8 sm:py-10">
      <div className="max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Settings</h1>

        <Section id="profile" title="Profile">
          <ProfileForm
            userId={user.id}
            email={user.email}
            displayName={settings.profile.display_name ?? ""}
            emailReports={settings.profile.email_reports}
          />
        </Section>

        <Section id="billing" title="Billing">
          <BillingSection
            subscription={settings.subscription}
            balance={settings.balance}
            renewing={settings.renewing}
            upgradeAdds={settings.upgradeAdds}
            hasCustomer={settings.profile.stripe_customer_id !== null}
            checkout={checkout}
            arrived={await hasArrived(checkout, settings, user.id)}
          />
        </Section>

        <Section id="data" title="Your data">
          <dl className="grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">Matches</dt>
            <dd>
              <span className="tnum">{settings.matchCount}</span>{" "}
              <Link href="/matches" className="ml-2 underline underline-offset-4">
                View matches
              </Link>
            </dd>
            <dt className="text-muted">Stored videos</dt>
            <dd>
              <span className="tnum">{settings.videoCount}</span>
              {settings.nextVideoExpiry && `. The next one is deleted on ${formatDate(settings.nextVideoExpiry)}.`}
            </dd>
          </dl>
          <p className="mt-4 max-w-prose text-sm text-muted">
            Uploaded video is deleted {limits.retention.videoDays} days after its analysis. Reports stay until
            you delete them, and you can export any report as CSV. The{" "}
            <Link href="/privacy" className="text-ink underline underline-offset-4">
              privacy page
            </Link>{" "}
            says what we store and why.
          </p>
        </Section>

        <Section id="delete" title="Delete account">
          <DeleteAccount />
        </Section>
      </div>
    </main>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-8 border-t border-line pt-6">
      <h2 id={`${id}-title`} className="mb-4 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

async function loadSettings(userId: string) {
  const supabase = await createClient();
  const [profile, subscription, balance, matches, videos] = await Promise.all([
    supabase
      .from("profiles")
      .select("display_name,email_reports,stripe_customer_id")
      .eq("id", userId)
      .single(),
    supabase
      .from("subscriptions")
      .select("plan,status,current_period_start,current_period_end,cancel_at_period_end")
      .eq("user_id", userId)
      .maybeSingle(),
    getCreditBalance(userId, supabase),
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("user_id", userId),
    supabase
      .from("matches")
      .select("video_expires_at", { count: "exact" })
      .eq("user_id", userId)
      .eq("source_type", "upload")
      .is("video_deleted_at", null)
      .or("source_key.not.is.null,playback_key.not.is.null")
      .order("video_expires_at", { ascending: true, nullsFirst: false })
      .limit(1),
  ]);
  for (const result of [profile, subscription, matches, videos]) if (result.error) throw result.error;
  const { plan, current_period_start: start, current_period_end: end } = subscription.data ?? {};
  return {
    profile: profile.data!,
    upgradeAdds: plan === "player" && start && end ? upgradeCredits(start, end, Date.now()) : null,
    subscription: subscription.data,
    balance,
    renewing: balance.total === 0 && (await isPlanRenewing(supabase, userId)),
    matchCount: matches.count ?? 0,
    videoCount: videos.count ?? 0,
    nextVideoExpiry: videos.data?.[0]?.video_expires_at ?? null,
  };
}

/** Whether the webhook has already delivered what was just bought. */
async function hasArrived(
  checkout: CheckoutReturn | null,
  settings: Awaited<ReturnType<typeof loadSettings>>,
  userId: string,
): Promise<boolean> {
  if (checkout?.kind !== "paid") return true;
  const supabase = await createClient();
  const grants = supabase.from("credit_grants").select("id").eq("user_id", userId).limit(1);
  const { data, error } = await (checkout.item === "extra"
    ? grants.eq("source_ref", checkout.sessionId ?? "")
    : grants.eq("kind", "monthly").gt("expires_at", new Date().toISOString()));
  if (error) throw error;
  if (data.length === 0) return false;
  return checkout.item === "extra" || settings.subscription?.plan === checkout.item;
}
