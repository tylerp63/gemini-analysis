import { describe, expect, it } from "vitest";
import { formatBytes, formatDate, formatDuration } from "@/lib/format";
import { fingerprint, videoType } from "./browser";
import type { UploadSnapshot } from "./multipart";
import { timeLeft, uploadPercent } from "./status";

const snapshot = (change: Partial<UploadSnapshot>): UploadSnapshot => ({
  phase: "uploading",
  loaded: 0,
  total: 1e9,
  bytesPerSecond: null,
  problem: null,
  ...change,
});

it.each([
  [{ name: "a.mp4", type: "video/mp4" }, "video/mp4"],
  [{ name: "A.MKV", type: "" }, "video/x-matroska"],
  [{ name: "a.mov", type: "application/octet-stream" }, "video/quicktime"],
  [{ name: "a.avi", type: "video/x-msvideo" }, null],
  [{ name: "notes", type: "" }, null],
])("videoType(%j) -> %s", (file, expected) => expect(videoType(file)).toBe(expected));

describe("fingerprint", () => {
  const make = (change = "") => new Blob(["x".repeat(3_000_000), change, "y".repeat(3_000_000)]);
  it("recognizes the same content", async () => {
    expect(await fingerprint(make())).toBe(await fingerprint(make()));
  });
  it("tells other content apart", async () => {
    expect(await fingerprint(make("abc"))).not.toBe(await fingerprint(make("abd")));
    expect(await fingerprint(new Blob(["a"]))).not.toBe(await fingerprint(new Blob(["b"])));
  });
});

it("shows 100% only when the upload is done", () => {
  expect(uploadPercent(snapshot({ loaded: 1e9 }))).toBe(99);
  expect(uploadPercent(snapshot({ loaded: 1e9, phase: "done" }))).toBe(100);
});

it("estimates the time left only from a real speed", () => {
  expect(timeLeft(snapshot({}))).toBeNull();
  expect(timeLeft(snapshot({ loaded: 4e8, bytesPerSecond: 1e6 }))).toBe("about 10 min left");
  expect(timeLeft(snapshot({ bytesPerSecond: 1e5 }))).toBe("about 2 h 47 min left");
  expect(timeLeft(snapshot({ loaded: 999e6, bytesPerSecond: 1e6 }))).toBe("less than a minute left");
});

it("formats lengths, sizes and dates", () => {
  expect(formatDuration(5520)).toBe("1 h 32 min");
  expect(formatDuration(600)).toBe("10 min");
  expect(formatDuration(45)).toBe("45 s");
  expect(formatDuration(3599.7)).toBe("1 h");
  expect(formatBytes(4_321_000_000)).toBe("4.32 GB");
  expect(formatBytes(52_000_000)).toBe("52 MB");
  expect(formatDate("2026-11-14")).toBe("Nov 14, 2026");
});
