"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AnalyzeResponse, StartUploadResponse } from "@/lib/contracts";
import { RequestError, request } from "@/lib/api-client";
import { browserEnvironment, fingerprint, uploadTransport, videoType } from "./browser";
import { MultipartUpload, type UploadSnapshot } from "./multipart";
import { finishedParts, removeRecord, saveRecord, type UploadRecord } from "./records";

/** What happens after the last byte: the analysis is requested automatically. */
export type AnalysisState =
  | { state: "waiting" }
  | { state: "starting" }
  | { state: "started" }
  | { state: "failed"; code: RequestError["code"]; message: string };

export interface ActiveUpload {
  matchId: string;
  fileName: string;
  upload: UploadSnapshot;
  analysis: AnalysisState;
}

interface UploadApi {
  active: ActiveUpload | null;
  /** Opens the upload for a new draft and starts sending. Throws a RequestError when it cannot start. */
  begin: (matchId: string, file: File) => Promise<void>;
  /** Continues from a saved record. Throws when the file is not the same one. */
  resumeFrom: (record: UploadRecord, file: File) => Promise<void>;
  pause: () => void;
  resume: () => void;
  /** Stops, and deletes the match and the parts already sent. Throws when the server did not confirm. */
  cancel: () => Promise<void>;
  retryAnalysis: () => void;
  /** Forgets a finished or failed upload. */
  clear: () => void;
}

const UploadContext = createContext<UploadApi | null>(null);

export function useUpload(): UploadApi {
  const api = useContext(UploadContext);
  if (!api) throw new Error("useUpload needs an UploadProvider above it.");
  return api;
}

const MOVING = new Set(["uploading", "waiting", "completing"]);

/** True while leaving the page would interrupt something. */
export function isMoving(active: ActiveUpload | null): boolean {
  return active !== null && (MOVING.has(active.upload.phase) || active.analysis.state === "starting");
}

/** Holds the match in this tab, so two tabs never send the same upload. Returns a release function. */
async function holdUpload(matchId: string): Promise<() => void> {
  if (!navigator.locks) return () => undefined;
  return new Promise((resolve, reject) => {
    void navigator.locks.request(`spf-upload-${matchId}`, { ifAvailable: true }, (lock) => {
      if (!lock) {
        reject(new RequestError("CONFLICT", "This upload is already running in another tab.", 409));
        return;
      }
      return new Promise<void>((release) => resolve(() => release()));
    });
  });
}

/** Discards a draft: the open upload first, then the match itself. */
export async function discardMatch(matchId: string): Promise<void> {
  await request("DELETE", `/api/matches/${matchId}/upload`).catch(() => undefined);
  try {
    await request("DELETE", `/api/matches/${matchId}`);
  } catch (error) {
    if (!(error instanceof RequestError && error.code === "NOT_FOUND")) throw error;
  }
  removeRecord(matchId);
}

/**
 * Runs the upload above the pages, so it keeps going while someone looks at another match. One at a time.
 */
