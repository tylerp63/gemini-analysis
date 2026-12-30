import { describe, expect, it } from "vitest";
import { sampleEvents } from "./sample-match";
import { computeMatchStats } from "./stats";
import { aggregateTrends, type TrendMatch } from "./trends";
import type { VolleyballEvent } from "./types";

const attack = (n: number, result: "kill" | "error" | "in_play"): VolleyballEvent => ({
  id: String(n),
  set_number: 1,
  rally_number: n,
  seq: n,
  t: n,
  team: "team_a",
  player: "#7 OPP",
  action: "attack",
  result,
  point_winner: null,
  zone_from: null,
  zone_to: null,
  description: "",
  confidence: null,
});

const match = (id: string, extra: Partial<TrendMatch> = {}): TrendMatch => ({
  id,
  title: id,
  match_date: null,
  created_at: "2026-10-05T12:00:00Z",
  my_team: "team_a",
  my_player: "#7",
  stats: computeMatchStats(sampleEvents),
  ...extra,
});

describe("aggregateTrends", () => {
  it("orders by match date and falls back to the day it was added", () => {
    const { points } = aggregateTrends([
      match("b"),
      match("c", { match_date: "2026-11-01" }),
      match("a", { match_date: "2026-09-01" }),
    ]);
    expect(points.map((p) => [p.match_id, p.date])).toEqual([
      ["a", "2026-09-01"],
      ["b", "2026-10-05"],
      ["c", "2026-11-01"],
    ]);
  });

  it("computes ratios from summed counts, not from averages of ratios", () => {
    const small = computeMatchStats([attack(1, "kill")]);
    const large = computeMatchStats([1, 2, 3, 4].map((n) => attack(n, n === 1 ? "error" : "in_play")));
    const { totals, points } = aggregateTrends([match("s", { stats: small }), match("l", { stats: large })]);
    expect(points.map((p) => p.hitting_pct)).toEqual([1, -0.25]);
    expect(totals).toMatchObject({ matches: 2, attack_attempts: 5, hitting_pct: 0 });
  });

  it("matches the player by jersey number and lists what it had to skip", () => {
    const { points, skipped } = aggregateTrends([
      match("ok"),
      match("none", { my_player: null }),
      match("gone", { my_player: "#99" }),
      match("empty", { stats: null }),
    ]);
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ kills: 1, attack_attempts: 1 });
    expect(skipped.map((s) => [s.match_id, s.reason])).toEqual([
      ["none", "no_player_chosen"],
      ["gone", "player_not_found"],
      ["empty", "no_stats"],
    ]);
  });

  it("handles no matches", () => {
    expect(aggregateTrends([])).toMatchObject({
      points: [],
      totals: { matches: 0, hitting_pct: null, pass_rating: null },
    });
  });
});
