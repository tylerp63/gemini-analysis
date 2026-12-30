import { describe, expect, it } from "vitest";
import { sampleEvents } from "@/lib/volleyball";
import { csvCell, eventsToCsv } from "./csv";

describe("csvCell", () => {
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1", "  =1", "\n@x", "＝1"])(
    "defuses %j",
    (value) => {
      expect(csvCell(value).replace(/^"/, "")).toMatch(/^'/);
    },
  );

  it("quotes commas, quotes and line breaks, also after defusing", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"');
  });

  it("leaves ordinary text, numbers and empty values alone", () => {
    expect(csvCell("#12 OH")).toBe("#12 OH");
    expect(csvCell(-1.5)).toBe("-1.5");
    expect(csvCell(null)).toBe("");
  });
});

describe("eventsToCsv", () => {
  it("writes a header and one row per contact with the running score", () => {
    const csv = eventsToCsv(
      sampleEvents.map((event) => ({ ...event, source: "ai" })),
      { team_a: "=EVIL", team_b: "Sierra, Ridge" },
    );
    expect(csv.startsWith("\uFEFFset,rally,time,")).toBe(true);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(sampleEvents.length + 1);
    expect(lines[1]).toContain(",'=EVIL,#9 S,serve,in_play,");
    expect(lines.at(-1)).toContain('"Sierra, Ridge",#8 OH,attack,kill,"Sierra, Ridge",5,3,4,4,,ai,no,');
  });

  it("leaves deleted contacts out", () => {
    const [first, ...rest] = sampleEvents;
    const csv = eventsToCsv(
      [{ ...first!, deleted_at: "2026-01-01" }, ...rest].map((e) => ({ ...e, source: "ai" })),
      { team_a: "A", team_b: "B" },
    );
    expect(csv.trimEnd().split("\r\n")).toHaveLength(sampleEvents.length);
  });
});
