"use client";

import { LOW_CONFIDENCE } from "@/lib/volleyball";
import { TeamMark } from "./contact-label";
import { plural } from "@/lib/format";
import { needsReview } from "@/lib/volleyball";
import { useReport } from "./report-context";

export function NotesView() {
  const { match, teams, mode } = useReport();
  const notes = match.tactical_summary;
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-16">
      {notes ? (
        <article className="grid grid-cols-1 gap-8">
          <header className="grid gap-2">
            <h2 className="max-w-[46rem] text-xl leading-snug font-semibold sm:text-2xl">{notes.headline}</h2>
            <p className="text-sm text-muted">
              {mode === "sample"
                ? "Written by hand for this sample. Your notes are written by AI from the tagged contacts."
                : "Written by AI from the tagged contacts. Corrections made since then are not included."}
            </p>
          </header>
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
            <NoteList
              title={
                <>
                  What worked for <TeamMark team="team_a" teams={teams} className="ml-1" />
                </>
              }
              items={notes.team_a_strengths}
            />
            <NoteList
              title={
                <>
                  What worked for <TeamMark team="team_b" teams={teams} className="ml-1" />
                </>
              }
              items={notes.team_b_strengths}
            />
          </div>
          <NoteList title="To work on" items={notes.key_adjustments} />
          {notes.match_notes && (
            <p className="max-w-prose text-sm whitespace-pre-line text-muted">{notes.match_notes}</p>
          )}
        </article>
      ) : (
        <p className="py-6 text-sm text-muted">There are no notes for this match.</p>
      )}
      <Coverage />
    </div>
  );
}

function NoteList({ title, items }: { title: React.ReactNode; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 font-semibold">{title}</h3>
      <ul className="grid max-w-[46rem] gap-2.5">
        {items.map((item) => (
          <li key={item} className="border-t border-line pt-2.5 leading-relaxed">
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Coverage() {
  const { events, stats, showPlays, mode } = useReport();
  const { coverage } = stats;
  const toCheck = events.filter(needsReview).length;
  const rows: [string, string][] = [
    ["Contacts", coverage.event_count.toLocaleString("en-US")],
    ["Rallies", String(coverage.rally_count)],
    ["Rallies without a clear winner", String(coverage.undecided_rallies)],
    ...(mode === "shared" || coverage.average_confidence === null
      ? []
      : ([["Average AI confidence", `${Math.round(coverage.average_confidence * 100)}%`]] as [string, string][])),
    // A shared page is not told which contacts the owner checked.
    ...(mode === "shared" ? [] : ([["Checked or corrected", String(coverage.corrected_count)]] as [string, string][])),
  ];
  return (
    <aside className="rounded-lg border border-line bg-surface p-5 text-sm">
      <h2 className="mb-2 font-semibold">About these numbers</h2>
      <p className="text-muted">
        {mode === "sample"
          ? "The sample was tagged by hand. In your report, AI tags every contact from the video and can miss or misread plays."
          : "AI tagged every contact from the video. It can miss or misread plays, so treat all statistics as estimates."}
      </p>
      <dl className="mt-3">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 border-t border-line py-2">
            <dt className="text-muted">{label}</dt>
            <dd className="tnum font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {toCheck > 0 && (
        <button
          type="button"
          onClick={() => showPlays({ review: true })}
          className="mt-1 min-h-11 cursor-pointer text-left font-medium text-accent underline underline-offset-4"
        >
          Check {plural(toCheck, "contact")} below {LOW_CONFIDENCE * 100}% confidence
        </button>
      )}
    </aside>
  );
}
