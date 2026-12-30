import { z } from "zod";
import { limits } from "@/config/plans";

/**
 * Progress of unfinished uploads, kept in this browser so that a refresh or a crash does not start a
 * multi-gigabyte upload over. Holds no links, tokens or video data.
 */
const recordSchema = z.object({
  user_id: z.string(),
  match_id: z.uuid(),
  file_name: z.string(),
  size: z.number().positive(),
  fingerprint: z.string(),
  part_size: z.number().positive(),
  started_at: z.number(),
  parts: z.record(z.string(), z.string()),
});
export type UploadRecord = z.infer<typeof recordSchema>;

const PREFIX = "spf:upload:";
/** Told to this tab when the list of records changes. Other tabs get the browser's own "storage" event. */
const CHANGED = "spf:uploads-changed";
/** The server deletes unfinished uploads after this long. */
const MAX_AGE_MS = limits.retention.abandonedUploadHours * 60 * 60 * 1000;

export function saveRecord(record: UploadRecord): void {
  try {
    const key = PREFIX + record.match_id;
    const isNew = localStorage.getItem(key) === null;
    localStorage.setItem(key, JSON.stringify(record));
    if (isNew) window.dispatchEvent(new Event(CHANGED));
  } catch {
    // Private windows may refuse storage. The upload still works, it just cannot survive a refresh.
  }
}

export function removeRecord(matchId: string): void {
  try {
    localStorage.removeItem(PREFIX + matchId);
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // Nothing was stored.
  }
}

/** This user's unfinished uploads, newest first. Drops damaged and outdated ones. */
export function listRecords(userId: string, now = Date.now()): UploadRecord[] {
  const records: UploadRecord[] = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (!key?.startsWith(PREFIX)) continue;
      let value: unknown = null;
      try {
        value = JSON.parse(localStorage.getItem(key) ?? "");
      } catch {
        // Falls through to the check below.
      }
      const parsed = recordSchema.safeParse(value);
      if (!parsed.success || now - parsed.data.started_at > MAX_AGE_MS) localStorage.removeItem(key);
      else if (parsed.data.user_id === userId) records.push(parsed.data);
    }
  } catch {
    return [];
  }
  return records.sort((a, b) => b.started_at - a.started_at);
}

export function subscribeRecords(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("storage", listener);
  };
}

export function finishedParts(record: UploadRecord): Map<number, string> {
  return new Map(Object.entries(record.parts).map(([part, etag]) => [Number(part), etag]));
}

export function sentBytes(record: UploadRecord): number {
  let bytes = 0;
  for (const part of Object.keys(record.parts)) {
    bytes += Math.min(record.part_size, record.size - (Number(part) - 1) * record.part_size);
  }
  return Math.max(0, bytes);
}
