"use client";

import { ChevronDown, CircleAlert, Play } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui";
import { plural } from "@/lib/format";
import {
  aiVersion,
  formatTimestamp,
  isChecked,
  needsReview,
  type PlayerAdvice,
  playerKey,
  type ScoredEvent,
  type TeamId,
} from "@/lib/volleyball";
import { contactText } from "./contact-label";
import { focusIfLost } from "./focus";
import { isUnsaved } from "./model/edits";
import { useReport } from "./report-context";

const SHOWN = 5;

/**
 * The plays behind the advice, for the owner to confirm, reject or correct. A checked play leaves the list for the one
 * below it, where it can be taken back at any time.
 */
export function PlayCheck({ advice, me }: { advice: PlayerAdvice; me: { team: TeamId; key: string } }) {
  const { events } = useReport();
  const byId = useMemo(() => new Map(events.map((event) => [event.id, event])), [events]);
  const waiting = advice.toCheck.flatMap((id) => byId.get(id) ?? []);
  const checked = useMemo(() => events.filter((event) => isCheckedPlayOf(event, me)), [events, me]);
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useRef(false);

  // An answer can take the whole list away, and a corrected play takes along the button that opened its form.
  useEffect(() => {
    if (!answered.current) return;
    answered.current = false;
    focusIfLost("check-title", "advice-title");
  }, [advice.toCheck]);

  if (waiting.length === 0 && checked.length === 0) return null;
  const shown = waiting.slice(0, SHOWN);
  const proven = advice.cost?.contacts.every((id) => isChecked(byId.get(id)!));
  const [title, note] =
    waiting.length > 0
      ? ["Quick check: was this you?", "The AI can mix up players. Your answers change the advice right away."]
      : proven
        ? ["All key plays checked", "You looked at every play behind what came up most in lost points."]
        : ["Nothing left to check", "Your answers are part of the advice and the stats."];
  const later = waiting.length - shown.length;

  /** The row is about to go away, so the focus moves to a neighbor first. */
  const leave = (index: number) => {
    const next = shown[index + 1] ?? shown[index - 1];
    (next && document.getElementById(checkId(next)) ? document.getElementById(checkId(next)) : heading.current)?.focus();
  };

  return (
    <section aria-labelledby="check-title" className="min-w-0 border-t border-line pt-5 lg:border-t-0 lg:pt-0">
      <h2 ref={heading} id="check-title" tabIndex={-1} className="text-lg font-semibold focus:outline-none">
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted">{note}</p>
      {shown.length > 0 && (
        <ul className="mt-3 border-t border-line">
          {shown.map((event, index) => (
            <WaitingRow
              key={event.id}
              event={event}
              onLeave={() => {
                answered.current = true;
                leave(index);
              }}
              onFix={() => {
                answered.current = true;
              }}
            />
          ))}
        </ul>
      )}
      {later > 0 && <p className="mt-2 text-sm text-muted">{plural(later, "more play")} after these.</p>}
      {checked.length > 0 && (
        <details className="group mt-4 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium">
            Checked or changed by you ({checked.length})
            <ChevronDown aria-hidden="true" className="size-4 text-muted transition-transform group-open:rotate-180" />
          </summary>
          <ul className="border-t border-line">
            {checked.map((event) => (
              <CheckedRow key={event.id} event={event} me={me} onLeave={() => heading.current?.focus()} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const checkId = (event: ScoredEvent) => `check-${event.id}`;

/** Touched by the owner, and theirs now or by the AI's count. Contacts they added have no version to go back to. */
function isCheckedPlayOf(event: ScoredEvent, me: { team: TeamId; key: string }): boolean {
  const corrected = event as Parameters<typeof aiVersion>[0];
  if (!event.edited_at || corrected.source === "user" || isUnsaved(event.id)) return false;
  const before = aiVersion(corrected);
  return [event, before].some((version) => version?.team === me.team && playerKey(version.player ?? null) === me.key);
}

function PlayLine({ event }: { event: ScoredEvent }) {
  const { canWatch, watch, stats } = useReport();
  const where = `${stats.sets.length > 1 ? `Set ${event.set_number}, rally` : "Rally"} ${event.rally_number}, ${formatTimestamp(event.t)}`;
  const text = (
    <span className="grid min-w-0 text-left">
      <span className="font-medium">{contactText(event)}</span>
      <span className="tnum text-muted">{where}</span>
    </span>
  );
  if (!canWatch) return <div className="flex min-h-11 min-w-0 flex-1 items-center text-sm">{text}</div>;
  return (
    <button
      type="button"
      onClick={() => watch(event.t)}
      className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-sm text-sm hover:text-accent"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
        <Play aria-hidden="true" className="size-3.5" fill="currentColor" />
      </span>
      <span className="sr-only">Watch </span>
      {text}
    </button>
  );
}

function WaitingRow({ event, onLeave, onFix }: { event: ScoredEvent; onLeave: () => void; onFix: () => void }) {
  const { confirmEvent, notMe, editEvent } = useReport();
  const about = `: ${contactText(event).toLowerCase()} at ${formatTimestamp(event.t)}`;
  return (
    <li className="grid gap-2 border-b border-line py-3">
      <PlayLine event={event} />
      {needsReview(event) && (
        <p className="flex items-center gap-1.5 text-sm font-medium text-warning">
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
          The AI was not sure about this one
        </p>
      )}
      <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
        <Button
          id={checkId(event)}
          aria-label={`That was me${about}`}
          size="sm"
          variant="secondary"
          onClick={() => {
            onLeave();
            void confirmEvent(event);
          }}
        >
          That was me
        </Button>
        <Button
          aria-label={`Not me${about}`}
          size="sm"
          variant="secondary"
          onClick={() => {
            onLeave();
            void notMe(event);
          }}
        >
          Not me
        </Button>
        <Button
          aria-label={`Fix${about}`}
          size="sm"
          variant="ghost"
          onClick={() => {
            onFix();
            editEvent(event);
          }}
        >
          Fix
        </Button>
      </div>
    </li>
  );
}

function CheckedRow({
  event,
  me,
  onLeave,
}: {
  event: ScoredEvent;
  me: { team: TeamId; key: string };
  onLeave: () => void;
}) {
  const { restoreEvent } = useReport();
  const mine = event.team === me.team && playerKey(event.player) === me.key;
  return (
    <li className="flex items-center gap-3 border-b border-line py-2">
      <div className="min-w-0 flex-1">
        <PlayLine event={event} />
        <p className="text-muted">{mine ? "Counts as yours" : event.player ? `Now ${event.player}` : "Not yours"}</p>
      </div>
      <Button
        aria-label={`Undo: ${contactText(event).toLowerCase()} at ${formatTimestamp(event.t)}`}
        size="sm"
        variant="ghost"
        onClick={() => {
          onLeave();
          void restoreEvent(event);
        }}
      >
        Undo
      </Button>
    </li>
  );
}
