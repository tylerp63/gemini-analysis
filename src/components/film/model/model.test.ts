import { needsReview } from "@/lib/volleyball";
import { describe, expect, it } from "vitest";
import { createEventBody, createHighlightBody } from "@/lib/contracts";
import {
  computeMatchStats,
  playerKey,
  sampleEvents,
  sampleMatch,
  scoreEvents,
  type VolleyballEvent,
} from "@/lib/volleyball";
import { teamViews } from "../types";
import { buildClips, clipLimitError, presets, reelStep, totalSeconds } from "./clips";
import { shotsFor, zoneCenter, zoneTotals } from "./court";
import { applyOps, changedFields, draftEvent, patchEvent } from "./edits";
import { longestRuns, setFlows } from "./momentum";
import {
  contactAt,
  groupByRally,
  isPlayKind,
  matchesFilter,
  NO_FILTER,
  previousRallyIndex,
  rallyIndexAt,
  skipDeadTime,
} from "./plays";

const stats = computeMatchStats(sampleEvents);
const scored = scoreEvents(sampleEvents);
const teams = teamViews(sampleMatch);
const bounds = { start: 0, end: 48 };

describe("plays", () => {
  it("lists exactly the contacts each box score number counts", () => {
    for (const line of stats.players) {
      const count = (kind: Parameters<typeof isPlayKind>[1]) =>
        scored.filter((event) =>
          matchesFilter(event, { ...NO_FILTER, team: line.team, player: line.key, kind }),
        ).length;
      expect(count("kill")).toBe(line.kills);
      expect(count("attack_error")).toBe(line.attack_errors);
      expect(count("attack")).toBe(line.attack_attempts);
      expect(count("assist")).toBe(line.assists);
      expect(count("ace")).toBe(line.aces);
      expect(count("service_error")).toBe(line.service_errors);
      expect(count("serve")).toBe(line.serve_attempts);
      expect(count("receive")).toBe(line.receptions);
      expect(count("dig")).toBe(line.digs);
      expect(count("stuff_block")).toBe(line.stuff_blocks);
      expect(count("block_touch")).toBe(line.block_touches);
      expect(count("earned")).toBe(line.points_contributed);
    }
  });

  it("asks for review only when the AI was unsure and nobody has checked", () => {
    const event = { ...sampleEvents[0]!, confidence: 0.4 };
    expect(needsReview(event)).toBe(true);
    expect(needsReview({ ...event, edited_at: "2026-01-01" })).toBe(false);
    expect(needsReview({ ...event, confidence: 0.9 })).toBe(false);
    expect(needsReview({ ...event, confidence: null })).toBe(false);
  });

  it("keeps every contact in its rally", () => {
    const groups = groupByRally(scored, stats.rallies);
    expect(groups).toHaveLength(8);
    expect(groups.flatMap((group) => group.events)).toHaveLength(33);
  });

  it("finds the rally and contact on screen", () => {
    expect(rallyIndexAt(stats.rallies, -5)).toBe(-1);
    expect(rallyIndexAt(stats.rallies, 5.2)).toBe(1);
    expect(rallyIndexAt(stats.rallies, 100)).toBe(7);
    expect(contactAt(scored, 0)).toBeNull();
    expect(contactAt(scored, 2.3)?.id).toBe("sample-02");
  });

  it("goes back to the start of a rally first, then to the one before", () => {
    expect(previousRallyIndex(stats.rallies, 10)).toBe(1);
    expect(previousRallyIndex(stats.rallies, 5.5)).toBe(0);
    expect(previousRallyIndex(stats.rallies, 0)).toBe(0);
  });

  it("skips only long gaps between rallies", () => {
    const [first, second] = stats.rallies;
    const spread = [first!, { ...second!, start_t: 60, end_t: 70 }];
    expect(skipDeadTime(spread, 2)).toBeNull();
    expect(skipDeadTime(spread, 10)).toBe(58.5);
    expect(skipDeadTime(spread, 58)).toBeNull();
    expect(skipDeadTime(spread, 90)).toBeNull();
  });
});

