import { describe, expect, it } from "vitest";
import { emptyPlayerCounts } from "@/lib/volleyball/stats";
import type { TrendPoint } from "@/lib/volleyball/trends";
import { labelledPositions, segments, ticks, totalsOf } from "./charts";

const point = (counts: Partial<TrendPoint>): TrendPoint => ({
  match_id: "m",
  title: null,
  date: "2026-10-01",
  hitting_pct: null,
  pass_rating: null,
  ...emptyPlayerCounts(),
  ...counts,
});

describe("totalsOf", () => {
  it("weighs rates by attempts instead of averaging matches", () => {
    const totals = totalsOf([
      point({ kills: 1, attack_attempts: 1, hitting_pct: 1 }),
      point({ kills: 0, attack_attempts: 9, hitting_pct: 0 }),
    ]);
    expect(totals.matches).toBe(2);
    expect(totals.kills).toBe(1);
    expect(totals.hitting_pct).toBeCloseTo(0.1);
    expect(totals.pass_rating).toBeNull();
  });
  it("is empty for no matches", () => expect(totalsOf([]).hitting_pct).toBeNull());
});

describe("ticks", () => {
  it.each([
    [0, 3, [0, 1, 2, 3]],
    [0, 17, [0, 5, 10, 15, 20]],
    [-0.1, 0.42, [-0.2, 0, 0.2, 0.4, 0.6]],
    [0, 1, [0, 0.5, 1]],
  ])("%d to %d", (low, high, expected) => expect(ticks(low, high)).toEqual(expected));
  it("covers the range when all values are the same", () => {
    const values = ticks(0, 0);
    expect(values[0]).toBeLessThanOrEqual(0);
    expect(values.length).toBeGreaterThan(1);
  });
});

it("breaks a line where a match has no value", () => {
  expect(segments([0.1, 0.2, null, 0.3])).toEqual([[0, 1], [3]]);
  expect(segments([null])).toEqual([]);
});

it("labels the ends and never repeats a position", () => {
  expect(labelledPositions(9, 3)).toEqual([0, 4, 8]);
  expect(labelledPositions(2, 6)).toEqual([0, 1]);
  expect(labelledPositions(1, 6)).toEqual([0]);
});
