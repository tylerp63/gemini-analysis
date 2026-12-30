import { describe, expect, it } from "vitest";
import { checkAge } from "./age";

const now = new Date("2026-12-30T18:00:00Z");
const birth = (text: string) => {
  const [year, month, day] = text.split("-").map(Number) as [number, number, number];
  return { year, month, day };
};

describe("checkAge", () => {
  it.each([
    ["1990-06-15", "ok"],
    ["2013-12-30", "ok"],
    ["2013-12-31", "under_age"],
    ["2020-01-01", "under_age"],
    ["2026-12-30", "under_age"],
    ["2027-06-01", "invalid"],
    ["2010-02-30", "invalid"],
    ["2010-13-01", "invalid"],
    ["2010-00-10", "invalid"],
    ["1880-01-01", "invalid"],
    ["0099-01-01", "invalid"],
  ])("%s -> %s", (value, verdict) => expect(checkAge(birth(value), now)).toBe(verdict));

  it("waits until the birthday has arrived everywhere", () => {
    const turning = birth("2013-12-31");
    expect(checkAge(turning, new Date("2026-12-31T06:00:00Z"))).toBe("under_age");
    expect(checkAge(turning, new Date("2026-12-31T12:00:00Z"))).toBe("ok");
  });

  it("treats 29 February as 1 March in other years", () => {
    const leap = birth("2012-02-29");
    expect(checkAge(leap, new Date("2025-02-28T20:00:00Z"))).toBe("under_age");
    expect(checkAge(leap, new Date("2025-03-01T20:00:00Z"))).toBe("ok");
  });

  it("rejects text and fractions", () => {
    expect(checkAge({ year: Number.NaN, month: 1, day: 1 }, now)).toBe("invalid");
    expect(checkAge({ year: 2000.5, month: 1, day: 1 }, now)).toBe("invalid");
  });
});