describe("edits", () => {
  const body = createEventBody.parse({
    set_number: 1, rally_number: 3, t: 15, team: "team_a", action: "attack", result: "kill",
  });

  it("lays changes over saved contacts and drops them cleanly", () => {
    const draft = draftEvent("1", body);
    const ops = [
      { id: "1", kind: "create" as const, event: draft },
      { id: "2", kind: "update" as const, eventId: "sample-04", patch: { player: "#99" } },
      { id: "3", kind: "delete" as const, eventId: "sample-33" },
    ];
    const shown = applyOps(sampleEvents, ops);
    expect(shown).toHaveLength(33);
    expect(shown.find((event) => event.id === "sample-04")?.player).toBe("#99");
    expect(shown.some((event) => event.id === "sample-33")).toBe(false);
    // The second change failed: only it goes away.
    const after = applyOps(sampleEvents, [ops[0]!, ops[2]!]);
    expect(after.find((event) => event.id === "sample-04")?.player).toBe("#15 MB");
    expect(after).toHaveLength(33);
    expect(applyOps(sampleEvents, [])).toBe(sampleEvents);
  });

  it("clears a stale point winner the way the server does", () => {
    const kill = sampleEvents[3]!;
    expect(patchEvent(kill, { result: "error" }).point_winner).toBeNull();
    expect(patchEvent(kill, { result: "kill" }).point_winner).toBe("team_b");
    expect(patchEvent(kill, { result: "error", point_winner: "team_a" }).point_winner).toBe("team_a");
    expect(patchEvent(kill, { player: "#1" }).point_winner).toBe("team_b");
    const corrected = applyOps(sampleEvents, [
      { id: "1", kind: "update", eventId: kill.id, patch: { result: "error" } },
    ]);
    expect(computeMatchStats(corrected).teams.team_b.kills).toBe(stats.teams.team_b.kills - 1);
    expect(computeMatchStats(corrected).teams.team_a.points_won).toBe(6);
  });

  it("moves the point when the owner names the winner", () => {
    // The kill that ended rally 1 holds the point. Say on an earlier contact that team A won it.
    const moved = applyOps(sampleEvents, [
      { id: "1", kind: "update", eventId: "sample-02", patch: { point_winner: "team_a" } },
    ]);
    expect(moved.find((event) => event.id === "sample-04")?.point_winner).toBeNull();
    expect(moved.find((event) => event.id === "sample-11")?.point_winner).toBe("team_a");
    expect(computeMatchStats(moved).sets[0]).toMatchObject({ team_a: 6, team_b: 2 });
  });

  describe("a contact that decides a rally the AI gave to the other team", () => {
    // Rally 1: serve, receive, set, then the kill that holds the point for team B.
    const rally = sampleEvents.filter((event) => event.rally_number === 1);
    const missed = (change = {}) =>
      draftEvent("1", { ...body, rally_number: 1, t: rally.at(-1)!.t + 1, ...change });
    const add = (events: readonly VolleyballEvent[], change = {}) =>
      computeMatchStats(applyOps(events, [{ id: "1", kind: "create", event: missed(change) }])).rallies[0]!
        .point_winner;

    it("takes the point when it is added", () => {
      expect(add(rally)).toBe("team_a");
      expect(add(rally, { team: "team_b", result: "error" })).toBe("team_a");
    });

    it("takes the point when another contact is changed to one", () => {
      const last = { ...rally[0]!, id: "last", t: rally.at(-1)!.t + 1, action: "attack" as const, team: "team_a" as const };
      const change = (patch: object) =>
        computeMatchStats(applyOps([...rally, last], [{ id: "1", kind: "update", eventId: "last", patch }]))
          .rallies[0]!.point_winner;
      expect(change({ result: "kill" })).toBe("team_a");
      expect(change({ player: "#1" })).toBe("team_b");
      expect(change({ result: "blocked" })).toBe("team_b");
    });

    it("leaves later winners, other rallies and undecided contacts alone", () => {
      expect(add(rally, { t: rally[0]!.t })).toBe("team_b");
      expect(add(rally, { rally_number: 2 })).toBe("team_b");
      expect(add(rally, { result: "in_play" })).toBe("team_b");
    });

    it("gives the point back when the correction is undone or moved", () => {
      const winners = (...ops: Parameters<typeof applyOps>[1]) =>
        computeMatchStats(
          applyOps(sampleEvents.filter((event) => event.rally_number <= 2), [
            { id: "1", kind: "create", event: { ...missed(), id: "added" } },
            ...ops,
          ]),
        ).rallies.map((item) => item.point_winner);
      const second = sampleEvents.filter((event) => event.rally_number === 2).at(-1)!;
      expect(winners()).toEqual(["team_a", "team_a"]);
      expect(winners({ id: "2", kind: "delete", eventId: "added" })).toEqual(["team_b", "team_a"]);
      expect(winners({ id: "2", kind: "update", eventId: "added", patch: { result: "in_play" } })[0]).toBe("team_b");
      const moved = { rally_number: 2, t: second.t + 1, team: "team_b" as const };
      expect(winners({ id: "2", kind: "update", eventId: "added", patch: moved })).toEqual(["team_b", "team_b"]);
    });

    it("keeps a winner that the owner named", () => {
      const receive = rally[1]!;
      const named = applyOps(rally, [
        { id: "1", kind: "update", eventId: receive.id, patch: { point_winner: "team_b" } },
      ]);
      expect(add(named)).toBe("team_b");
      expect(add([...rally.slice(0, -1), { ...rally.at(-1)!, source: "user" } as VolleyballEvent])).toBe("team_b");
      // Checking the AI's contact, or fixing its player, does not make its winner the owner's.
      const checked = applyOps(rally, [
        { id: "1", kind: "update", eventId: rally.at(-1)!.id, patch: { player: "#1" } },
      ]);
      expect(add(checked)).toBe("team_a");
    });
  });

  it("sends only what changed", () => {
    const event: VolleyballEvent = sampleEvents[3]!;
    const same = createEventBody.parse({
      set_number: 1, rally_number: 1, t: event.t, team: event.team, player: event.player,
      action: event.action, result: event.result, point_winner: event.point_winner,
      zone_from: event.zone_from, zone_to: event.zone_to, description: event.description,
    });
    expect(changedFields(event, same)).toBeNull();
    expect(changedFields(event, { ...same, player: "  ", zone_to: 5 })).toEqual({ player: null, zone_to: 5 });
    // The server drops the winner when the outcome changes, so a winner that stays is sent again.
    expect(changedFields(event, { ...same, result: "error" })).toEqual({ result: "error", point_winner: "team_b" });
  });
});

