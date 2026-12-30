"use client";

import { type KeyboardEvent, type PointerEvent, useId, useMemo, useState } from "react";
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import { formatTimestamp } from "@/lib/volleyball";
import { TeamMark, TeamSwatch } from "./contact-label";
import { longestRuns, type SetFlow, setFlows } from "./model/momentum";
import { rallyIndexAt } from "./model/plays";
import { usePlayerValue } from "./player/context";
import { useReport } from "./report-context";

export function MomentumView() {
  const { stats, teams, watch, canWatch } = useReport();
  const flows = useMemo(() => setFlows(stats.rallies), [stats.rallies]);
  const runs = useMemo(() => longestRuns(stats.rallies), [stats.rallies]);

  if (flows.length === 0) return <p className="py-10 text-center text-sm text-muted">No rallies yet.</p>;
  return (
    <div className="grid grid-cols-1 gap-10">
      <section aria-labelledby="flow">
        <h2 id="flow" className="text-lg font-semibold">
          Lead after each rally
        </h2>
        <p className="mb-4 text-sm text-muted">
          Above the middle <TeamMark team="team_a" teams={teams} className="mx-0.5 text-ink" /> is ahead, below it{" "}
          <TeamMark team="team_b" teams={teams} className="mx-0.5 text-ink" />.
          {canWatch && " Choose a point to watch that rally."}
        </p>
        <div className="grid grid-cols-1 gap-8">
          {flows.map((flow) => (
            <SetChart key={flow.set_number} flow={flow} titled={flows.length > 1} />
          ))}
        </div>
      </section>

      {runs.length > 0 && (
        <section aria-labelledby="runs">
          <h2 id="runs" className="mb-2 text-lg font-semibold">
            Longest runs
          </h2>
          <ul className="border-t border-line">
            {runs.map((run) => {
              const content = (
                <>
                  <TeamSwatch team={run.team} />
                  <span className="font-semibold">
                    {teams[run.team].code} {run.points} points in a row
                  </span>
                  <span className="tnum text-muted">
                    {flows.length > 1 && `Set ${run.set_number}, `}
                    {run.from.team_a}–{run.from.team_b} to {run.to.team_a}–{run.to.team_b}
                  </span>
                  <span className="tnum ml-auto text-muted">{formatTimestamp(run.start_t)}</span>
                </>
              );
              const className = "flex min-h-11 w-full flex-wrap items-center gap-x-3 px-1 py-2 text-left text-sm";
              return (
                <li key={`${run.set_number}-${run.start_t}`} className="border-b border-line">
                  {canWatch ? (
                    <button type="button" onClick={() => watch(run.start_t)} className={`${className} cursor-pointer hover:bg-sunken`}>
                      {content}
                    </button>
                  ) : (
                    <div className={className}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium lg:min-h-9 lg:py-2">Every rally as a table</summary>
        <Table label="Score after each rally">
          <THead>
            <tr>
              <Th className="pl-0">Rally</Th>
              <Th numeric>Time</Th>
              <Th>Served</Th>
              <Th>Point</Th>
              <Th numeric>
                {teams.team_a.code}–{teams.team_b.code}
              </Th>
              <Th numeric>Contacts</Th>
            </tr>
          </THead>
          <TBody>
            {stats.rallies.map((rally) => (
              <Tr key={`${rally.set_number}-${rally.rally_number}`}>
                <Th scope="row" className="pl-0 font-normal">
                  {flows.length > 1 && `Set ${rally.set_number}, `}
                  {rally.rally_number}
                </Th>
                <Td numeric>{formatTimestamp(rally.start_t)}</Td>
                <Td>{rally.serving_team ? teams[rally.serving_team].code : "–"}</Td>
                <Td>{rally.point_winner ? <TeamMark team={rally.point_winner} teams={teams} /> : "Not clear"}</Td>
                <Td numeric>
                  {rally.score_team_a}–{rally.score_team_b}
                </Td>
                <Td numeric>{rally.touch_count}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </details>
    </div>
  );
}

const WIDTH = 1000;
const HEIGHT = 200;
const MIDDLE = HEIGHT / 2;

/** Stretched to fit, so everything with a fixed shape (dots, text) is HTML on top of it. */
function SetChart({ flow, titled }: { flow: SetFlow; titled: boolean }) {
  const { teams, watch, canWatch } = useReport();
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const onScreen = usePlayerValue((state) => {
    const index = rallyIndexAt(flow.rallies, state.time);
    const rally = flow.rallies[index];
    return rally && state.time <= rally.end_t + 6 ? index : -1;
  });

  const count = flow.rallies.length;
  const x = (step: number) => (step / count) * WIDTH;
  const y = (lead: number) => MIDDLE - (lead / flow.extent) * (MIDDLE - 12);
  const line = flow.lead.map((lead, step) => `${x(step).toFixed(1)},${y(lead).toFixed(1)}`).join(" ");
  const area = `0,${MIDDLE} ${line} ${WIDTH},${MIDDLE}`;

  const shown = hover ?? (onScreen >= 0 ? onScreen : null);
  const rally = shown === null ? undefined : flow.rallies[shown];
  const place = (index: number) => ({
    left: `${(x(index + 1) / WIDTH) * 100}%`,
    top: `${(y(flow.lead[index + 1]!) / HEIGHT) * 100}%`,
  });

  const nearest = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const step = Math.round(((event.clientX - box.left) / box.width) * count) - 1;
    return Math.min(count - 1, Math.max(0, step));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const current = shown ?? -1;
    const next = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: count - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setHover(Math.min(count - 1, Math.max(0, next)));
  };
  const describe = (index: number) => {
    const item = flow.rallies[index]!;
    return `Rally ${item.rally_number}, ${teams.team_a.code} ${item.score_team_a}, ${teams.team_b.code} ${item.score_team_b}`;
  };

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-sm">
        {titled ? <h3 className="font-semibold">Set {flow.set_number}</h3> : <span />}
        <span className="tnum font-semibold">
          {flow.final.team_a}–{flow.final.team_b}
        </span>
      </div>
      <div className="flex gap-2">
        <div aria-hidden="true" className="tnum flex w-7 flex-col justify-between py-0.5 text-right text-xs text-muted">
          <span>+{flow.extent}</span>
          <span>0</span>
          <span>+{flow.extent}</span>
        </div>
        <button
          type="button"
          aria-label={`Set ${flow.set_number} lead chart. ${
            shown === null ? "Use the arrow keys to read each rally." : describe(shown)
          }`}
          aria-describedby={`${id}-tip`}
          onPointerMove={(event) => setHover(nearest(event))}
          onPointerLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          onKeyDown={onKeyDown}
          onClick={() => {
            if (canWatch && shown !== null) watch(flow.rallies[shown]!.start_t);
          }}
          className={`relative h-36 flex-1 touch-pan-y sm:h-44 ${canWatch ? "cursor-pointer" : "cursor-default"}`}
        >
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full">
            <defs>
              <clipPath id={`${id}-above`}>
                <rect width={WIDTH} height={MIDDLE} />
              </clipPath>
              <clipPath id={`${id}-below`}>
                <rect y={MIDDLE} width={WIDTH} height={MIDDLE} />
              </clipPath>
            </defs>
            <g stroke="var(--color-line)" strokeWidth={1}>
              <line x2={WIDTH} y1={12} y2={12} vectorEffect="non-scaling-stroke" />
              <line x2={WIDTH} y1={HEIGHT - 12} y2={HEIGHT - 12} vectorEffect="non-scaling-stroke" />
            </g>
            <line x2={WIDTH} y1={MIDDLE} y2={MIDDLE} stroke="var(--color-control)" vectorEffect="non-scaling-stroke" />
            {(["above", "below"] as const).map((side) => (
              <g key={side} clipPath={`url(#${id}-${side})`} className={side === "above" ? "text-team-a" : "text-team-b"}>
                <polygon points={area} fill="currentColor" fillOpacity={0.12} />
                <polyline
                  points={line}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ))}
          </svg>
          {rally && shown !== null && (
            <>
              <span aria-hidden="true" className="absolute inset-y-0 w-px bg-control" style={{ left: place(shown).left }} />
              <span
                aria-hidden="true"
                className="absolute size-3 -translate-1/2 rounded-full border-2 border-surface bg-ink"
                style={place(shown)}
              />
            </>
          )}
        </button>
      </div>
      <p id={`${id}-tip`} className="mt-1 flex min-h-6 flex-wrap items-center gap-x-2 pl-9 text-sm text-muted">
        {rally ? (
          <>
            <span className="tnum font-semibold text-ink">
              {rally.score_team_a}–{rally.score_team_b}
            </span>
            <span>
              Rally {rally.rally_number}
              {rally.point_winner ? `, point ${teams[rally.point_winner].code}` : ", point not clear"}
            </span>
            <span className="tnum">{formatTimestamp(rally.start_t)}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}
