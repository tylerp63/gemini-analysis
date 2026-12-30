import { describe, expect, it } from "vitest";
import { createMatchBody } from "@/lib/contracts";
import { createBody } from "./body";
import type { Draft } from "./draft";
import { parseDraft } from "./draft";
import { defaultWindow, moveEnd, moveStart } from "./window";

describe("window", () => {
  it("starts with as much as fits", () => {
    expect(defaultWindow(5400.8, 9000)).toEqual({ start: 0, end: 5400 });
    expect(defaultWindow(12_000, 600)).toEqual({ start: 0, end: 600 });
  });
  it("keeps the length inside the limits when an end moves", () => {
    expect(moveStart({ start: 0, end: 600 }, 100, 600, 7200)).toEqual({ start: 100, end: 600 });
    expect(moveStart({ start: 1000, end: 1600 }, 200, 600, 7200)).toEqual({ start: 200, end: 800 });
    expect(moveStart({ start: 0, end: 600 }, 3000, 600, 7200)).toEqual({ start: 3000, end: 3010 });
    expect(moveEnd({ start: 0, end: 600 }, 3000, 600, 7200)).toEqual({ start: 2400, end: 3000 });
    expect(moveEnd({ start: 500, end: 600 }, 100, 600, 7200)).toEqual({ start: 90, end: 100 });
  });
  it("never leaves the video", () => {
    expect(moveStart({ start: 0, end: 100 }, 9999, 600, 100.5)).toEqual({ start: 90, end: 100 });
    expect(moveEnd({ start: 0, end: 50 }, 9999, 600, 100.5)).toEqual({ start: 0, end: 100 });
    expect(moveStart({ start: 5, end: 50 }, -20, 600, 100)).toEqual({ start: 0, end: 50 });
  });
  it("works while the length is unknown", () => {
    expect(moveStart({ start: 0, end: null }, 60, 600, null)).toEqual({ start: 60, end: null });
    expect(moveEnd({ start: 60, end: null }, 300, 600, null)).toEqual({ start: 60, end: 300 });
  });
});

const draft: Draft = {
  source: { type: "youtube", videoId: "abcdefghijk" },
  start: 60,
  end: 660,
  pay: "trial",
  playing: true,
  myName: " Harbor ",
  myColor: "White",
  jersey: "07",
  theirName: "",
  theirColor: "",
  title: "",
  date: "",
};

describe("createBody", () => {
  it("passes the shared schema and names my team and number", () => {
    expect(createMatchBody.parse(createBody(draft, true))).toMatchObject({
      source_type: "youtube",
      youtube_url: "https://www.youtube.com/watch?v=abcdefghijk",
      my_team: "team_a",
      my_player: "#7",
      team_a_hint: { name: "Harbor", jersey_color: "White" },
      team_b_hint: { name: null, jersey_color: null },
      title: null,
      match_date: null,
      trial: true,
    });
  });
  it("needs the rights confirmation", () => {
    expect(createMatchBody.safeParse(createBody(draft, false)).success).toBe(false);
  });
  it("leaves the player out for someone who only watches, and the link out for a file", () => {
    const body = createBody(
      { ...draft, playing: false, source: { type: "upload", fileName: "a.mp4", size: 5 } },
      true,
    );
    expect(body).toMatchObject({ my_team: null, my_player: null, source_type: "upload" });
    expect(createMatchBody.safeParse(body).success).toBe(true);
  });
});

it("ignores a damaged draft", () => {
  expect(parseDraft(JSON.stringify(draft))).toEqual(draft);
  expect(parseDraft("{")).toBeNull();
  expect(parseDraft('{"start":"x"}')).toBeNull();
});
