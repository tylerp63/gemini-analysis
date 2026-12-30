import { describe, expect, it } from "vitest";
import { formatHittingPct, formatPercent, formatRating, formatTimestamp, parseTimestamp } from "./format";

describe("timestamps", () => {
  it.each([
    [0, "00:00"],
    [59.9, "00:59"],
    [75, "01:15"],
    [3675, "01:01:15"],
    [-4, "00:00"],
    [Number.NaN, "00:00"],
  ])("formats %d as %s", (value, text) => expect(formatTimestamp(value)).toBe(text));

  it.each([
    ["75", 75],
    ["12.5s", 12.5],
    ["1:15", 75],
    ["01:01:15", 3675],
    ["1:75", null],
    ["abc", null],
    ["", null],
  ])("parses %j as %j", (text, value) => expect(parseTimestamp(text)).toBe(value));
});

describe("numbers", () => {
  it("writes hitting percentage the volleyball way", () => {
    expect([0.345, -0.12, 1, 0, null].map(formatHittingPct)).toEqual([
      ".345",
      "-.120",
      "1.000",
      ".000",
      "–",
    ]);
  });
  it("trims whole percentages", () => {
    expect([50, 66.7, null].map(formatPercent)).toEqual(["50%", "66.7%", "–"]);
    expect(formatRating(2.5)).toBe("2.50");
  });
});
