import { describe, expect, it } from "vitest";
import mvp from "./__fixtures__/mvp-sample-stats.json";
import { sampleEvents } from "./sample-match";
import { computeMatchStats, playerKey, scoreEvents } from "./stats";
import type { EventAction, EventResult, TeamId, VolleyballEvent } from "./types";

let nextId = 0;
function contact(
  team: TeamId,
  action: EventAction,
  result: EventResult,
  extra: Partial<VolleyballEvent> = {},
): VolleyballEvent {
  nextId += 1;
  return {
    id: `e${nextId}`,
    set_number: 1,
    rally_number: 1,
    seq: nextId,
    t: nextId,
    team,
    player: null,
    action,
    result,
    point_winner: null,
    zone_from: null,
    zone_to: null,
    description: "",
    confidence: null,
    ...extra,
  };
}

/** One serve per rally, won by the given team on an ace or a service error. */
function rally(winner: TeamId, set = 1, number = ++nextId): VolleyballEvent {
  return contact("team_a", "serve", winner === "team_a" ? "ace" : "error", {
    set_number: set,
    rally_number: number,
  });
}

describe("one point per rally", () => {
  it("counts an ace and the matching reception error once", () => {
    const stats = computeMatchStats([
      contact("team_a", "serve", "ace", { player: "#4" }),
      contact("team_b", "receive", "error", { player: "#9" }),
    ]);
    expect(stats.teams.team_a.points_won).toBe(1);
    expect(stats.teams.team_b.points_won).toBe(0);
    expect(stats.teams.team_a.earned_points).toBe(1);
    expect(stats.players.find((p) => p.key === "#4")?.points_contributed).toBe(1);
    expect(stats.rallies).toHaveLength(1);
  });

  it("counts a kill and the dig error once and credits the hitter", () => {
    const stats = computeMatchStats([
      contact("team_b", "attack", "kill", { player: "#7" }),
      contact("team_a", "dig", "error"),
    ]);
    expect(stats.sets).toEqual([{ set_number: 1, team_a: 0, team_b: 1, winner: null }]);
    expect(stats.teams.team_b).toMatchObject({ earned_points: 1, points_from_opponent: 0 });
    expect(stats.players[0]?.points_contributed).toBe(1);
  });

  it("uses the last explicit winner when contacts disagree", () => {
    const events = [
      contact("team_a", "attack", "kill", { point_winner: "team_a" }),
      contact("team_b", "block", "stuff_block", { point_winner: "team_b" }),
    ];
    const scored = scoreEvents(events);
    expect(scored.map((e) => e.point_winner)).toEqual([null, "team_b"]);
    expect(scored.at(-1)).toMatchObject({ score_team_a: 0, score_team_b: 1 });
  });

  it("lets an explicit winner override the inferred one", () => {
    const stats = computeMatchStats([
      contact("team_a", "serve", "error", { point_winner: "team_a" }),
    ]);
    expect(stats.teams.team_a.points_won).toBe(1);
    expect(stats.teams.team_b.points_won).toBe(0);
  });

  it("gives an error to the other team", () => {
    const stats = computeMatchStats([contact("team_a", "attack", "error")]);
    expect(stats.teams.team_b).toMatchObject({
      points_won: 1,
      earned_points: 0,
      points_from_opponent: 1,
    });
  });

  it("gives a rally that ends on a blocked attack to the blockers", () => {
    const stats = computeMatchStats([contact("team_a", "attack", "blocked")]);
    expect(stats.teams.team_b.points_won).toBe(1);
  });

  it("does not end a rally on a blocked attack that was covered", () => {
    const stats = computeMatchStats([
      contact("team_a", "attack", "blocked"),
      contact("team_a", "dig", "dig_success"),
    ]);
    expect(stats.rallies[0]?.point_winner).toBeNull();
    expect(stats.coverage.undecided_rallies).toBe(1);
  });

  it("never awards more points than rallies, whatever the tags", () => {
    const actions: [EventAction, EventResult][] = [
      ["serve", "ace"],
      ["receive", "error"],
      ["attack", "kill"],
      ["dig", "error"],
      ["block", "stuff_block"],
      ["attack", "error"],
    ];
    const events = Array.from({ length: 300 }, (_, i) => {
      const [action, result] = actions[(i * 7) % actions.length]!;
      return contact(i % 3 ? "team_a" : "team_b", action, result, {
        rally_number: 1 + Math.floor(i / 5),
        point_winner: i % 4 ? null : i % 8 ? "team_a" : "team_b",
      });
    });
    const stats = computeMatchStats(events);
    const { team_a: a, team_b: b } = stats.teams;
    expect(a.points_won + b.points_won).toBe(60);
    expect(a.earned_points).toBeLessThanOrEqual(a.points_won);
    expect(b.earned_points).toBeLessThanOrEqual(b.points_won);
    expect(scoreEvents(events).filter((e) => e.point_winner)).toHaveLength(60);
  });
});

