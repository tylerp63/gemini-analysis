import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, LinkButton } from "@/components/ui";
import { TRIAL_WINDOW_SECONDS } from "@/config/plans";
import { type CreditBalance, getCreditBalance } from "@/lib/credits";
import { listMatches } from "@/lib/matches";
import { requireAppUser } from "../_lib/session";
import { MatchRows } from "./_components/match-rows";

export const metadata: Metadata = { title: "Matches" };

const PAGE_SIZE = 30;

function balanceText({ total, trialAvailable }: CreditBalance): string {
  const free = `1 free analysis of up to ${TRIAL_WINDOW_SECONDS / 60} minutes`;
  if (total > 0) {
    return `${total} match credit${total === 1 ? "" : "s"} left${trialAvailable ? `, and ${free}` : ""}`;
  }
  return trialAvailable ? `${free} left` : "No match credits left";
}

export default async function MatchesPage({ searchParams }: PageProps<"/matches">) {
  const user = await requireAppUser();
  const { before } = await searchParams;
  const cursor = typeof before === "string" ? before : null;
  const [{ matches, next }, balance] = await Promise.all([
    listMatches(user.id, { limit: PAGE_SIZE, before: cursor }),
    getCreditBalance(user.id),
  ]);

  return (
    <main id="main" className="page py-8 sm:py-12">
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 sm:mb-8">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Matches</h1>
        <p className="text-sm text-muted">
          {balanceText(balance)}.{" "}
          <Link href="/settings#billing" className="text-ink underline underline-offset-4">
            {balance.total > 0 ? "Billing" : "Get more"}
          </Link>
        </p>
      </div>

      {matches.length > 0 ? (
        <MatchRows matches={matches} />
      ) : (
        <div className="border-y border-line">
          <EmptyState
            title={cursor ? "No older matches" : "Add your first match"}
            description={
              cursor
                ? undefined
                : "Paste a YouTube link or upload a video. The report shows up here when it is ready."
            }
            action={
              cursor ? (
                <LinkButton href="/matches" variant="secondary">
                  Back to the newest
                </LinkButton>
              ) : (
                <span className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
                  <LinkButton href="/matches/new">New match</LinkButton>
                  <Link href="/sample" className="py-3 text-sm font-medium underline underline-offset-4">
                    See a sample report
                  </Link>
                </span>
              )
            }
          />
        </div>
      )}

      {(cursor || next) && matches.length > 0 && (
        <nav aria-label="Pages" className="mt-6 flex justify-between gap-4">
          {cursor ? (
            <LinkButton href="/matches" variant="secondary">
              Newest
            </LinkButton>
          ) : (
            <span />
          )}
          {next && (
            <LinkButton href={`/matches?before=${encodeURIComponent(next)}`} variant="secondary">
              Older matches
            </LinkButton>
          )}
        </nav>
      )}
    </main>
  );
}
