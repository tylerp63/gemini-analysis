"use client";

import { useMemo } from "react";
import { formatTimestamp } from "@/lib/volleyball";
import { rallyIndexAt } from "./model/plays";
import { usePlayer, usePlayerValue } from "./player/context";
import { useReport } from "./report-context";

/**
 * The whole match as one bar. Each rally is a block: raised for a point to the first team, lowered for the
 * second, so the winner does not depend on color. A native range input on top does the dragging and the keys.
 */
export function Scrubber() {
  const player = usePlayer();
  const { match, stats, teams } = useReport();
  const { window_start: start, window_end: end } = match;
  const span = Math.max(1, end - start);
  const time = usePlayerValue((state) => Math.round(state.time * 5) / 5);
  const position = Math.min(100, Math.max(0, ((time - start) / span) * 100));

  const blocks = useMemo(
    () =>
      stats.rallies.map((rally) => {
        const left = ((rally.start_t - start) / span) * 1000;
        const width = Math.max(4, ((rally.end_t - rally.start_t) / span) * 1000);
        const winner = rally.point_winner;
        return (
          <rect
            key={`${rally.set_number}:${rally.rally_number}`}
            x={left}
            y={winner === "team_a" ? 4 : winner === "team_b" ? 15 : 10}
            width={width}
            height={winner ? 9 : 8}
            fill={
              winner === "team_a"
                ? "var(--color-team-a)"
                : winner === "team_b"
                  ? "var(--color-team-b)"
                  : "var(--color-control)"
            }
          />
        );
      }),
    [stats.rallies, start, span],
  );

  const rally = stats.rallies[rallyIndexAt(stats.rallies, time)];
  const valueText = rally
    ? `${formatTimestamp(time)}, set ${rally.set_number} rally ${rally.rally_number}`
    : formatTimestamp(time);

  return (
    <div className="relative h-9 rounded-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
      <svg
        aria-hidden="true"
        viewBox="0 0 1000 28"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-1 h-7 w-full"
      >
        <rect x={0} y={13.5} width={1000} height={1} fill="var(--color-line)" />
        {blocks}
      </svg>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 -ml-px w-0.5 bg-ink"
        style={{ left: `${position}%` }}
      >
        <span className="absolute -top-0.5 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-ink" />
      </div>
      <input
        type="range"
        aria-label={`Position in the match. ${teams.team_a.code} points are on the upper row, ${teams.team_b.code} points on the lower row.`}
        aria-valuetext={valueText}
        min={start}
        max={end}
        step={0.1}
        value={Math.min(end, Math.max(start, time))}
        onChange={(event) => player.seek(Number(event.target.value))}
        onKeyDown={(event) => {
          // A tenth of a second per key press would go nowhere.
          const step = { ArrowLeft: -3, ArrowRight: 3, ArrowDown: -3, ArrowUp: 3, PageDown: -30, PageUp: 30 }[event.key];
          if (step === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          player.skip(step);
        }}
        className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
      />
    </div>
  );
}
