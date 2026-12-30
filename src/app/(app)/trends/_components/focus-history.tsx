import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui";
import { formatDate, plural } from "@/lib/format";
import type { FocusEntry, FollowUp, SkillCounts, Verdict } from "@/lib/volleyball";
import { FOCUS_NAMES, TROUBLE_TITLES, VERDICT_TITLES } from "@/lib/volleyball/advice-text";

const TONES: Record<Verdict, BadgeTone> = { better: "accent", same: "neutral", worse: "warning", unclear: "neutral" };

const RECENT = 4;

/** What each match gave to work on, and how the focus before it went. Newest first. */
export function FocusHistory({ entries }: { entries: readonly FocusEntry[] }) {
  // Matches without a known player are listed under "Not counted" on this page.
  const shown = entries.filter((entry) => entry.state !== "no_player" && entry.state !== "not_found").reverse();
  if (shown.length === 0) return null;
  const older = shown.slice(RECENT);
  return (
    <section aria-labelledby="focus-history" className="mb-12">
      <h2 id="focus-history" className="text-xl font-semibold tracking-tight">
        What you worked on
      </h2>
      <p className="mt-1 text-sm text-muted">A match can set a focus. The next one shows how it went.</p>
      <Entries entries={shown.slice(0, RECENT)} />
      {older.length > 0 && (
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium group-open:border-b group-open:border-line">
            {plural(older.length, "earlier match", "earlier matches")}
            <ChevronDown aria-hidden="true" className="size-4 text-muted transition-transform group-open:rotate-180" />
          </summary>
          <Entries entries={older} />
        </details>
      )}
    </section>
  );
}

function Entries({ entries }: { entries: readonly FocusEntry[] }) {
  return (
    <ol className="border-line not-in-[details]:mt-3 not-in-[details]:border-t">
      {entries.map((entry) => (
        <li key={entry.match_id} className="grid gap-x-8 gap-y-3 border-b border-line py-4 md:grid-cols-[14rem_1fr_1fr]">
          <div className="min-w-0">
            <Link
              href={`/matches/${entry.match_id}`}
              className="flex items-center font-medium underline-offset-4 hover:underline max-md:min-h-11"
            >
              <span className="truncate">{entry.title ?? "Untitled match"}</span>
            </Link>
            <p className="text-sm text-muted">{formatDate(entry.date)}</p>
          </div>
          <div className="text-sm">
            <h3 className="text-muted">Focus after this match</h3>
            <p className="mt-0.5 font-medium">{focusOfEntry(entry)}</p>
          </div>
          {entry.followUp && <Before {...entry.followUp} />}
        </li>
      ))}
    </ol>
  );
}

/** How the focus of an earlier match went in this one. */
function Before({ last, now, verdict }: FollowUp) {
  return (
    <div className="text-sm">
      <h3 className="text-muted">The focus before: {FOCUS_NAMES[last.skill]}</h3>
      <p className="mt-1">
        <Badge tone={TONES[verdict]}>{VERDICT_TITLES[verdict]}</Badge>
      </p>
      <p className="mt-1 text-muted">
        {TROUBLE_TITLES[last.skill]}: {ratio(now)}, last time {ratio(last.counts)}.
      </p>
    </div>
  );
}

const ratio = ({ trouble, attempts }: SkillCounts) =>
  attempts === 0 ? "no clear plays" : `${trouble} of ${attempts}`;

function focusOfEntry(entry: FocusEntry): string {
  if (entry.skill) return sentence(FOCUS_NAMES[entry.skill]);
  if (entry.state === "waiting") return "Open the match and check your plays first";
  return entry.state === "too_few" ? "Too few plays to tell" : "No clear problem to work on";
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
