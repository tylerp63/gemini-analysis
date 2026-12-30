import {
  needsReview,
  playerKey,
  type RallySummary,
  type ScoredEvent,
  type TeamId,
  type VolleyballEvent,
} from "@/lib/volleyball";

/** What the contact list can be narrowed to. Box score columns use the same kinds, so counts and lists agree. */
export const PLAY_KINDS = {
  all: "All plays",
  points: "Points",
  earned: "Kills, aces and blocks",
  kill: "Kills",
  ace: "Aces",
  stuff_block: "Stuff blocks",
  errors: "Errors",
  serve: "Serves",
  receive: "Serve receive",
  set: "Sets",
  attack: "Attacks",
  block: "Blocks",
  dig: "Digs",
  assist: "Assists",
  attack_error: "Attack errors",
  service_error: "Service errors",
  block_touch: "Block touches",
} as const;
export type PlayKind = keyof typeof PLAY_KINDS;

/** The kinds offered in the menu. The rest are reached from the box score. */
export const MENU_KINDS: { label: string; kinds: PlayKind[] }[] = [
  { label: "Outcome", kinds: ["points", "earned", "kill", "ace", "stuff_block", "errors"] },
  { label: "Skill", kinds: ["serve", "receive", "set", "attack", "block", "dig"] },
];

type Contact = Pick<VolleyballEvent, "action" | "result" | "point_winner">;

export function isPlayKind(event: Contact, kind: PlayKind): boolean {
  const { action, result } = event;
  switch (kind) {
    case "all":
      return true;
    case "points":
      return event.point_winner !== null;
    case "earned":
      return result === "kill" || result === "ace" || result === "stuff_block";
    case "kill":
      return action === "attack" && result === "kill";
    case "ace":
      return action === "serve" && result === "ace";
    case "stuff_block":
      return action === "block" && result === "stuff_block";
    case "assist":
      return action === "set" && result === "assist";
    case "block_touch":
      return action === "block" && result === "block_touch";
    case "attack_error":
      return action === "attack" && (result === "error" || result === "blocked");
    case "service_error":
      return action === "serve" && result === "error";
    case "errors":
      return result === "error" || result === "blocked" || result === "pass_0";
    case "dig":
      return action === "dig" && result !== "error";
    default:
      return action === kind;
  }
}

export interface PlayFilter {
  set: number | null;
  team: TeamId | null;
  /** From `playerKey`. Only with `team`. */
  player: string | null;
  kind: PlayKind;
  review: boolean;
  /** Exactly these contacts, for example the ones behind a piece of advice. */
  only?: { label: string; ids: readonly string[] } | null;
}

export const NO_FILTER: PlayFilter = { set: null, team: null, player: null, kind: "all", review: false };

/** Filtering by set still shows whole rallies. Anything else shows single contacts. */
export function isContactFilter(filter: PlayFilter): boolean {
  return filter.team !== null || filter.kind !== "all" || filter.review || Boolean(filter.only);
}

export function matchesFilter(event: VolleyballEvent, filter: PlayFilter): boolean {
  if (filter.set !== null && event.set_number !== filter.set) return false;
  if (filter.team !== null && event.team !== filter.team) return false;
  if (filter.player !== null && playerKey(event.player) !== filter.player) return false;
  if (filter.review && !needsReview(event)) return false;
  if (filter.only && !filter.only.ids.includes(event.id)) return false;
  return isPlayKind(event, filter.kind);
}

export function rallyKey(rally: { set_number: number; rally_number: number }): string {
  return `${rally.set_number}:${rally.rally_number}`;
}

export interface RallyGroup {
  key: string;
  rally: RallySummary;
  events: ScoredEvent[];
}

export function groupByRally(events: readonly ScoredEvent[], rallies: readonly RallySummary[]): RallyGroup[] {
  const byKey = new Map<string, ScoredEvent[]>();
  for (const event of events) {
    const key = rallyKey(event);
    const list = byKey.get(key);
    if (list) list.push(event);
    else byKey.set(key, [event]);
  }
  return rallies.map((rally) => {
    const key = rallyKey(rally);
    return { key, rally, events: byKey.get(key) ?? [] };
  });
}

/** Seconds of lead-in when jumping to a contact, so it is seen and not just missed. */
export const LEAD_IN_SECONDS = 1;
const EARLY_SECONDS = 0.35;

/** Index of the last item that has started at `time`, or -1. Items must be in time order. */
export function lastStarted<T>(items: readonly T[], time: number, start: (item: T) => number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (start(items[middle]!) <= time) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** The rally on screen. A rally counts as started during its lead-in. */
export function rallyIndexAt(rallies: readonly RallySummary[], time: number): number {
  return lastStarted(rallies, time + LEAD_IN_SECONDS + 0.05, (rally) => rally.start_t);
}

export function contactAt<E extends VolleyballEvent>(events: readonly E[], time: number): E | null {
  return events[lastStarted(events, time + EARLY_SECONDS, (event) => event.t)] ?? null;
}

/** A free number for the rally after this one. Rallies are ordered by time, so a higher one still sorts right. */
export function nextRallyNumber(rallies: readonly RallySummary[], set: number, rally: number): number {
  const used = rallies.filter((item) => item.set_number === set).map((item) => item.rally_number);
  return used.includes(rally + 1) ? Math.max(...used) + 1 : rally + 1;
}

/** Where "previous rally" goes: the start of this rally, or the one before when it has only just begun. */
export function previousRallyIndex(rallies: readonly RallySummary[], time: number): number {
  const index = rallyIndexAt(rallies, time);
  if (index < 0) return 0;
  const intoRally = time - (rallies[index]!.start_t - LEAD_IN_SECONDS);
  return intoRally > 2 ? index : Math.max(0, index - 1);
}

/** Between rallies, the time to jump to. Null while a rally is on, or when the gap is too short to matter. */
export function skipDeadTime(rallies: readonly RallySummary[], time: number): number | null {
  const index = lastStarted(rallies, time, (rally) => rally.start_t);
  const next = rallies[index + 1];
  if (!next) return null;
  const playUntil = index < 0 ? Number.NEGATIVE_INFINITY : rallies[index]!.end_t + 2;
  const target = next.start_t - LEAD_IN_SECONDS - 0.5;
  return time >= playUntil && target - time > 1 ? target : null;
}