export function UploadProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const router = useRouter();
  const [active, setActive] = useState<ActiveUpload | null>(null);
  const engine = useRef<MultipartUpload | null>(null);
  const release = useRef<() => void>(() => undefined);

  const patch = useCallback((matchId: string, change: Partial<ActiveUpload>) => {
    setActive((current) => (current?.matchId === matchId ? { ...current, ...change } : current));
  }, []);

  const stop = useCallback(() => {
    engine.current?.cancel();
    engine.current = null;
    release.current();
    release.current = () => undefined;
  }, []);

  const analyze = useCallback(
    async (matchId: string) => {
      patch(matchId, { analysis: { state: "starting" } });
      try {
        await request<AnalyzeResponse>("POST", `/api/matches/${matchId}/analyze`);
      } catch (error) {
        const known = error instanceof RequestError ? error : null;
        // Already running means an earlier try got through and only its answer was lost.
        if (known?.code !== "ALREADY_ACTIVE") {
          patch(matchId, {
            analysis: {
              state: "failed",
              code: known?.code ?? "INTERNAL",
              message: known?.message ?? "We could not start the analysis. Try again.",
            },
          });
          // The balance on screen is out of date.
          if (known?.code === "NO_CREDITS") router.refresh();
          return;
        }
      }
      patch(matchId, { analysis: { state: "started" } });
      router.refresh();
    },
    [patch, router],
  );

  const run = useCallback(
    async (record: UploadRecord, file: File) => {
      const unlock = await holdUpload(record.match_id);
      stop();
      release.current = unlock;
      let current = record;
      saveRecord(current);
      const next = new MultipartUpload({
        file,
        partSize: record.part_size,
        finished: finishedParts(record),
        transport: uploadTransport(record.match_id),
        environment: browserEnvironment,
        onPart(part, etag) {
          current = { ...current, parts: { ...current.parts, [part]: etag } };
          if (engine.current === next) saveRecord(current);
        },
        onChange(upload) {
          if (engine.current !== next) return;
          patch(record.match_id, { upload });
          if (upload.phase === "done") {
            removeRecord(record.match_id);
            release.current();
            void analyze(record.match_id);
          } else if (upload.problem && !upload.problem.resumable) {
            removeRecord(record.match_id);
          }
        },
      });
      engine.current = next;
      setActive({
        matchId: record.match_id,
        fileName: record.file_name,
        upload: next.snapshot(),
        analysis: { state: "waiting" },
      });
      void next.resume();
    },
    [analyze, patch, stop],
  );

  const begin = useCallback(
    async (matchId: string, file: File) => {
      const contentType = videoType(file);
      if (!contentType) {
        throw new RequestError("UNSUPPORTED_MEDIA", "Use an MP4, MOV, WebM or MKV video.", 415);
      }
      const print = await fingerprint(file);
      const { part_size } = await request<StartUploadResponse>(
        "POST",
        `/api/matches/${matchId}/upload`,
        { file_name: file.name.slice(-255), content_type: contentType, size: file.size },
      );
      await run(
        {
          user_id: userId,
          match_id: matchId,
          file_name: file.name,
          size: file.size,
          fingerprint: print,
          part_size,
          started_at: Date.now(),
          parts: {},
        },
        file,
      );
    },
    [run, userId],
  );

  const resumeFrom = useCallback(
    async (record: UploadRecord, file: File) => {
      if (file.size !== record.size || (await fingerprint(file)) !== record.fingerprint) {
        throw new RequestError(
          "CONFLICT",
          `That is a different file. Choose ${record.file_name}, unchanged since you started.`,
          409,
        );
      }
      await run(record, file);
    },
    [run],
  );

  const cancel = useCallback(async () => {
    const matchId = active?.matchId;
    if (!matchId) return;
    stop();
    await discardMatch(matchId);
    setActive(null);
    router.refresh();
  }, [active?.matchId, router, stop]);

  const clear = useCallback(() => {
    stop();
    setActive(null);
  }, [stop]);

  const moving = isMoving(active);

  useEffect(() => {
    if (!moving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [moving]);

  // Keeps a phone from sleeping in the middle of an upload, where the browser allows it.
  useEffect(() => {
    if (!moving || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let ended = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      const lock = await navigator.wakeLock.request("screen").catch(() => null);
      if (ended) void lock?.release();
      else sentinel = lock;
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release();
    };
  }, [moving]);

  useEffect(() => stop, [stop]);

  const api = useMemo<UploadApi>(
    () => ({
      active,
      begin,
      resumeFrom,
      pause: () => engine.current?.pause(),
      resume: () => void engine.current?.resume(),
      cancel,
      retryAnalysis: () => {
        if (active) void analyze(active.matchId);
      },
      clear,
    }),
    [active, analyze, begin, cancel, clear, resumeFrom],
  );

  return <UploadContext value={api}>{children}</UploadContext>;
}
