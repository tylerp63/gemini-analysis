import { RequestError } from "@/lib/api-client";

/**
 * Sends a file in parts straight to storage. It knows nothing about React, the DOM or our routes, so the
 * network and the clock can be replaced in tests.
 *
 * Parts are only cut from the file when they are sent, so memory use stays at one part per connection.
 */

export type UploadPhase =
  | "ready"
  | "uploading"
  /** Offline. Continues by itself. */
  | "waiting"
  | "paused"
  /** Stopped after repeated errors. `resume()` continues from the finished parts. */
  | "failed"
  | "completing"
  | "done"
  | "cancelled";

export interface UploadProblem {
  code: "CONNECTION" | "GONE" | "STORAGE_CONFIG" | "SIGNED_OUT" | "SERVER";
  message: string;
  /** False when the parts already sent are of no use any more. */
  resumable: boolean;
}

export interface UploadSnapshot {
  phase: UploadPhase;
  loaded: number;
  total: number;
  /** Recent average, or null until there is enough to go on. */
  bytesPerSecond: number | null;
  problem: UploadProblem | null;
}

/** A part was refused by storage, or the connection broke (status 0). */
export class PartError extends Error {
  constructor(readonly status: number) {
    super(`Part failed with status ${status}`);
    this.name = "PartError";
  }
}

export interface UploadTransport {
  signParts(partNumbers: number[], signal: AbortSignal): Promise<Map<number, string>>;
  /** Resolves with the ETag header, or null when the browser may not read it. */
  putPart(
    url: string,
    body: Blob,
    onProgress: (sent: number) => void,
    signal: AbortSignal,
  ): Promise<string | null>;
  complete(parts: { part_number: number; etag: string }[]): Promise<void>;
}

export interface UploadEnvironment {
  now(): number;
  random(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  online(): boolean;
  waitUntilOnline(signal: AbortSignal): Promise<void>;
}

export interface MultipartOptions {
  file: Blob;
  partSize: number;
  /** Parts sent before a pause or a page refresh: part number to ETag. */
  finished?: ReadonlyMap<number, string>;
  transport: UploadTransport;
  environment: UploadEnvironment;
  concurrency?: number;
  onChange: (snapshot: UploadSnapshot) => void;
  /** Called after each part, to save progress. */
  onPart?: (partNumber: number, etag: string) => void;
}

const MAX_ATTEMPTS = 7;
const SIGN_BATCH = 24;
/** Links last an hour. They are replaced early so none runs out while waiting for its turn. */
const URL_LIFETIME_MS = 45 * 60 * 1000;
const SPEED_WINDOW_MS = 10_000;
const EMIT_INTERVAL_MS = 250;

export function partCount(size: number, partSize: number): number {
  return Math.ceil(size / partSize);
}

const PROBLEMS = {
  connection: {
    code: "CONNECTION",
    message: "The connection keeps dropping. What was sent so far is safe. Continue when you are ready.",
    resumable: true,
  },
  gone: {
    code: "GONE",
    message: "This upload is no longer open. Start it again.",
    resumable: false,
  },
  config: {
    code: "STORAGE_CONFIG",
    message: "Our storage is not set up to accept uploads from this page. This is a fault on our side.",
    resumable: true,
  },
  signedOut: {
    code: "SIGNED_OUT",
    message: "You were signed out. Log in again, then come back here to continue the upload.",
    resumable: true,
  },
} as const satisfies Record<string, UploadProblem>;

class Fatal extends Error {
  constructor(readonly problem: UploadProblem) {
    super(problem.code);
  }
}

const isAbort = (signal: AbortSignal) => signal.aborted;

export class MultipartUpload {
  private phase: UploadPhase = "ready";
  private problem: UploadProblem | null = null;
  private readonly etags: Map<number, string>;
  private readonly inFlight = new Map<number, number>();
  private readonly urls = new Map<number, { url: string; expires: number }>();
  private readonly count: number;
  private queue: number[] = [];
  private signing: Promise<void> | null = null;
  private controller: AbortController | null = null;
  private samples: { at: number; loaded: number }[] = [];
  private lastEmit = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: MultipartOptions) {
    this.count = partCount(options.file.size, options.partSize);
    this.etags = new Map(
      [...(options.finished ?? [])].filter(([part]) => part >= 1 && part <= this.count),
    );
  }

