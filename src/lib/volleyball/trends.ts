import { playerKey } from "./identity";
import { emptyPlayerCounts, playerRatios } from "./stats";
import type { MatchStats, PlayerCounts, TeamId } from "./types";

/** A finished match with the owner's team and player chosen. `matches` rows satisfy this. */
export interface TrendMatch {
  id: string;
  title: string | null;
  match_date: string | null;
  created_at: string;
  my_team: TeamId | null;
  my_player: string | null;
  stats: MatchStats | null;
}

export interface TrendTotals extends PlayerCounts {
  matches: number;
  hitting_pct: number | null;
  pass_rating: number | null;
}

export interface TrendPoint extends PlayerCounts {
  match_id: string;
  title: string | null;
  /** `match_date`, or the day the match was added. YYYY-MM-DD. */
  date: string;
  hitting_pct: number | null;
  pass_rating: number | null;
}

export type TrendSkipReason = "no_stats" | "no_player_chosen" | "player_not_found";

export interface SeasonTrends {
  /** Oldest first. */
  points: TrendPoint[];
  /** Ratios come from summed counts, so a long match weighs more than a short one. */
  totals: TrendTotals;
  skipped: { match_id: string; title: string | null; reason: TrendSkipReason }[];
}

const COUNT_FIELDS = Object.keys(emptyPlayerCounts()) as (keyof PlayerCounts)[];

/** Builds the owner's own line across matches. Matches without a chosen player are listed, not guessed. */
export function aggregateTrends(matches: readonly TrendMatch[]): SeasonTrends {
  const points: TrendPoint[] = [];
  const skipped: SeasonTrends["skipped"] = [];
  const sum = emptyPlayerCounts();

  const dated = matches
    .map((match) => ({ match, date: match.match_date ?? match.created_at.slice(0, 10) }))
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.match.created_at.localeCompare(b.match.created_at),
    );

  for (const { match, date } of dated) {
    const skip = (reason: TrendSkipReason) =>
      skipped.push({ match_id: match.id, title: match.title, reason });
    if (!match.stats) {
      skip("no_stats");
      continue;
    }
    const key = playerKey(match.my_player);
    if (!match.my_team || !key) {
      skip("no_player_chosen");
      continue;
    }
    const line = match.stats.players.find((p) => p.team === match.my_team && p.key === key);
    if (!line) {
      skip("player_not_found");
      continue;
    }
    const counts = emptyPlayerCounts();
    for (const field of COUNT_FIELDS) {
      counts[field] = line[field];
      sum[field] += line[field];
    }
    points.push({
      match_id: match.id,
      title: match.title,
      date,
      ...counts,
      ...playerRatios(counts),
    });
  }

  return { points, totals: { matches: points.length, ...sum, ...playerRatios(sum) }, skipped };
}
