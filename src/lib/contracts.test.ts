import { describe, expect, it } from "vitest";
import {
  analysisResultSchema,
  callbackSchema,
  createEventBody,
  createHighlightBody,
  createMatchBody,
  dispatchSchema,
  parseWorkerResult,
  parseYouTubeId,
  patchEventBody,
  patchMatchBody,
  playbackOffset,
  WORKER_CALLBACK_MAX_BYTES,
} from "./contracts";
import { sampleEvents, sampleMatch } from "./volleyball/sample-match";

const JOB = "0b8f7a2e-4f0b-4f0e-9a51-0b1f5a3f3c11";
const base = {
  source_type: "youtube",
  youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  window_start: 0,
  window_end: 600,
  rights_confirmed: true,
};
const fieldsOf = (value: unknown) =>
  createMatchBody.safeParse(value).error?.issues.map((issue) => issue.path[0]);

describe("parseYouTubeId", () => {
  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s",
    "https://youtu.be/dQw4w9WgXcQ?si=abc",
    "youtube.com/live/dQw4w9WgXcQ",
    "https://m.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  ])("reads %s", (url) => expect(parseYouTubeId(url)).toBe("dQw4w9WgXcQ"));

  it.each([
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/@somebody",
    "https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ",
    "https://evil.test/?u=youtube.com/watch?v=dQw4w9WgXcQ",
    "javascript:alert(1)",
    "",
  ])("refuses %j", (url) => expect(parseYouTubeId(url)).toBeNull());
});

describe("createMatchBody", () => {
  it("accepts a full window and fills defaults", () => {
    const body = createMatchBody.parse({ ...base, window_end: 9000, title: "  ", my_player: " #12 " });
    expect(body).toMatchObject({ trial: false, title: null, my_player: "#12" });
  });
  it("limits the window by credit type", () => {
    expect(fieldsOf({ ...base, window_end: 9001 })).toEqual(["window_end"]);
    expect(fieldsOf({ ...base, trial: true })).toBeUndefined();
    expect(fieldsOf({ ...base, trial: true, window_end: 601 })).toEqual(["window_end"]);
    expect(fieldsOf({ ...base, window_start: 600 })).toEqual(["window_end"]);
  });
  it("requires the rights confirmation and a real link", () => {
    expect(fieldsOf({ ...base, rights_confirmed: false })).toEqual(["rights_confirmed"]);
    expect(fieldsOf({ ...base, youtube_url: "https://vimeo.com/1" })).toEqual(["youtube_url"]);
    expect(fieldsOf({ ...base, source_type: "upload" })).toEqual(["youtube_url"]);
  });
  it("refuses unknown keys", () => {
    expect(createMatchBody.safeParse({ ...base, user_id: JOB }).success).toBe(false);
  });
});

describe("patches", () => {
  it("does not add defaults to a partial event", () => {
    expect(patchEventBody.parse({ result: "kill" })).toEqual({ result: "kill" });
    expect(patchEventBody.safeParse({}).success).toBe(false);
    expect(patchMatchBody.parse({ my_team: null })).toEqual({ my_team: null });
    expect(patchMatchBody.safeParse({ status: "ready" }).success).toBe(false);
  });
  it("fills the optional parts of a new event", () => {
    const event = { set_number: 1, rally_number: 2, t: 3, team: "team_a", action: "dig", result: "in_play" };
    expect(createEventBody.parse(event)).toMatchObject({ player: null, zone_from: null, description: "" });
    expect(createEventBody.safeParse({ ...event, zone_to: 7 }).success).toBe(false);
  });
});

describe("highlights", () => {
  it("caps clip count and total length", () => {
    const clip = { start: 0, end: 15 };
    expect(createHighlightBody.safeParse({ clips: Array(40).fill(clip) }).success).toBe(true);
    expect(createHighlightBody.safeParse({ clips: Array(41).fill({ start: 0, end: 1 }) }).success).toBe(false);
    expect(createHighlightBody.safeParse({ clips: [{ start: 0, end: 601 }] }).success).toBe(false);
    expect(createHighlightBody.safeParse({ clips: [{ start: 5, end: 5 }] }).success).toBe(false);
  });
});

describe("worker protocol", () => {
  const events = sampleEvents.map((event) => ({ ...event, confidence: 0.8 }));
  const result = { ...sampleMatch, events, playback_key: null };

  it("accepts the dispatch from the spec", () => {
    const dispatch = {
      job_id: JOB,
      kind: "analysis",
      callback_url: "https://example.com/api/worker/callback",
      source: { type: "youtube", url: base.youtube_url },
      window: { start: 0, end: 5400 },
      hints: { team_a: null, team_b: null },
      playback_key: "users/U/matches/M/playback.mp4",
    };
    expect(dispatchSchema.parse(dispatch)).toEqual(dispatch);
  });

  it("parses each callback and picks the result shape by job kind", () => {
    expect(
      callbackSchema.parse({ job_id: JOB, type: "progress", stage: "tagging", progress: 40 }).type,
    ).toBe("progress");
    const done = callbackSchema.parse({ job_id: JOB, type: "completed", result, usage: { input_tokens: 5 } });
    if (done.type !== "completed") throw new Error("wrong type");
    expect(done.cost_usd).toBeNull();
    expect(parseWorkerResult("analysis", done.result).events).toHaveLength(33);
    expect(() => parseWorkerResult("highlight", done.result)).toThrow();
    expect(callbackSchema.safeParse({ job_id: JOB, type: "failed", code: "NOPE" }).success).toBe(false);
  });

  it("rejects contacts outside the allowed values", () => {
    const bad = [{ ...events[0], action: "spike" }];
    expect(analysisResultSchema.safeParse({ ...result, events: bad }).success).toBe(false);
  });

  it("fits 2,000 contacts in one callback", () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ ...events[i % 33], seq: i + 1 }));
    const body = JSON.stringify({ job_id: JOB, type: "completed", result: { ...result, events: many } });
    expect(Buffer.byteLength(body)).toBeLessThan(WORKER_CALLBACK_MAX_BYTES);
    expect(analysisResultSchema.parse(JSON.parse(body).result).events).toHaveLength(2000);
  });
});

it("offsets only trimmed uploads", () => {
  expect(playbackOffset({ source_type: "upload", window_start: 90 })).toBe(90);
  expect(playbackOffset({ source_type: "youtube", window_start: 90 })).toBe(0);
});
