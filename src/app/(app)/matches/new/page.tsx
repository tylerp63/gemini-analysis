import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isPlanRenewing } from "@/app/(app)/_lib/renewal";
import { requireAppUser } from "@/app/(app)/_lib/session";
import type { MatchRow } from "@/lib/contracts";
import { getCreditBalance } from "@/lib/credits";
import { getMatchReport } from "@/lib/matches";
import { createClient } from "@/lib/supabase/server";
import { NewMatch } from "./_components/new-match";
import type { OpenDraft } from "./_components/unfinished";

export const metadata: Metadata = { title: "New match" };

function openDraft(match: MatchRow): OpenDraft {
  return {
    id: match.id,
    title: match.title,
    sourceType: match.source_type,
    ready:
      match.source_type === "youtube" ||
      Boolean(match.source_key && match.source_bytes && !match.upload_id),
    isTrial: match.is_trial,
    windowSeconds: match.window_end - match.window_start,
  };
}

export default async function NewMatchPage({ searchParams }: PageProps<"/matches/new">) {
  const user = await requireAppUser();
  const { resume } = await searchParams;
  const [balance, report] = await Promise.all([
    getCreditBalance(user.id),
    typeof resume === "string" ? getMatchReport(user.id, resume) : null,
  ]);
  const match = report?.match;
  // Anything already analyzed, running or failed has its own page.
  if (match && match.status !== "draft" && match.status !== "uploading") {
    redirect(`/matches/${match.id}`);
  }
  const renewing = balance.total === 0 && (await isPlanRenewing(await createClient(), user.id));
  return (
    <main id="main" className="page py-8 sm:py-12">
      <NewMatch
        userId={user.id}
        balance={{ credits: balance.total, trialAvailable: balance.trialAvailable, renewing }}
        open={match ? openDraft(match) : null}
      />
    </main>
  );
}
