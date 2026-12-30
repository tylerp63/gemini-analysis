import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  analysisResultSchema,
  type AnalysisDispatch,
  WORKER_SIGNATURE_HEADER,
  WORKER_TIMESTAMP_HEADER,
} from "@/lib/contracts";
import { dispatchJob, signedHeaders, verifySignature } from ".";
import { mockAnalysisResult, runMockJob } from "./mock";

const applied = vi.hoisted(() => vi.fn<(callback: { type: string }) => Promise<boolean>>());
vi.mock("@/lib/matches/callback", () => ({ applyCallback: applied }));

const SECRET = "s".repeat(40);
const NOW = 1_800_000_000;
const ID = "11111111-1111-4111-8111-111111111111";
const DISPATCH: AnalysisDispatch = {
  job_id: ID,
  kind: "analysis",
  callback_url: "https://app.test/api/worker/callback",
  source: { type: "youtube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  window: { start: 0, end: 600 },
  hints: { team_a: null, team_b: null },
  playback_key: "k",
};

describe("signatures", () => {
  const body = '{"a":"é"}';
  const headers = (change: Record<string, string> = {}) =>
    new Headers({ ...signedHeaders(SECRET, body, NOW), ...change });

  it("matches a value computed outside this code", () => {
    // printf '1800000000.{}' | openssl dgst -sha256 -hmac "$(printf 's%.0s' {1..40})"
    expect(signedHeaders(SECRET, "{}", NOW)[WORKER_SIGNATURE_HEADER]).toBe("3e2a65a87506a56153edc018816fc40297f2e19619b8a9df1677a9d05b90a8e9");
  });

  it("accepts the exact text or bytes within five minutes", () => {
    expect(verifySignature(SECRET, headers(), body, NOW)).toBe(true);
    expect(verifySignature(SECRET, headers(), Buffer.from(body), NOW + 300)).toBe(true);
  });

  it("refuses old, future, changed, missing and malformed signatures", () => {
    expect(verifySignature(SECRET, headers(), body, NOW + 301)).toBe(false);
    expect(verifySignature(SECRET, headers(), body, NOW - 301)).toBe(false);
    expect(verifySignature(SECRET, headers(), `${body} `, NOW)).toBe(false);
    expect(verifySignature("t".repeat(40), headers(), body, NOW)).toBe(false);
    expect(verifySignature(SECRET, new Headers(), body, NOW)).toBe(false);
    for (const bad of ["", "zz", "ab".repeat(31), "g".repeat(64)]) {
      expect(verifySignature(SECRET, headers({ [WORKER_SIGNATURE_HEADER]: bad }), body, NOW)).toBe(false);
    }
    for (const bad of ["", "NaN", "1e9", `${NOW + 1}`, `-${NOW}`]) {
      expect(verifySignature(SECRET, headers({ [WORKER_TIMESTAMP_HEADER]: bad }), body, NOW)).toBe(false);
    }
  });
});

describe("dispatchJob", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("WORKER_MODE", "modal");
    vi.stubEnv("WORKER_URL", "https://worker.test/run");
    vi.stubEnv("WORKER_SHARED_SECRET", SECRET);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const answer = (status: number) => () => Promise.resolve(new Response(null, { status }));

  it("sends one signed request", async () => {
    fetchMock.mockImplementation(answer(202));
    await dispatchJob(DISPATCH);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://worker.test/run");
    expect(JSON.parse(init!.body as string)).toEqual(DISPATCH);
    expect(verifySignature(SECRET, new Headers(init!.headers), init!.body as string)).toBe(true);
  });

  it("tries once more after a lost answer or a server error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("reset")).mockImplementation(answer(202));
    await dispatchJob(DISPATCH);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockImplementation(answer(503));
    await expect(dispatchJob(DISPATCH)).rejects.toThrow("status 503");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([401, 422, 303])("does not repeat a request answered with %i", async (status) => {
    fetchMock.mockImplementation(answer(status));
    await expect(dispatchJob(DISPATCH)).rejects.toThrow(`status ${status}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("mockAnalysisResult", () => {
  it("is a valid worker result, moved into the window and labeled as simulated", () => {
    const result = analysisResultSchema.parse(mockAnalysisResult({ start: 100, end: 120 }, null));
    expect(result.events.length).toBeGreaterThan(5);
    expect(result.events.every((event) => event.t >= 100 && event.t <= 120)).toBe(true);
    expect(result.title).toMatch(/simulated/i);
    expect(result.tactical_summary?.match_notes).toMatch(/not an analysis of your video/);
  });
});

describe("runMockJob", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reports through the real callback route without a network request", async () => {
    // A preview site is behind Vercel's login, so it cannot call its own address.
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    vi.stubEnv("WORKER_MODE", "mock");
    vi.stubEnv("WORKER_SHARED_SECRET", SECRET);
    applied.mockResolvedValue(true);
    await runMockJob(DISPATCH, SECRET, 0);
    expect(applied.mock.calls.map(([callback]) => callback.type)).toEqual([
      ...Array<string>(6).fill("progress"),
      "completed",
    ]);
    expect(network).not.toHaveBeenCalled();
  });
});
