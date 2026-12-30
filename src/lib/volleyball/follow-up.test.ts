import { describe, expect, it } from "vitest";
import { followUpText } from "./advice-text";
import { compareCounts, focusHistory, type FocusMatch, followUp } from "./follow-up";
import type { PlayerFocusLine, Skill, SkillCounts } from "./types";

const counts = (trouble: number, attempts: number, left_out = 0, left_out_trouble = 0): SkillCounts => ({
  attempts, trouble, left_out, left_out_trouble,
});

describe("compareCounts", () => {
  it.each([
    [counts(6, 12), counts(2, 12), "better"],
    [counts(2, 12), counts(6, 12), "worse"],
    [counts(4, 12), counts(4, 12), "same"],
    // Ten points apart is noise with ten attempts, and a real change with four hundred.
    [counts(4, 10), counts(3, 10), "same"],
    [counts(160, 400), counts(120, 400), "better"],
    [counts(160, 400), counts(124, 400), "same"],
    [counts(6, 7), counts(0, 20), "unclear"],
    [counts(6, 12), counts(0, 7), "unclear"],
    [counts(0, 0), counts(0, 0), "unclear"],
    [counts(0, 10), counts(0, 10), "same"],
    [counts(10, 10), counts(0, 10), "better"],
  ] as const)("%o then %o is %s", (last, now, verdict) => {
    expect(compareCounts(last, now)).toBe(verdict);
  });

  it("gives no answer when the uncertain plays could change it", () => {
    // Six misses the AI was unsure about made this the focus. Without them the player would seem to have got worse.
    expect(compareCounts(counts(0, 10, 6, 6), counts(2, 10))).toBe("unclear");
    expect(compareCounts(counts(6, 12, 1, 1), counts(1, 12, 1, 0))).toBe("better");
  });
});

const line = (focus: Skill | null, skills: PlayerFocusLine["skills"], enough = true): PlayerFocusLine => ({
  team: "team_a", key: "#12", enough, waiting: false, focus, skills,
});
const match = (id: string, date: string | null, lines: PlayerFocusLine[] | null, extra: Partial<FocusMatch> = {}): FocusMatch => ({
  id, title: id, match_date: date, created_at: `2026-12-${id.padStart(2, "0")}T00:00:00Z`, is_simulated: false,
  my_team: "team_a", my_player: "12", focus: lines, ...extra,
});

describe("focusHistory", () => {
  it("compares each match with the last focus before it, by match date", () => {
    const history = focusHistory([
      match("3", "2026-10-03", [line(null, { serve: counts(3, 10) })]),
      match("2", "2026-10-02", [line("receive", { serve: counts(1, 12), receive: counts(8, 16) })]),
      match("1", "2026-10-01", [line("serve", { serve: counts(6, 12) })]),
      match("4", "2026-10-04", [line("serve", { serve: counts(3, 9), receive: counts(2, 14) })]),
    ]);
    expect(history.map((entry) => [entry.match_id, entry.skill, entry.followUp?.last.skill, entry.followUp?.verdict])).toEqual([
      ["1", "serve", undefined, undefined],
      ["2", "receive", "serve", "better"],
      // No receive contacts here, so nothing to compare. The focus carries over to the match after.
      ["3", null, "receive", "unclear"],
      ["4", "serve", "receive", "better"],
    ]);
  });

  it("explains matches without a focus and never mixes simulated matches with real ones", () => {
    const history = focusHistory([
      match("1", null, [line("serve", { serve: counts(6, 12) })], { is_simulated: true }),
      match("2", null, [line("serve", { serve: counts(1, 12) })]),
      match("3", null, [line(null, {}, false)]),
      match("4", null, [line("serve", {})], { my_player: null }),
      match("5", null, [line("serve", {})], { my_player: "#9" }),
      match("6", null, null),
    ]);
    expect(history.map((entry) => entry.state)).toEqual(["ready", "ready", "too_few", "no_player", "not_found", "not_found"]);
    expect(history[1]!.followUp).toBeNull();
    expect(history[3]!.followUp).toBeNull();
  });

  it("is empty without matches", () => expect(focusHistory([])).toEqual([]));
});

it("says what was counted and what was left out", () => {
  const last = { match_id: "1", title: "A", date: "2026-10-01", skill: "serve" as const, counts: counts(6, 12) };
  expect(followUpText(followUp(last, { serve: counts(2, 12, 1) }))).toEqual([
    "Last time: 6 of your 12 serves missed.",
    "This match: 2 of your 12 serves missed.",
    "1 uncertain play is not counted here.",
  ]);
  expect(followUpText(followUp(last, {}))).toContain("This match: no clear plays of this kind.");
});
