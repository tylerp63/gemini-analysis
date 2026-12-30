import { describe, expect, it } from "vitest";
import { RequestError } from "@/lib/api-client";
import {
  type MultipartOptions,
  MultipartUpload,
  PartError,
  type UploadEnvironment,
  type UploadSnapshot,
  type UploadTransport,
} from "./multipart";

/** Storage and server in memory. Each test overrides the part that misbehaves. */
function setup(overrides: Partial<UploadTransport> = {}, options: Partial<MultipartOptions> = {}) {
  let clock = 0;
  let online = true;
  let wake: (() => void) | null = null;
  const stored = new Map<number, string>();
  const log = {
    signed: [] as number[][],
    puts: [] as number[],
    completed: [] as { part_number: number; etag: string }[][],
    parallel: 0,
    most: 0,
    slept: [] as number[],
  };
  const snapshots: UploadSnapshot[] = [];
  const partOf = (url: string) => Number(url.split("/").pop()!.split("?")[0]);

  const transport: UploadTransport = {
    async signParts(numbers) {
      log.signed.push(numbers);
      return new Map(numbers.map((n) => [n, `https://storage.test/${n}?v=${log.signed.length}`]));
    },
    async putPart(url, body, onProgress) {
      const part = partOf(url);
      log.puts.push(part);
      log.parallel += 1;
      log.most = Math.max(log.most, log.parallel);
      await new Promise((resolve) => setTimeout(resolve, 1));
      clock += 400;
      onProgress(body.size);
      log.parallel -= 1;
      stored.set(part, await body.text());
      return `"etag-${part}"`;
    },
    async complete(parts) {
      log.completed.push(parts);
    },
    ...overrides,
  };
  const environment: UploadEnvironment = {
    now: () => clock,
    random: () => 1,
    async sleep(ms) {
      log.slept.push(ms);
      clock += ms;
    },
    online: () => online,
    waitUntilOnline: () =>
      new Promise((resolve) => {
        wake = resolve;
      }),
  };
  const saved = new Map<number, string>();
  const upload = new MultipartUpload({
    file: new Blob(["aaaabbbbccccddddee"]),
    partSize: 4,
    transport,
    environment,
    onChange: (snapshot) => snapshots.push(snapshot),
    onPart: (part, etag) => saved.set(part, etag),
    ...options,
  });
  return {
    upload,
    log,
    stored,
    saved,
    snapshots,
    goOffline: () => (online = false),
    goOnline: () => {
      online = true;
      wake?.();
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("MultipartUpload", () => {
  it("sends every part, in parallel, and completes in order", async () => {
    const { upload, log, stored, saved } = setup({}, { concurrency: 3 });
    await upload.resume();
    expect(upload.snapshot()).toMatchObject({ phase: "done", loaded: 18, total: 18, problem: null });
    expect([...stored].sort(([a], [b]) => a - b).map(([, text]) => text)).toEqual([
      "aaaa",
      "bbbb",
      "cccc",
      "dddd",
      "ee",
    ]);
    expect(log.most).toBe(3);
    expect(log.completed).toHaveLength(1);
    expect(log.completed[0]!.map((part) => part.part_number)).toEqual([1, 2, 3, 4, 5]);
    expect(saved.size).toBe(5);
    expect(log.signed.flat().sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("continues from saved parts and sends only the rest", async () => {
    const { upload, log } = setup({}, { finished: new Map([[1, "x"], [3, "y"], [99, "stale"]]) });
    expect(upload.snapshot().loaded).toBe(8);
    await upload.resume();
    expect(log.puts.sort()).toEqual([2, 4, 5]);
    expect(log.completed[0]).toHaveLength(5);
    expect(log.completed[0]![0]).toEqual({ part_number: 1, etag: "x" });
  });

  it("only completes when a refresh happened after the last part", async () => {
    const finished = new Map([1, 2, 3, 4, 5].map((n) => [n, `e${n}`]));
    const { upload, log } = setup({}, { finished });
    await upload.resume();
    expect(log.puts).toEqual([]);
    expect(upload.snapshot().phase).toBe("done");
  });

  it("retries a dropped part with growing waits and a new link", async () => {
    let failures = 3;
    const urls: string[] = [];
    const { upload, log } = setup(
      {
        async putPart(url) {
          urls.push(url);
          if (failures-- > 0) throw new PartError(0);
          return "e";
        },
      },
      { file: new Blob(["aaaa"]) },
    );
    await upload.resume();
    expect(upload.snapshot().phase).toBe("done");
    expect(log.slept).toEqual([1000, 2000, 4000]);
    expect(new Set(urls).size).toBe(4);
  });

  it("stops after repeated errors and can then be continued", async () => {
    let broken = true;
    const { upload, saved } = setup(
      {
        async putPart(url) {
          if (broken && url.includes("/2?")) throw new PartError(503);
          return "e";
        },
      },
      { concurrency: 1 },
    );
    await upload.resume();
    expect(upload.snapshot()).toMatchObject({
      phase: "failed",
      problem: { code: "CONNECTION", resumable: true },
    });
    expect([...saved.keys()]).toEqual([1]);
    broken = false;
    await upload.resume();
    expect(upload.snapshot()).toMatchObject({ phase: "done", problem: null });
  });

  it("pauses, keeps finished parts, and does not finish on its own", async () => {
    const { upload, log } = setup({}, { concurrency: 1 });
    const run = upload.resume();
    await tick();
    upload.pause();
    await run;
    const sent = upload.snapshot().loaded;
    await tick();
    expect(upload.snapshot().phase).toBe("paused");
    expect(upload.snapshot().loaded).toBe(sent);
    expect(log.completed).toEqual([]);
    await upload.resume();
    expect(upload.snapshot().phase).toBe("done");
    expect(new Set(log.puts).size).toBe(5);
  });

  it("waits while offline without using up tries, then goes on", async () => {
    let connected = false;
    const context = setup(
      {
        async putPart() {
          if (!connected) throw new PartError(0);
          return "e";
        },
      },
      { concurrency: 1 },
    );
    context.goOffline();
    const run = context.upload.resume();
    await tick();
    expect(context.upload.snapshot().phase).toBe("waiting");
    expect(context.log.slept).toEqual([]);
    connected = true;
    context.goOnline();
    await run;
    expect(context.upload.snapshot().phase).toBe("done");
  });

  it.each([
    [new RequestError("INVALID_STATE", "x", 409), "GONE", false],
    [new RequestError("UNAUTHENTICATED", "x", 401), "SIGNED_OUT", true],
    [new RequestError("FORBIDDEN", "No access.", 403), "SERVER", true],
  ])("stops at once when the server refuses: %s", async (error, code, resumable) => {
    const { upload, log } = setup({
      async signParts() {
        throw error;
      },
    });
    await upload.resume();
    expect(upload.snapshot()).toMatchObject({ phase: "failed", problem: { code, resumable } });
    expect(log.slept).toEqual([]);
  });

  it("reports an upload that storage no longer knows", async () => {
    const { upload } = setup({
      async putPart() {
        throw new PartError(404);
      },
    });
    await upload.resume();
    expect(upload.snapshot().problem?.code).toBe("GONE");
    await upload.resume();
    expect(upload.snapshot().phase).toBe("failed");
  });

  it("explains when the browser may not read the ETag", async () => {
    const { upload, log } = setup({ putPart: async () => null });
    await upload.resume();
    expect(upload.snapshot().problem?.code).toBe("STORAGE_CONFIG");
    expect(log.completed).toEqual([]);
  });

  it("obeys Retry-After and repeats a lost completion", async () => {
    let calls = 0;
    const { upload, log } = setup({
      async complete() {
        calls += 1;
        if (calls === 1) throw new RequestError("RATE_LIMITED", "x", 429, {}, 45);
        if (calls === 2) throw new RequestError("NETWORK", "x");
      },
    });
    await upload.resume();
    expect(calls).toBe(3);
    expect(log.slept[0]).toBe(45_000);
    expect(upload.snapshot().phase).toBe("done");
  });

  it("does nothing more after it is cancelled", async () => {
    const { upload, log } = setup({}, { concurrency: 1 });
    const run = upload.resume();
    await tick();
    upload.cancel();
    await run;
    const sent = log.puts.length;
    await upload.resume();
    await tick();
    expect(upload.snapshot().phase).toBe("cancelled");
    expect(log.puts.length).toBe(sent);
    expect(log.completed).toEqual([]);
  });

  it("replaces links before they expire", async () => {
    let first = true;
    const context = setup(
      {
        async putPart(url) {
          context.log.puts.push(Number(/\/(\d+)\?/.exec(url)![1]));
          if (first) {
            first = false;
            await context.upload["options"].environment.sleep(50 * 60_000, new AbortController().signal);
          }
          return "e";
        },
      },
      { concurrency: 1 },
    );
    await context.upload.resume();
    expect(context.log.signed[0]).toEqual([1, 2, 3, 4, 5]);
    expect(context.log.signed[1]![0]).toBe(2);
    expect(context.upload.snapshot().phase).toBe("done");
  });
});
