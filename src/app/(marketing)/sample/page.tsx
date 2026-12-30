import type { Metadata } from "next";
import { Report } from "@/components/film/report";
import { sampleSetReport } from "@/components/film/sample";
import { LinkButton } from "@/components/ui";
import { TRIAL_WINDOW_SECONDS } from "@/config/plans";

export const metadata: Metadata = {
  title: "Sample match",
  description: "See what cost one player points, what worked and what to work on next, with every play to watch. No account needed.",
  alternates: { canonical: "/sample" },
};

export default function SamplePage() {
  return (
    <main id="main">
      <Report {...sampleSetReport} />
      <section aria-labelledby="own-match" className="border-t border-line bg-surface">
        <div className="page flex flex-wrap items-center justify-between gap-x-8 gap-y-4 py-10">
          <div className="grid gap-1">
            <h2 id="own-match" className="text-lg font-semibold">
              Know what to work on after your own match
            </h2>
            <p className="text-sm text-muted">
              Your first {TRIAL_WINDOW_SECONDS / 60} minutes of video are free. No card needed.
            </p>
          </div>
          <LinkButton href="/signup">Start free</LinkButton>
        </div>
      </section>
    </main>
  );
}
