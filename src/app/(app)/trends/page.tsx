import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, LinkButton } from "@/components/ui";
import { getTrends } from "@/lib/matches";
import type { SeasonTrends, TrendSkipReason } from "@/lib/volleyball";
import { requireAppUser } from "../_lib/session";
import { FocusHistory } from "./_components/focus-history";
import { Season } from "./_components/season";

export const metadata: Metadata = { title: "Trends" };

const REASONS: Record<TrendSkipReason, string> = {
  no_player_chosen: "Choose your team and jersey number",
  player_not_found: "Your jersey number is not in the report",
  no_stats: "No statistics yet",
};

export default async function TrendsPage() {
  const user = await requireAppUser();
  const { points, skipped, focus } = await getTrends(user.id);

  return (
    <main id="main" className="page py-8 sm:py-12">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Trends</h1>
        <p className="mt-2 text-muted">
          What you worked on and your own numbers from every match. They are AI estimates, plus your corrections.
        </p>
      </div>
      {points.length > 0 ? (
        <>
          <FocusHistory entries={focus} />
          <Season points={points} />
        </>
      ) : (
        <div className="border-y border-line">
          <EmptyState
            title={skipped.length > 0 ? "We do not know which player you are" : "Nothing to compare yet"}
            description={
              skipped.length > 0
                ? "Open a match below and set your team and jersey number. It is then counted here."
                : "After your first analyzed match, your hitting, passing and points show up here."
            }
            action={
              skipped.length === 0 && <LinkButton href="/matches/new">New match</LinkButton>
            }
          />
        </div>
      )}
      {skipped.length > 0 && <Skipped items={skipped} />}
    </main>
  );
}

function Skipped({ items }: { items: SeasonTrends["skipped"] }) {
  return (
    <section className="mt-12">
      <h2 className="text-xl font-semibold tracking-tight">Not counted</h2>
      <ul className="mt-2 border-t border-line">
        {items.map((item) => (
          <li key={item.match_id} className="border-b border-line text-sm">
            <Link
              href={`/matches/${item.match_id}`}
              className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 hover:bg-surface sm:px-2"
            >
              <span className="min-w-0 truncate font-medium">{item.title ?? "Untitled match"}</span>
              <span className="text-muted">{REASONS[item.reason]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