describe("order, sets and runs", () => {
  it("sorts by set and time, breaks ties by seq, and leaves the input alone", () => {
    const events = [
      contact("team_a", "attack", "kill", { id: "c", t: 5, seq: 3 }),
      contact("team_a", "set", "assist", { id: "b", t: 5, seq: 2 }),
      contact("team_b", "serve", "in_play", { id: "a", t: 1, seq: 9 }),
    ];
    const before = structuredClone(events);
    expect(scoreEvents(events).map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(events).toEqual(before);
  });

  it("keeps rallies with the same number in different sets apart and restarts the score", () => {
    const stats = computeMatchStats([rally("team_a", 1, 1), rally("team_b", 2, 1)]);
    expect(stats.sets).toMatchObject([
      { set_number: 1, team_a: 1, team_b: 0 },
      { set_number: 2, team_a: 0, team_b: 1 },
    ]);
    expect(stats.rallies[1]).toMatchObject({ score_team_a: 0, score_team_b: 1 });
  });

  it("does not carry a run into the next set", () => {
    const stats = computeMatchStats([
      rally("team_a", 1),
      rally("team_a", 1),
      rally("team_a", 2),
    ]);
    expect(stats.teams.team_a.longest_run).toBe(2);
  });

  it("names a set winner only for a legal final score", () => {
    const play = (set: number, a: number, b: number) => [
      ...Array.from({ length: b }, () => rally("team_b", set)),
      ...Array.from({ length: a }, () => rally("team_a", set)),
    ];
    const winners = (events: VolleyballEvent[]) => computeMatchStats(events).sets.map((s) => s.winner);
    expect(winners([...play(1, 25, 23), ...play(2, 25, 24), ...play(3, 26, 24), ...play(5, 15, 9)])).toEqual(
      ["team_a", null, "team_a", "team_a"],
    );
    expect(computeMatchStats(play(1, 20, 25)).sets_won).toEqual({ team_a: 0, team_b: 1 });
  });

  describe("the deciding third set of a best-of-3", () => {
    const play = (set: number, a: number, b: number) => [
      ...Array.from({ length: b }, () => rally("team_b", set)),
      ...Array.from({ length: a }, () => rally("team_a", set)),
    ];
    const split = [...play(1, 25, 20), ...play(2, 20, 25)];
    const third = (events: VolleyballEvent[]) => computeMatchStats(events).sets[2]!.winner;

    it.each([
      [15, 11, "team_a"],
      [11, 15, "team_b"],
      [17, 15, "team_a"],
      [15, 14, null],
      [18, 12, null],
      [14, 12, null],
    ])("%i-%i -> %s", (a, b, winner) => expect(third([...split, ...play(3, a, b)])).toBe(winner));

    it("counts it in the sets won", () => {
      const stats = computeMatchStats([...split, ...play(3, 15, 11)]);
      expect(stats.sets_won).toEqual({ team_a: 2, team_b: 1 });
    });

    it("needs it to be the last set, with the first two split", () => {
      expect(third([...split, ...play(3, 15, 11), ...play(4, 1, 0)])).toBeNull();
      expect(third([...play(1, 25, 20), ...play(2, 25, 20), ...play(3, 15, 11)])).toBeNull();
      expect(third([...play(1, 25, 20), ...play(2, 10, 12), ...play(3, 15, 11)])).toBeNull();
    });
  });

  it("ignores deleted contacts", () => {
    const stats = computeMatchStats([
      contact("team_a", "attack", "kill", { deleted_at: "2026-01-01T00:00:00Z" }),
    ]);
    expect(stats.coverage.event_count).toBe(0);
    expect(stats.rallies).toEqual([]);
  });

  it("handles an empty match without dividing by zero", () => {
    const stats = computeMatchStats([]);
    expect(stats.teams.team_a).toMatchObject({ hitting_pct: null, sideout_pct: null, pass_rating: null });
    expect(stats.coverage.average_confidence).toBeNull();
    expect(JSON.stringify(stats)).not.toContain("NaN");
  });
});

describe("rates", () => {
  it("averages only graded receptions", () => {
    const stats = computeMatchStats([
      contact("team_b", "receive", "pass_3", { player: "#1" }),
      contact("team_b", "receive", "in_play", { player: "#1" }),
      contact("team_b", "receive", "error", { player: "#1" }),
    ]);
    expect(stats.teams.team_b).toMatchObject({
      receptions: 3,
      rated_receptions: 2,
      pass_0_count: 1,
      pass_rating: 1.5,
    });
    expect(stats.players[0]).toMatchObject({ reception_errors: 1, pass_rating: 1.5 });
  });

  it("counts blocked swings as attack errors", () => {
    const stats = computeMatchStats([
      contact("team_a", "attack", "kill", { rally_number: 1 }),
      contact("team_a", "attack", "blocked", { rally_number: 2 }),
      contact("team_a", "attack", "blocked", { rally_number: 3 }),
    ]);
    expect(stats.teams.team_a).toMatchObject({ hitting_pct: -0.333, kill_pct: 33.3, blocked_attacks: 2 });
  });

  it("separates first-ball sideouts from longer rallies", () => {
    const opening = (n: number) => [
      contact("team_a", "serve", "in_play", { rally_number: n }),
      contact("team_b", "receive", "pass_3", { rally_number: n }),
    ];
    const stats = computeMatchStats([
      ...opening(1),
      contact("team_b", "attack", "kill", { rally_number: 1 }),
      ...opening(2),
      contact("team_a", "dig", "dig_success", { rally_number: 2 }),
      contact("team_b", "attack", "kill", { rally_number: 2 }),
    ]);
    expect(stats.teams.team_b).toMatchObject({ sideouts_won: 2, sideout_pct: 100, first_ball_sideouts: 1 });
    expect(stats.teams.team_a).toMatchObject({ break_point_opportunities: 2, break_point_pct: 0 });
  });

  it("reports confidence and corrections", () => {
    const stats = computeMatchStats([
      contact("team_a", "serve", "in_play", { confidence: 0.4 }),
      contact("team_b", "serve", "in_play", { confidence: 0.6, edited_at: null }),
      contact("team_b", "receive", "pass_2", { confidence: 0.2, edited_at: "2026-01-01T00:00:00Z" }),
      contact("team_b", "set", "in_play"),
    ]);
    expect(stats.coverage).toMatchObject({
      low_confidence_count: 1,
      average_confidence: 0.4,
      corrected_count: 1,
    });
  });
});

describe("playerKey", () => {
  it.each([
    ["#12", "#12"],
    ["#12 OH", "#12"],
    ["12", "#12"],
    ["No. 7", "#7"],
    ["OH #07", "#7"],
    ["Jordan", "jordan"],
    ["Player 3", "player 3"],
    ["unknown", null],
    ["  ", null],
    [null, null],
  ])("%j -> %j", (input, expected) => expect(playerKey(input)).toBe(expected));

  it("merges labels with the same jersey within a team only", () => {
    const stats = computeMatchStats([
      contact("team_a", "dig", "dig_success", { player: "#12" }),
      contact("team_a", "dig", "dig_success", { player: "#12 OH" }),
      contact("team_b", "dig", "dig_success", { player: "#12" }),
    ]);
    expect(stats.players.map((p) => [p.team, p.player, p.digs])).toEqual([
      ["team_a", "#12 OH", 2],
      ["team_b", "#12", 1],
    ]);
  });
});

describe("parity with the MVP on the sample match", () => {
  const stats = computeMatchStats(sampleEvents);

  it("has 33 contacts in 8 rallies, 5-3", () => {
    expect(stats.coverage).toMatchObject({ event_count: 33, rally_count: 8, undecided_rallies: 0 });
    expect(stats.sets).toEqual([{ set_number: 1, team_a: 5, team_b: 3, winner: null }]);
  });

  it("gives every contact the same winner and running score", () => {
    expect(
      scoreEvents(sampleEvents).map(({ id, point_winner, score_team_a, score_team_b }) => ({
        id,
        point_winner,
        score_team_a,
        score_team_b,
      })),
    ).toEqual(mvp.events);
  });

  it("matches the MVP's rallies", () => {
    expect(stats.rallies).toHaveLength(mvp.rallies.length);
    stats.rallies.forEach((rally, i) => {
      const old = mvp.rallies[i]!;
      expect(rally).toMatchObject({
        rally_number: old.rally_number,
        start_t: old.start_seconds,
        end_t: old.end_seconds,
        serving_team: old.serving_team,
        point_winner: old.point_winner,
        is_sideout: old.is_sideout,
        touch_count: old.touch_count,
        score_team_a: old.score_team_a,
        score_team_b: old.score_team_b,
      });
    });
  });

  it("matches the MVP's team totals, apart from one MVP mistake", () => {
    expect(stats.teams.team_a).toMatchObject(mvp.team_a);
    // The MVP called rally 8 a first-ball sideout even though the servers dug the ball first.
    expect(stats.teams.team_b).toMatchObject({ ...mvp.team_b, first_ball_sideouts: 1 });
    expect(mvp.team_b.first_ball_sideouts).toBe(2);
  });

  it("matches the MVP's player lines", () => {
    expect(stats.players).toHaveLength(mvp.players.length);
    for (const old of mvp.players) {
      const line = stats.players.find((p) => p.team === old.team && p.player === old.player);
      expect(line).toMatchObject({
        ...old,
        // The MVP wrote 0 where there was nothing to measure.
        hitting_pct: old.attack_attempts ? old.hitting_pct : null,
        pass_rating: old.receptions ? old.pass_rating : null,
      });
    }
  });
});
