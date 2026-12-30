"use client";

import { useMemo, useState } from "react";
import { cn, Select } from "@/components/ui";
import {
  COURT_ZONES,
  type CourtZone,
  formatHittingPct,
  formatTimestamp,
  otherTeam,
  playerKey,
  TEAM_IDS,
  type TeamId,
} from "@/lib/volleyball";
import { contactText, TeamMark } from "./contact-label";
import { plural } from "@/lib/format";
import { type Shot, type ShotSkill, shotOutcome, shotsFor, zoneCenter, type ZoneTotal, zoneTotals } from "./model/court";
import { useReport } from "./report-context";

type Side = "zone_from" | "zone_to";
/** Past this many shots single paths are a tangle, so only zone shading is drawn until a zone is chosen. */
const MAX_PATHS = 24;
const TEAM_COLOR = { team_a: "var(--color-team-a)", team_b: "var(--color-team-b)" } as const;

export function CourtView() {
  const { events, stats, teams, me, watch, canWatch } = useReport();
  const [team, setTeam] = useState<TeamId>(me?.team ?? "team_a");
  const [player, setPlayer] = useState<string | null>(null);
  const [skill, setSkill] = useState<ShotSkill>("attack");
  const [set, setSet] = useState<number | null>(null);
  const [zone, setZone] = useState<{ side: Side; zone: CourtZone } | null>(null);

  const { shots, unplaced } = useMemo(
    () => shotsFor(events, { team, skill, player, set }, playerKey),
    [events, team, skill, player, set],
  );
  const chosen = useMemo(
    () => (zone ? shots.filter((shot) => shot[zone.side] === zone.zone) : shots),
    [shots, zone],
  );
  const noun = skill === "attack" ? "attack" : "serve";
  const won = shots.filter((shot) => shotOutcome(shot) === "won").length;
  const lost = shots.filter((shot) => shotOutcome(shot) === "lost").length;

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="grid grid-cols-1 gap-2">
        <div className="flex gap-2 *:min-w-0 *:flex-1">
          <Select
            aria-label="Team"
            value={team}
            onChange={(event) => {
              setTeam(event.target.value as TeamId);
              setPlayer(null);
              setZone(null);
            }}
          >
            {TEAM_IDS.map((id) => (
              <option key={id} value={id}>
                {teams[id].name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Player"
            value={player ?? ""}
            onChange={(event) => {
              setPlayer(event.target.value || null);
              setZone(null);
            }}
          >
            <option value="">Whole team</option>
            {stats.players
              .filter((line) => line.team === team)
              .map((line) => (
                <option key={line.key} value={line.key}>
                  {line.player}
                </option>
              ))}
          </Select>
        </div>
        <div className="flex gap-2 *:min-w-0 *:flex-1">
          <Select
            aria-label="Attacks or serves"
            value={skill}
            onChange={(event) => {
              setSkill(event.target.value as ShotSkill);
              setZone(null);
            }}
          >
            <option value="attack">Attacks</option>
            <option value="serve">Serves</option>
          </Select>
          {stats.sets.length > 1 && (
            <Select
              aria-label="Set"
              value={set ?? ""}
              onChange={(event) => {
                setSet(Number(event.target.value) || null);
                setZone(null);
              }}
            >
              <option value="">All sets</option>
              {stats.sets.map((item) => (
                <option key={item.set_number} value={item.set_number}>
                  Set {item.set_number}
                </option>
              ))}
            </Select>
          )}
        </div>
      </div>

      {shots.length === 0 ? (
        <p className="rounded-lg border border-line py-10 text-center text-sm text-muted">
          {unplaced > 0
            ? `The zones of ${plural(unplaced, noun)} could not be seen.`
            : `No ${noun}s for this choice.`}
        </p>
      ) : (
        <>
          <p className="text-sm">
            <span className="font-semibold">{plural(shots.length, noun)}</span>
            {skill === "attack"
              ? `, ${plural(won, "kill")}, ${formatHittingPct((won - lost) / shots.length)} hitting`
              : `, ${plural(won, "ace")}, ${plural(lost, "error")}`}
            {unplaced > 0 && <span className="text-muted">. {unplaced} more without a clear zone.</span>}
          </p>
          <Court shots={shots} chosen={chosen} team={team} zone={zone} onZone={setZone} skill={skill} />
          <Legend />
          <section aria-label="Shots shown">
            <div className="flex min-h-11 items-center justify-between gap-2 border-b border-line text-sm">
              <h2 className="font-semibold">
                {zone
                  ? `${plural(chosen.length, noun)} ${zone.side === "zone_from" ? "from" : "to"} zone ${zone.zone}`
                  : `All ${noun}s`}
              </h2>
              {zone && (
                <button
                  type="button"
                  onClick={() => setZone(null)}
                  className="min-h-11 cursor-pointer font-medium text-accent underline-offset-4 hover:underline"
                >
                  Show all
                </button>
              )}
            </div>
            <ul className="lg:max-h-72 lg:overflow-y-auto">
              {chosen.map((shot) => {
                const row = (
                  <>
                    <span className="tnum w-11 shrink-0 text-muted">{formatTimestamp(shot.t)}</span>
                    <span className="font-medium">{shot.player ?? teams[shot.team].code}</span>
                    <span className="min-w-0 flex-1 truncate">{contactText(shot)}</span>
                    <span className="tnum text-muted">
                      {shot.zone_from} to {shot.zone_to}
                    </span>
                  </>
                );
                const className = "flex min-h-11 w-full items-center gap-2 px-1 text-left text-sm";
                return (
                  <li key={shot.id} className="border-b border-line last:border-b-0">
                    {canWatch ? (
                      <button
                        type="button"
                        onClick={() => watch(shot.t)}
                        className={cn(className, "cursor-pointer hover:bg-sunken focus-visible:-outline-offset-2")}
                      >
                        {row}
                      </button>
                    ) : (
                      <div className={className}>{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

// The court is drawn at 40 units per meter.
const M = 40;
const PAD = 12;
const WIDTH = 9 * M + PAD * 2;

function Court({
  shots,
  chosen,
  team,
  zone,
  onZone,
  skill,
}: {
  shots: Shot[];
  chosen: Shot[];
  team: TeamId;
  zone: { side: Side; zone: CourtZone } | null;
  onZone: (zone: { side: Side; zone: CourtZone } | null) => void;
  skill: ShotSkill;
}) {
  const { teams } = useReport();
  const from = zoneTotals(shots, "zone_from");
  const to = zoneTotals(shots, "zone_to");
  const opponent = otherTeam(team);
  // Serves start behind the end line, so they need a little more room.
  const courtHeight = 18 * M + PAD * 2 + (skill === "serve" ? 24 : 0);
  const paths = chosen.length <= MAX_PATHS ? chosen : [];

  return (
    <figure className="grid gap-1.5">
      <figcaption className="flex justify-between text-sm">
        <span className="text-muted">
          Landing on <TeamMark team={opponent} teams={teams} className="ml-1 text-ink" />
        </span>
      </figcaption>
      <div
        className="relative mx-auto"
        style={{ aspectRatio: `${WIDTH} / ${courtHeight}`, width: `min(100%, ${(34 * WIDTH) / courtHeight}rem)` }}
      >
        <svg viewBox={`0 0 ${WIDTH} ${courtHeight}`} aria-hidden="true" className="block size-full">
          <g transform={`translate(${PAD} ${PAD})`}>
            <rect width={9 * M} height={18 * M} fill="var(--color-surface)" />
            {(["zone_to", "zone_from"] as const).flatMap((side) =>
              COURT_ZONES.map((id) => (
                <ZoneCell
                  key={`${side}-${id}`}
                  side={side}
                  zone={id}
                  total={side === "zone_from" ? from[id] : to[id]}
                  color={TEAM_COLOR[team]}
                  selected={zone?.side === side && zone.zone === id}
                />
              )),
            )}
            <g stroke="var(--color-control)" strokeWidth={1.5} fill="none">
              <rect width={9 * M} height={18 * M} />
              <line x1={0} x2={9 * M} y1={6 * M} y2={6 * M} />
              <line x1={0} x2={9 * M} y1={12 * M} y2={12 * M} />
            </g>
            <line x1={-PAD} x2={9 * M + PAD} y1={9 * M} y2={9 * M} stroke="var(--color-ink)" strokeWidth={4} />
            {paths.map((shot, index) => (
              <ShotPath key={shot.id} shot={shot} index={index} color={TEAM_COLOR[team]} serve={skill === "serve"} />
            ))}
          </g>
        </svg>
        {/* Real buttons over the drawing, so zones work with a keyboard and a screen reader. */}
        <div className="absolute inset-0">
          {(["zone_to", "zone_from"] as const).flatMap((side) =>
            COURT_ZONES.map((id) => {
              const total = (side === "zone_from" ? from : to)[id];
              const center = zoneCenter(id, side === "zone_from" ? "own" : "opponent");
              const height = zoneHeight(id);
              const selected = zone?.side === side && zone.zone === id;
              const noun = skill === "attack" ? "attack" : "serve";
              const label = `${plural(total.count, noun)} ${side === "zone_from" ? "from" : "to"} zone ${id}, ${total.won} won, ${total.lost} lost`;
              return (
                <button
                  key={`${side}-${id}`}
                  type="button"
                  disabled={total.count === 0}
                  aria-pressed={selected}
                  aria-label={label}
                  title={label}
                  onClick={() => onZone(selected ? null : { side, zone: id })}
                  className="absolute cursor-pointer hover:bg-ink/5 disabled:cursor-default disabled:hover:bg-transparent"
                  style={{
                    left: `${((PAD + (center.x - 1.5) * M) / WIDTH) * 100}%`,
                    top: `${((PAD + (zoneMiddle(id, side) - height / 2) * M) / courtHeight) * 100}%`,
                    width: `${((3 * M) / WIDTH) * 100}%`,
                    height: `${((height * M) / courtHeight) * 100}%`,
                  }}
                />
              );
            }),
          )}
        </div>
      </div>
      <p className="text-sm text-muted">
        {skill === "attack" ? "Hit" : "Served"} by <TeamMark team={team} teams={teams} className="ml-1 text-ink" />
      </p>
    </figure>
  );
}

/** Front zones end at the attack line, back zones fill the other six meters. */
const zoneHeight = (zone: CourtZone) => (zone === 2 || zone === 3 || zone === 4 ? 3 : 6);
function zoneMiddle(zone: CourtZone, side: Side): number {
  const own = zoneHeight(zone) === 3 ? 10.5 : 15;
  return side === "zone_from" ? own : 18 - own;
}

function ZoneCell({
  side,
  zone,
  total,
  color,
  selected,
}: {
  side: Side;
  zone: CourtZone;
  total: ZoneTotal;
  color: string;
  selected: boolean;
}) {
  const center = zoneCenter(zone, side === "zone_from" ? "own" : "opponent");
  const height = zoneHeight(zone);
  const x = (center.x - 1.5) * M;
  const y = (zoneMiddle(zone, side) - height / 2) * M;
  return (
    <g>
      <rect
        x={x + 1}
        y={y + 1}
        width={3 * M - 2}
        height={height * M - 2}
        fill={color}
        // One hue, light to dark. It stops at 45% so the dark text stays readable.
        fillOpacity={total.count === 0 ? 0 : 0.06 + 0.39 * Math.min(1, total.share * 1.6)}
        stroke={selected ? "var(--color-ink)" : "none"}
        strokeWidth={4}
      />
      <text x={x + 10} y={y + 22} fontSize={15} fill="var(--color-ink)" fillOpacity={0.75}>
        {zone}
      </text>
      {total.count > 0 && (
        <text x={x + 3 * M - 10} y={y + 24} fontSize={20} fontWeight={600} textAnchor="end" fill="var(--color-ink)">
          {total.count}
        </text>
      )}
    </g>
  );
}

/** Filled end: point won. Cross: lost. Open ring: stayed in play. */
function ShotPath({ shot, index, color, serve }: { shot: Shot; index: number; color: string; serve: boolean }) {
  const start = zoneCenter(shot.zone_from, "own");
  const end = zoneCenter(shot.zone_to, "opponent");
  // Shots between the same zones are fanned out a little. The data has zones, not exact spots.
  const fan = ((index % 5) - 2) * 0.28;
  const x1 = (start.x + fan) * M;
  const y1 = (serve ? 18.4 : start.y + 0.35) * M;
  const x2 = (end.x - fan) * M;
  const y2 = (end.y + ((index % 3) - 1) * 0.4) * M;
  const outcome = shotOutcome(shot);
  return (
    <g stroke={color} strokeWidth={2} strokeLinecap="round" fill="none">
      <line x1={x1} y1={y1} x2={x2} y2={y2} strokeOpacity={outcome === "in_play" ? 0.45 : 0.9} />
      <circle cx={x1} cy={y1} r={3} fill={color} stroke="none" />
      <EndMark x={x2} y={y2} outcome={outcome} color={color} />
    </g>
  );
}

function EndMark({ x, y, outcome, color }: { x: number; y: number; outcome: ReturnType<typeof shotOutcome>; color: string }) {
  if (outcome === "lost") {
    return (
      <g stroke={color} strokeWidth={2.5} strokeLinecap="round">
        <circle cx={x} cy={y} r={8} fill="var(--color-surface)" stroke="none" />
        <path d={`M${x - 4.5} ${y - 4.5} l9 9 m0 -9 l-9 9`} />
      </g>
    );
  }
  return (
    <circle
      cx={x}
      cy={y}
      r={outcome === "won" ? 7 : 5.5}
      fill={outcome === "won" ? color : "var(--color-surface)"}
      stroke={outcome === "won" ? "var(--color-surface)" : color}
      strokeWidth={2}
    />
  );
}

function Legend() {
  const items = [
    ["won", "Kill or ace"],
    ["in_play", "Stayed in play"],
    ["lost", "Error or blocked"],
  ] as const;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
      {items.map(([outcome, label]) => (
        <li key={outcome} className="flex items-center gap-1.5">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4.5">
            <EndMark x={10} y={10} outcome={outcome} color="var(--color-ink)" />
          </svg>
          {label}
        </li>
      ))}
    </ul>
  );
}
