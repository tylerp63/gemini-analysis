"use client";

import { Check, CircleAlert, Pencil } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui";
import { contactText, TeamMark } from "./contact-label";
import { isUnsaved } from "./model/edits";
import { needsReview } from "@/lib/volleyball";
import { contactAt } from "./model/plays";
import { usePlayerValue } from "./player/context";
import { useReport } from "./report-context";

/** The contact on screen and the score at that moment. */
export function NowPlaying({ compact = false }: { compact?: boolean }) {
  const { events, teams, canEdit, editEvent, confirmEvent } = useReport();
  // Match order is time order except when a rally's time was corrected, so sort once for lookups.
  const ordered = useMemo(() => [...events].sort((a, b) => a.t - b.t || a.seq - b.seq), [events]);
  const id = usePlayerValue((state) => contactAt(ordered, state.time)?.id ?? null);
  const event = useMemo(() => events.find((other) => other.id === id) ?? null, [events, id]);

  const score = (
    <span className="tnum font-semibold whitespace-nowrap">
      {event ? `${event.score_team_a}–${event.score_team_b}` : "0–0"}
    </span>
  );

  if (compact) {
    return (
      <p className="flex min-w-0 items-center gap-2 text-sm">
        {score}
        {event && (
          <span className="truncate text-muted">
            {event.player ?? teams[event.team].code} {contactText(event).toLowerCase()}
          </span>
        )}
      </p>
    );
  }

  return (
    <div className="flex min-h-12 items-center gap-3 border-t border-line py-2 text-sm max-lg:hidden lg:mt-1">
      {score}
      {event ? (
        <>
          <p className="min-w-0 flex-1">
            <span className="flex items-center gap-2 font-medium">
              <TeamMark team={event.team} teams={teams} />
              {event.player && <span>{event.player}</span>}
              <span>{contactText(event)}</span>
              {needsReview(event) && (
                <span className="flex items-center gap-1 text-warning">
                  <CircleAlert aria-hidden="true" className="size-4" /> Check this
                </span>
              )}
            </span>
            {event.description && <span className="block truncate text-muted">{event.description}</span>}
          </p>
          {canEdit && !isUnsaved(event.id) && (
            <span className="flex shrink-0 gap-1">
              {needsReview(event) && (
                <Button variant="ghost" size="sm" onClick={() => confirmEvent(event)}>
                  <Check aria-hidden="true" className="size-4" /> Correct
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => editEvent(event)}>
                <Pencil aria-hidden="true" className="size-4" /> Edit
              </Button>
            </span>
          )}
        </>
      ) : (
        <p className="text-muted">Play the video, or choose a rally.</p>
      )}
    </div>
  );
}
