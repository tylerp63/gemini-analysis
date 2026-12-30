import "server-only";

import type {
  AnalysisDispatch,
  AnalysisResult,
  HighlightDispatch,
  HighlightResult,
  WorkerCallback,
  WorkerDispatch,
} from "@/lib/contracts";
import { appUrl } from "@/lib/env.public";
import { logError } from "@/lib/http";
import { copyObject, putObject } from "@/lib/r2";
import { SAMPLE_VIDEO_URL, sampleEvents, sampleMatch, sampleSet, sampleSetEvents } from "@/lib/volleyball";
import { signedHeaders } from "./signature";

/**
 * The simulated worker for local work and tests. It sends the hand-written sample through the real callback
 * route, without a network request, so it also works on a preview site behind Vercel's login. The match is stored with `is_simulated`, and screens must label it. `workerMode()` refuses to use it
 * in production.
 */

const STEP_MS = 600;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function send(url: string, secret: string, callback: WorkerCallback): Promise<void> {
  const body = JSON.stringify(callback);
  // Loaded late, because the route itself depends on this folder.
  const { POST } = await import("@/app/api/worker/callback/route");
  const request = new Request(url, { method: "POST", body, headers: signedHeaders(secret, body) });
  const response = await POST(request, { params: Promise.resolve({}) });
  if (!response.ok) throw new Error(`The callback route answered ${response.status}.`);
}

/** Two plays the simulated AI is unsure about, so that checking them can be tried. */
const UNSURE = new Set(["sample-35", "sample-39"]);

/**
 * The sample's contacts, moved to the start of the chosen window. The stored clip shows only the first rallies, so an
 * upload gets those. A YouTube match gets the whole set, which is enough for advice.
 */
export function mockAnalysisResult(
  window: AnalysisDispatch["window"],
  playbackKey: string | null,
): AnalysisResult {
  const [sample, events] = playbackKey ? [sampleMatch, sampleEvents] : [sampleSet, sampleSetEvents];
  return {
    ...sample,
    title: "Simulated analysis",
    tactical_summary: {
      ...sample.tactical_summary,
      match_notes: "Simulated result. This is sample data, not an analysis of your video.",
    },
    duration_seconds: null,
    playback_key: playbackKey,
    events: events
      .map(({ id, edited_at: _e, deleted_at: _d, ...event }) => ({
        ...event,
        confidence: UNSURE.has(id) ? 0.45 : event.confidence,
        t: event.t + window.start,
      }))
      .filter((event) => event.t <= window.end),
  };
}

/** The sample video stands in for the trimmed upload, so that it matches the sample's contacts. */
async function storeSampleVideo(key: string): Promise<string | null> {
  try {
    const response = await fetch(`${appUrl()}${SAMPLE_VIDEO_URL}`);
    // A login page also answers 200.
    if (!response.ok || !response.headers.get("content-type")?.startsWith("video/")) return null;
    await putObject(key, new Uint8Array(await response.arrayBuffer()), "video/mp4");
    return key;
  } catch (error) {
    logError("worker.mock.video", error);
    return null;
  }
}

async function runHighlight(dispatch: HighlightDispatch): Promise<HighlightResult> {
  await copyObject(dispatch.playback_key, dispatch.output_key);
  return { output_key: dispatch.output_key };
}

export async function runMockJob(
  dispatch: WorkerDispatch,
  secret: string,
  stepMs = STEP_MS,
): Promise<void> {
  const report = (callback: WorkerCallback) => send(dispatch.callback_url, secret, callback);
  const { job_id } = dispatch;
  try {
    const stages: [string, number][] =
      dispatch.kind === "analysis"
        ? [
            ["preparing", 5],
            ["identifying", 20],
            ["tagging", 45],
            ["tagging", 70],
            ["merging", 85],
            ["summarizing", 95],
          ]
        : [["preparing", 50]];
    for (const [stage, progress] of stages) {
      await report({ job_id, type: "progress", stage, progress });
      await pause(stepMs);
    }
    const result =
      dispatch.kind === "analysis"
        ? mockAnalysisResult(
            dispatch.window,
            dispatch.source.type === "upload" ? await storeSampleVideo(dispatch.playback_key) : null,
          )
        : await runHighlight(dispatch);
    await report({ job_id, type: "completed", result, usage: { model: "simulated" }, cost_usd: 0 });
  } catch (error) {
    await report({ job_id, type: "failed", code: "INTERNAL", message: "Simulated worker error." });
    throw error;
  }
}
