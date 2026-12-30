import type { StartUploadBody, UploadPartsResponse } from "@/lib/contracts";
import { request } from "@/lib/api-client";
import { PartError, type UploadEnvironment, type UploadTransport } from "./multipart";

/** With no movement for this long the connection counts as dead, and the part is sent again. */
const STALL_MS = 60_000;

/** Sends one part. XMLHttpRequest, because fetch cannot report upload progress. */
function putPart(
  url: string,
  body: Blob,
  onProgress: (sent: number) => void,
  signal: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => xhr.abort(), STALL_MS);
    };
    const onAbort = () => xhr.abort();
    const settle = (action: () => void) => () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      action();
    };
    xhr.open("PUT", url);
    xhr.upload.onprogress = (event) => {
      watch();
      onProgress(event.loaded);
    };
    xhr.onload = settle(() => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader("ETag"));
      else reject(new PartError(xhr.status));
    });
    xhr.onerror = settle(() => reject(new PartError(0)));
    xhr.onabort = settle(() => reject(new PartError(0)));
    if (signal.aborted) {
      reject(new PartError(0));
      return;
    }
    signal.addEventListener("abort", onAbort);
    watch();
    xhr.send(body);
  });
}

export function uploadTransport(matchId: string): UploadTransport {
  const base = `/api/matches/${matchId}/upload`;
  return {
    async signParts(partNumbers, signal) {
      const { parts } = await request<UploadPartsResponse>(
        "POST",
        `${base}/parts`,
        { part_numbers: partNumbers },
        signal,
      );
      return new Map(parts.map((part) => [part.part_number, part.url]));
    },
    putPart,
    async complete(parts) {
      await request("POST", `${base}/complete`, { parts });
    },
  };
}

export const browserEnvironment: UploadEnvironment = {
  now: () => performance.now(),
  random: Math.random,
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        window.removeEventListener("online", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done);
      window.addEventListener("online", done);
    }),
  online: () => navigator.onLine,
  waitUntilOnline: (signal) =>
    new Promise((resolve) => {
      if (navigator.onLine || signal.aborted) return resolve();
      const done = () => {
        signal.removeEventListener("abort", done);
        window.removeEventListener("online", done);
        resolve();
      };
      signal.addEventListener("abort", done);
      window.addEventListener("online", done);
    }),
};

type VideoType = StartUploadBody["content_type"];

const TYPE_BY_EXTENSION: Record<string, VideoType> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
};
const VIDEO_TYPES = new Set<string>(Object.values(TYPE_BY_EXTENSION));

export const ACCEPTED_FILES = `${[...VIDEO_TYPES].join(",")},.mp4,.m4v,.mov,.webm,.mkv`;

/** The type to declare, from the browser or else the file name. Null when we do not take this kind of file. */
export function videoType(file: Pick<File, "name" | "type">): VideoType | null {
  if (VIDEO_TYPES.has(file.type)) return file.type as VideoType;
  return TYPE_BY_EXTENSION[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

const SLICE = 1024 * 1024;

/** Recognizes the same file after a refresh, from its size and three samples. Fast at any size. */
export async function fingerprint(file: Blob): Promise<string> {
  const middle = Math.max(0, Math.floor(file.size / 2) - SLICE / 2);
  const slices = [file.slice(0, SLICE), file.slice(middle, middle + SLICE), file.slice(-SLICE)];
  const sample = await new Blob([String(file.size), ...slices]).arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", sample);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
