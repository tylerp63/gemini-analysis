"use client";

import { useState } from "react";
import { contactText, TeamSwatch } from "@/components/film/contact-label";
import { Button } from "@/components/ui";
import {
  computeMatchStats,
  formatPercent,
  formatTimestamp,
  playerKey,
  sampleEvents,
  sampleMatch,
} from "@/lib/volleyball";

const TARGET = "sample-18";
const before = sampleEvents.find((event) => event.id === TARGET)!;
const after = { ...before, result: "ace" as const, point_winner: "team_a" as const };

function figures(corrected: boolean) {
  const events = corrected
    ? sampleEvents.map((event) => (event.id === TARGET ? after : event))
    : sampleEvents;
  const { teams, players } = computeMatchStats(events);
  const server = players.find((line) => line.team === before.team && line.key === playerKey(before.player));
  return [
    { label: "Score", value: `${teams.team_a.points_won}–${teams.team_b.points_won}` },
    { label: `Aces, ${server!.key}`, value: String(server!.aces) },
    { label: `Service errors, ${server!.key}`, value: String(server!.service_errors) },
    {
      label: `Serves in, ${sampleMatch.team_a.short_code}`,
      value: formatPercent(teams.team_a.serve_in_pct),
    },
  ];
}

/** One real correction on the sample. The totals come from the same code that computes every report. */
export function CorrectionDemo() {
  const [corrected, setCorrected] = useState(false);
  const event = corrected ? after : before;
  const original = figures(false);
  return (
    <div className="border-t-2 border-ink">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line py-4">
        <p className="flex items-center gap-3">
          <span className="tnum text-muted">{formatTimestamp(event.t)}</span>
          <TeamSwatch team={event.team} />
          <span className="font-medium">
            {event.player} {contactText(event).toLowerCase()}
          </span>
        </p>
        <Button variant={corrected ? "secondary" : "primary"} onClick={() => setCorrected(!corrected)}>
          {corrected ? "Undo" : "It was in. Make it an ace"}
        </Button>
      </div>
      <dl aria-live="polite" className="grid grid-cols-2 sm:grid-cols-4">
        {figures(corrected).map(({ label, value }, index) => (
          <div key={label} className="flex flex-col-reverse justify-end gap-1 py-5 pr-4">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="text-4xl font-semibold tracking-tight">
              {value}
              {value !== original[index]!.value && (
                <span className="ml-2 text-base font-normal tracking-normal text-muted line-through">
                  <span className="sr-only">was </span>
                  {original[index]!.value}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