  snapshot(): UploadSnapshot {
    return {
      phase: this.phase,
      loaded: this.loaded(),
      total: this.options.file.size,
      bytesPerSecond: this.speed(),
      problem: this.problem,
    };
  }

  /** Starts, or continues after a pause or a failure. Resolves when the run ends for any reason. */
  async resume(): Promise<void> {
    if (!["ready", "paused", "failed"].includes(this.phase)) return;
    if (this.problem && !this.problem.resumable) return;
    const controller = new AbortController();
    this.controller = controller;
    this.problem = null;
    this.samples = [];
    this.queue = [];
    for (let part = 1; part <= this.count; part++) if (!this.etags.has(part)) this.queue.push(part);
    this.setPhase("uploading");

    try {
      const workers = Math.min(this.options.concurrency ?? 4, this.queue.length);
      await Promise.all(Array.from({ length: workers }, () => this.work(controller.signal)));
      if (controller.signal.aborted) return;
      this.setPhase("completing");
      await this.finish(controller.signal);
      if (!controller.signal.aborted) this.setPhase("done");
    } catch (error) {
      if (controller.signal.aborted) return;
      this.problem = error instanceof Fatal ? error.problem : PROBLEMS.connection;
      controller.abort();
      this.inFlight.clear();
      this.setPhase("failed");
    }
  }

  pause(): void {
    if (this.phase === "uploading" || this.phase === "waiting") this.halt("paused");
  }

  cancel(): void {
    if (this.phase !== "done") this.halt("cancelled");
  }

  private halt(phase: UploadPhase): void {
    this.controller?.abort();
    this.inFlight.clear();
    this.setPhase(phase);
  }

  private async work(signal: AbortSignal): Promise<void> {
    for (;;) {
      const part = this.queue.shift();
      if (part === undefined || isAbort(signal)) return;
      await this.send(part, signal);
    }
  }

  private async send(part: number, signal: AbortSignal): Promise<void> {
    const { file, partSize, transport } = this.options;
    const body = file.slice((part - 1) * partSize, part * partSize);
    const etag = await this.retry(signal, async () => {
      const url = await this.urlFor(part, signal);
      try {
        this.inFlight.set(part, 0);
        return await transport.putPart(
          url,
          body,
          (sent) => {
            if (isAbort(signal)) return;
            this.inFlight.set(part, Math.min(sent, body.size));
            this.emit();
          },
          signal,
        );
      } catch (error) {
        // A refused link may only be out of date, so get a new one.
        this.urls.delete(part);
        if (error instanceof PartError && error.status === 404) throw new Fatal(PROBLEMS.gone);
        throw error;
      } finally {
        if (!isAbort(signal)) this.inFlight.delete(part);
      }
    });
    if (isAbort(signal)) return;
    if (!etag) throw new Fatal(PROBLEMS.config);
    this.urls.delete(part);
    this.etags.set(part, etag);
    this.options.onPart?.(part, etag);
    this.emit();
  }

  private async finish(signal: AbortSignal): Promise<void> {
    const parts = [...this.etags]
      .sort(([a], [b]) => a - b)
      .map(([part_number, etag]) => ({ part_number, etag }));
    await this.retry(signal, () => this.options.transport.complete(parts));
  }

