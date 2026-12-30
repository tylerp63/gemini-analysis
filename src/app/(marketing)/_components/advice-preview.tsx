import Link from "next/link";
import type { ReactNode } from "react";
import { advisePlayer, computeMatchStats, sampleSetEvents, scoreEvents } from "@/lib/volleyball";
import { costText, FOCUS_NAMES, workedText } from "@/lib/volleyball/advice-text";
import { drillFor } from "@/lib/volleyball/drills";

/** The sample player's advice, from the same rules as a real report. */
export function AdvicePreview() {
  const { cost, worked, focus } = advisePlayer(scoreEvents(sampleSetEvents), computeMatchStats(sampleSetEvents).rallies, {
    team: "team_a",
    key: "#12",
  });
  if (!cost || !worked || !focus) return null;
  const lost = costText(cost);
  const good = workedText(worked);
  const drill = drillFor(focus);
  return (
    <figure className="rounded-lg border border-line bg-surface">
      <div className="grid lg:grid-cols-3">
        <Part label="What came up most in lost points" title={lost.title}>
          {lost.body.slice(0, 2).join(" ")}
        </Part>
        <Part label="What worked" title={good.title}>
          {good.body[0]} {good.body.at(-1)}
        </Part>
        <Part label="What to work on next" title={sentence(FOCUS_NAMES[focus.skill])}>
          Drill: {drill.title}. {drill.steps[1]}
        </Part>
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-line px-5 py-3 text-xs text-muted sm:px-6">
        <span>Advice for #12 in our sample set. The rallies are invented and were tagged by hand.</span>
        <Link href="/sample" className="flex min-h-11 items-center text-sm font-medium text-ink underline underline-offset-4 sm:min-h-8">
          Watch these plays
        </Link>
      </figcaption>
    </figure>
  );
}

function Part({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <section className="border-line p-5 not-first:border-t sm:p-6 lg:not-first:border-t-0 lg:not-first:border-l">
      <h2 className="grid gap-1.5">
        <span className="text-sm font-medium text-muted">{label}</span>{" "}
        <span className="text-xl leading-tight font-semibold">{title}</span>
      </h2>
      <p className="mt-3 text-pretty text-muted">{children}</p>
    </section>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
