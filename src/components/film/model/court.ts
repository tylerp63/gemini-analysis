import { COURT_ZONES, type CourtZone, type ScoredEvent, type TeamId } from "@/lib/volleyball";

export type Shot = ScoredEvent & { zone_from: CourtZone; zone_to: CourtZone };
export type ShotSkill = "attack" | "serve";
export type ShotOutcome = "won" | "in_play" | "lost";

export function shotOutcome(event: Pick<ScoredEvent, "result">): ShotOutcome {
  if (event.result === "kill" || event.result === "ace") return "won";
  if (event.result === "error" || event.result === "blocked") return "lost";
  return "in_play";
}

const isZone = (zone: number | null): zone is CourtZone =>
  zone !== null && (COURT_ZONES as readonly number[]).includes(zone);

/** Attacks or serves with both zones known. `unplaced` counts those without. */
export function shotsFor(
  events: readonly ScoredEvent[],
  options: { team: TeamId; skill: ShotSkill; player: string | null; set: number | null },
  keyOf: (player: string | null) => string | null,
): { shots: Shot[]; unplaced: number } {
  const matching = events.filter(
    (event) =>
      event.team === options.team &&
      event.action === options.skill &&
      (options.set === null || event.set_number === options.set) &&
      (options.player === null || keyOf(event.player) === options.player),
  );
  const shots = matching.filter((event): event is Shot => isZone(event.zone_from) && isZone(event.zone_to));
  return { shots, unplaced: matching.length - shots.length };
}

export interface ZoneTotal {
  count: number;
  won: number;
  lost: number;
  /** Share of all shots, 0 to 1. */
  share: number;
}

export function zoneTotals(shots: readonly Shot[], side: "zone_from" | "zone_to"): Record<CourtZone, ZoneTotal> {
  const totals = Object.fromEntries(
    COURT_ZONES.map((zone) => [zone, { count: 0, won: 0, lost: 0, share: 0 }]),
  ) as Record<CourtZone, ZoneTotal>;
  for (const shot of shots) {
    const total = totals[shot[side]];
    total.count += 1;
    const outcome = shotOutcome(shot);
    if (outcome !== "in_play") total[outcome] += 1;
  }
  for (const zone of COURT_ZONES) totals[zone].share = shots.length ? totals[zone].count / shots.length : 0;
  return totals;
}

/**
 * Zone centers in court units: x 0 to 9 across, y 0 to 18 down, net at 9. The hitting team is always at the
 * bottom looking up at the net, so zone 1 is bottom right and the opponent's zone 1 is top left.
 */
export function zoneCenter(zone: CourtZone, side: "own" | "opponent"): { x: number; y: number } {
  const column: Record<CourtZone, number> = { 4: 0, 5: 0, 3: 1, 6: 1, 2: 2, 1: 2 };
  const front = zone === 2 || zone === 3 || zone === 4;
  const x = column[zone] * 3 + 1.5;
  const y = front ? 11 : 15;
  return side === "own" ? { x, y } : { x: 9 - x, y: 18 - y };
}