  /** Repeats an action through lost connections and busy servers, waiting longer each time. */
  private async retry<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T | undefined> {
    const { environment } = this.options;
    for (let attempt = 1; ; ) {
      if (isAbort(signal)) return undefined;
      try {
        return await action();
      } catch (error) {
        if (isAbort(signal)) return undefined;
        if (error instanceof Fatal) throw error;
        if (error instanceof RequestError && !error.transient) throw new Fatal(describe(error));
        if (!environment.online()) {
          // Being offline does not use up tries.
          const before = this.phase;
          this.setPhase("waiting");
          await environment.waitUntilOnline(signal);
          if (isAbort(signal)) return undefined;
          this.setPhase(before === "completing" ? "completing" : "uploading");
          continue;
        }
        if (attempt >= MAX_ATTEMPTS) {
          throw new Fatal(
            error instanceof RequestError && error.status > 0
              ? { code: "SERVER", message: error.message, resumable: true }
              : PROBLEMS.connection,
          );
        }
        const backoff = Math.min(30_000, 1000 * 2 ** (attempt - 1));
        const asked =
          error instanceof RequestError && error.retryAfterSeconds
            ? Math.min(error.retryAfterSeconds, 120) * 1000
            : 0;
        attempt += 1;
        await environment.sleep(
          Math.max(asked, backoff * (0.5 + environment.random() / 2)),
          signal,
        );
      }
    }
  }

  private async urlFor(part: number, signal: AbortSignal): Promise<string> {
    for (;;) {
      const known = this.urls.get(part);
      if (known && known.expires > this.options.environment.now()) return known.url;
      const pending = this.signing;
      if (!pending) {
        await this.signBatch(part, signal);
      } else {
        // Another connection is already asking, and its batch may include this part. Its errors are its own.
        await pending.catch(() => undefined);
        if (isAbort(signal)) throw new Error("aborted");
        if (this.signing === pending) this.signing = null;
      }
    }
  }

  /** Asks for a link for this part and for the ones that come next. */
  private async signBatch(part: number, signal: AbortSignal): Promise<void> {
    const { environment, transport } = this.options;
    const wanted = [
      part,
      ...this.queue.filter((other) => !this.urls.has(other)).slice(0, SIGN_BATCH - 1),
    ];
    const task = transport.signParts(wanted, signal).then((urls) => {
      const expires = environment.now() + URL_LIFETIME_MS;
      for (const [number, url] of urls) this.urls.set(number, { url, expires });
      if (!urls.has(part)) throw new RequestError("INTERNAL", "Missing upload link.", 500);
    });
    this.signing = task;
    try {
      await task;
    } finally {
      if (this.signing === task) this.signing = null;
    }
  }

  private loaded(): number {
    const { file, partSize } = this.options;
    let bytes = 0;
    for (const part of this.etags.keys()) {
      bytes += Math.min(partSize, file.size - (part - 1) * partSize);
    }
    for (const sent of this.inFlight.values()) bytes += sent;
    return Math.min(bytes, file.size);
  }

  private speed(): number | null {
    if (this.phase !== "uploading") return null;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || !last || last.at - first.at < 2000) return null;
    return Math.max(0, ((last.loaded - first.loaded) / (last.at - first.at)) * 1000);
  }

  private setPhase(phase: UploadPhase): void {
    this.phase = phase;
    this.lastEmit = Number.NEGATIVE_INFINITY;
    this.emit();
  }

  private emit(): void {
    const now = this.options.environment.now();
    if (now - this.lastEmit < EMIT_INTERVAL_MS) return;
    this.lastEmit = now;
    this.samples.push({ at: now, loaded: this.loaded() });
    while (this.samples.length > 2 && now - this.samples[0]!.at > SPEED_WINDOW_MS) {
      this.samples.shift();
    }
    this.options.onChange(this.snapshot());
  }
}

function describe(error: RequestError): UploadProblem {
  if (error.status === 401) return PROBLEMS.signedOut;
  if (["NOT_FOUND", "INVALID_STATE", "UPLOAD_INCOMPLETE", "CONFLICT"].includes(error.code)) {
    return PROBLEMS.gone;
  }
  return { code: "SERVER", message: error.message, resumable: true };
}
