import { limits } from "@/config/plans";
import type { Clip } from "@/lib/contracts";
import {
  ACTION_LABELS,
  type MatchStats,
  playerKey,
  type RallySummary,
  type ScoredEvent,
} from "@/lib/volleyball";
import { outcomeText } from "../contact-label";
import type { TeamViews } from "../types";
import { isPlayKind, matchesFilter, type PlayFilter, type PlayKind, rallyKey } from "./plays";

export type ClipLength = "play" | "rally";

/** Seconds shown before and after. A play keeps enough of the build-up to make sense. */
const PADDING: Record<ClipLength, { before: number; after: number }> = {
  play: { before: 4, after: 2 },
  rally: { before: 1.5, after: 2 },
};

export interface PlannedClip extends Clip {
  id: string;
}

export interface Bounds {
  start: number;
  end: number;
}

function describe(event: ScoredEvent, teams: TeamViews): string {
  const who = event.player ?? teams[event.team].code;
  if (event.result === "in_play") return `${who} ${ACTION_LABELS[event.action].toLowerCase()}`;
  return `${who} ${outcomeText(event)}`;
}

/** Turns contacts into clips in match order. Clips that overlap become one. */
export function buildClips(
  events: readonly ScoredEvent[],
  rallies: readonly RallySummary[],
  teams: TeamViews,
  length: ClipLength,
  bounds: Bounds,
): PlannedClip[] {
  const byKey = new Map(rallies.map((rally) => [rallyKey(rally), rally]));
  const pad = PADDING[length];
  const clips: PlannedClip[] = [];
  for (const event of [...events].sort((a, b) => a.t - b.t || a.seq - b.seq)) {
    const rally = length === "rally" ? byKey.get(rallyKey(event)) : undefined;
    const start = Math.max(bounds.start, (rally?.start_t ?? event.t) - pad.before);
    const end = Math.min(bounds.end, (rally?.end_t ?? event.t) + pad.after);
    if (end <= start) continue;
    const label = describe(event, teams).slice(0, 120);
    const previous = clips.at(-1);
    if (previous && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
      if (!previous.label.split(", ").includes(label)) {
        const joined = `${previous.label}, ${label}`;
        if (joined.length <= 120) previous.label = joined;
      }
    } else {
      clips.push({ id: event.id, start, end, label });
    }
  }
  return clips.map((clip) => ({ ...clip, start: tenth(clip.start), end: tenth(clip.end) }));
}

const tenth = (value: number) => Math.round(value * 10) / 10;

export function totalSeconds(clips: readonly Clip[]): number {
  return clips.reduce((sum, clip) => sum + clip.end - clip.start, 0);
}

/** Why these clips cannot be exported, or null when they can. */
export function clipLimitError(clips: readonly Clip[]): string | null {
  const { maxClips, maxTotalSeconds } = limits.highlights;
  if (clips.length === 0) return "Choose at least one clip.";
  if (clips.length > maxClips) return `Choose ${maxClips} clips or fewer. You have ${clips.length}.`;
  if (totalSeconds(clips) > maxTotalSeconds) {
    return `Keep the total under ${maxTotalSeconds / 60} minutes.`;
  }
  return null;
}

export interface Preset {
  id: string;
  title: string;
  count: number;
  length: ClipLength;
  events: ScoredEvent[];
}

/** Suggested reels. The owner's own plays come first, then the best plays of the match. Empty ones are left out. */
export function presets(
  events: readonly ScoredEvent[],
  stats: MatchStats,
  teams: TeamViews,
  me: { team: PlayFilter["team"]; player: string | null },
): Preset[] {
  const result: Preset[] = [];
  const add = (id: string, title: string, list: ScoredEvent[], length: ClipLength = "play") => {
    if (list.length > 0) result.push({ id, title, count: list.length, length, events: list });
  };
  const by = (filter: Partial<PlayFilter> & { kind: PlayKind }) =>
    events.filter((event) =>
      matchesFilter(event, { set: null, team: null, player: null, review: false, ...filter }),
    );

  const myKey = playerKey(me.player);
  if (me.team && myKey) {
    add("mine", "My kills, aces and blocks", by({ team: me.team, player: myKey, kind: "earned" }));
    add("mine-defense", "My digs", by({ team: me.team, player: myKey, kind: "dig" }));
  }

  // The top scorer on each team, unless that is the owner.
  for (const team of [me.team ?? "team_a", me.team === "team_b" ? "team_a" : "team_b"] as const) {
    const top = stats.players
      .filter((line) => line.team === team && !(team === me.team && line.key === myKey))
      .reduce<(typeof stats.players)[number] | null>(
        (best, line) => (line.kills > (best?.kills ?? 0) ? line : best),
        null,
      );
    if (top) {
      add(
        `kills-${team}`,
        `${top.player} kills, ${teams[team].code}`,
        by({ team, player: top.key, kind: "kill" }),
      );
    }
  }

  add("aces-blocks", "Aces and stuff blocks", events.filter((event) => isPlayKind(event, "ace") || isPlayKind(event, "stuff_block")));

  const longest = [...stats.rallies]
    .filter((rally) => rally.touch_count >= 6)
    .sort((a, b) => b.touch_count - a.touch_count)
    .slice(0, 5)
    .map((rally) => rally.terminal_event_id);
  add("longest", "Longest rallies", events.filter((event) => longest.includes(event.id)), "rally");
  return result;
}

/** What a running reel should do at `time`: stay, move to another clip, or stop because the viewer left it. */
export function reelStep(
  clips: readonly Clip[],
  index: number,
  time: number,
): { action: "stay" } | { action: "next"; index: number } | { action: "end" } {
  const clip = clips[index];
  if (!clip) return { action: "end" };
  if (time >= clip.start - 1 && time < clip.end) return { action: "stay" };
  // Just past the end: the clip finished. Anywhere else: the viewer moved on their own.
  const finished = time >= clip.end && time < clip.end + 2;
  return finished && index + 1 < clips.length ? { action: "next", index: index + 1 } : { action: "end" };
}
