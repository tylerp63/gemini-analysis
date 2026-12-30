import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui";
import { formatDate } from "@/lib/format";
import type { FocusEntry, Verdict } from "@/lib/volleyball";
import { countsText, FOCUS_NAMES, VERDICT_TITLES } from "@/lib/volleyball/advice-text";

const TONES: Record<Verdict, BadgeTone> = { better: "accent", same: "neutral", worse: "warning", unclear: "neutral" };

/** What each match gave to work on, and how the focus before it went. Newest first. */
export function FocusHistory({ entries }: { entries: readonly FocusEntry[] }) {
  // Matches without a known player are listed under "Not counted" on this page.
  const shown = entries.filter((entry) => entry.state === "ready" || entry.state === "too_few").reverse();
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="focus-history" className="mb-12">
      <h2 id="focus-history" className="text-xl font-semibold tracking-tight">
        What you worked on
      </h2>
      <p className="mt-1 text-sm text-muted">Each match sets a focus. The next one shows how it went.</p>
      <ol className="mt-3 border-t border-line">
        {shown.map((entry) => (
          <li key={entry.match_id} className="grid gap-x-8 gap-y-3 border-b border-line py-4 md:grid-cols-[14rem_1fr_1fr]">
            <div className="min-w-0">
              <Link
                href={`/matches/${entry.match_id}`}
                className="block truncate font-medium underline-offset-4 hover:underline max-md:py-1"
              >
                {entry.title ?? "Untitled match"}
              </Link>
              <p className="text-sm text-muted">{formatDate(entry.date)}</p>
            </div>
            <div className="text-sm">
              <h3 className="text-muted">Focus after this match</h3>
              <p className="mt-0.5 font-medium">{focusOfEntry(entry)}</p>
              {entry.skill && entry.counts && <p className="text-muted">{sentence(countsText(entry.skill, entry.counts))}.</p>}
            </div>
            {entry.followUp && (
              <div className="text-sm">
                <h3 className="text-muted">The focus before: {FOCUS_NAMES[entry.followUp.last.skill]}</h3>
                <p className="mt-1">
                  <Badge tone={TONES[entry.followUp.verdict]}>{VERDICT_TITLES[entry.followUp.verdict]}</Badge>
                </p>
                <p className="mt-1 text-muted">
                  {sentence(countsText(entry.followUp.last.skill, entry.followUp.now))}, before that{" "}
                  {countsText(entry.followUp.last.skill, entry.followUp.last.counts)}.
                </p>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function focusOfEntry(entry: FocusEntry): string {
  if (entry.skill) return sentence(FOCUS_NAMES[entry.skill]);
  return entry.state === "too_few" ? "Too few plays to tell" : "No clear problem to work on";
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