describe("clips", () => {
  it("covers each play, joins overlaps and stays inside the video", () => {
    const kills = scored.filter((event) => isPlayKind(event, "kill"));
    const clips = buildClips(kills, stats.rallies, teams, "play", bounds);
    for (const kill of kills) expect(clips.some((clip) => clip.start <= kill.t && clip.end > kill.t)).toBe(true);
    for (const [index, clip] of clips.entries()) {
      expect(clip.start).toBeGreaterThanOrEqual(index ? clips[index - 1]!.end : 0);
      expect(clip.end).toBeLessThanOrEqual(48);
    }
    expect(createHighlightBody.safeParse({ clips: clips.map(({ start, end, label }) => ({ start, end, label })) }).success).toBe(true);
    expect(clips[0]!.label).toBe("#15 MB kill");
  });

  it("explains limits", () => {
    const clip = { start: 0, end: 20, label: "" };
    expect(clipLimitError([])).toMatch(/at least one/);
    expect(clipLimitError([clip])).toBeNull();
    expect(clipLimitError(Array.from({ length: 41 }, () => clip))).toMatch(/40/);
    expect(clipLimitError(Array.from({ length: 31 }, () => clip))).toMatch(/10 minutes/);
    expect(totalSeconds([clip, clip])).toBe(40);
  });

  it("puts the owner's plays first and leaves out empty reels", () => {
    const mine = presets(scored, stats, teams, { team: "team_a", player: "#12" });
    expect(mine[0]).toMatchObject({ id: "mine", count: 1 });
    expect(mine.every((preset) => preset.count > 0)).toBe(true);
    expect(presets([], computeMatchStats([]), teams, { team: null, player: null })).toEqual([]);
  });

  it("moves through a reel and stops when the viewer leaves it", () => {
    const clips = [{ start: 10, end: 15, label: "" }, { start: 30, end: 35, label: "" }];
    expect(reelStep(clips, 0, 12)).toEqual({ action: "stay" });
    expect(reelStep(clips, 0, 15.1)).toEqual({ action: "next", index: 1 });
    expect(reelStep(clips, 1, 35)).toEqual({ action: "end" });
    expect(reelStep(clips, 0, 300)).toEqual({ action: "end" });
  });
});

describe("court", () => {
  it("counts shots by zone", () => {
    const { shots, unplaced } = shotsFor(scored, { team: "team_b", skill: "attack", player: null, set: null }, playerKey);
    expect(shots).toHaveLength(stats.teams.team_b.attack_attempts);
    expect(unplaced).toBe(0);
    const totals = zoneTotals(shots, "zone_from");
    expect(totals[4]).toMatchObject({ count: 2, won: 1, lost: 1, share: 0.5 });
  });

  it("mirrors the opponent across the net", () => {
    expect(zoneCenter(1, "own")).toEqual({ x: 7.5, y: 15 });
    expect(zoneCenter(1, "opponent")).toEqual({ x: 1.5, y: 3 });
    expect(zoneCenter(4, "opponent")).toEqual({ x: 7.5, y: 7 });
  });
});

describe("momentum", () => {
  it("tracks the lead in each set and finds runs", () => {
    const [flow] = setFlows(stats.rallies);
    expect(flow!.lead).toEqual([0, -1, 0, 1, 2, 1, 2, 3, 2]);
    expect(flow!.final).toEqual({ team_a: 5, team_b: 3 });
    expect(longestRuns(stats.rallies)).toEqual([
      expect.objectContaining({ team: "team_a", points: 3, from: { team_a: 0, team_b: 1 }, to: { team_a: 3, team_b: 1 } }),
    ]);
  });
});
