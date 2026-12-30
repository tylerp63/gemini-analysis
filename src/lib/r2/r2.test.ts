import { beforeEach, describe, expect, it, vi } from "vitest";
import { limits } from "@/config/plans";
import { fakeR2 } from "@/lib/matches/testing/fake-r2";
import {
  deleteMatchObjects,
  deleteUserObjects,
  highlightKey,
  matchPrefix,
  parseKey,
  playbackKey,
  presignGet,
  presignParts,
  sourceKey,
  userPrefix,
} from ".";

const U = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const M = "33333333-3333-4333-8333-333333333333";
const M2 = "44444444-4444-4444-8444-444444444444";
const PART = limits.upload.partSizeBytes;

beforeEach(() => {
  vi.stubEnv("R2_ACCOUNT_ID", "acct");
  vi.stubEnv("R2_ACCESS_KEY_ID", "key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
  vi.stubEnv("R2_BUCKET", "videos");
});

describe("keys", () => {
  it("builds keys from ids only", () => {
    expect(sourceKey(U, M)).toBe(`users/${U}/matches/${M}/source`);
    expect(playbackKey(U, M)).toBe(`users/${U}/matches/${M}/playback.mp4`);
    expect(highlightKey(U, M, M2)).toBe(`users/${U}/matches/${M}/highlights/${M2}.mp4`);
  });

  it.each(["", "..", `${U}/`, "../../x", `${U}\n`, "%"])("refuses %j as an id", (bad) => {
    expect(() => userPrefix(bad)).toThrow();
    expect(() => matchPrefix(U, bad)).toThrow();
    expect(() => highlightKey(U, M, bad)).toThrow();
  });

  it("reads ids back only from keys of our shape", () => {
    expect(parseKey(playbackKey(U, M))).toEqual({ userId: U, matchId: M });
    for (const bad of ["users/x/matches/y/z", `users/${U}/`, `a/${U}/matches/${M}/x`, ""]) {
      expect(parseKey(bad)).toBeNull();
    }
  });
});

describe("presigned links", () => {
  it("signs the exact length of each part and adds no checksum", async () => {
    const size = PART * 2 + 5;
    const parts = await presignParts({
      key: sourceKey(U, M),
      uploadId: "up",
      size,
      partNumbers: [1, 3],
    });
    expect(parts.map((part) => part.part_number)).toEqual([1, 3]);
    for (const { url } of parts) {
      const { origin, pathname, searchParams: query } = new URL(url);
      expect(origin).toBe("https://acct.r2.cloudflarestorage.com");
      expect(pathname).toBe(`/videos/users/${U}/matches/${M}/source`);
      expect(query.get("X-Amz-SignedHeaders")).toBe("content-length;host");
      expect(query.get("X-Amz-Expires")).toBe("3600");
      expect(query.get("uploadId")).toBe("up");
      expect([...query.keys()].join()).not.toMatch(/checksum/i);
    }
    // Same part, different file size: the signature must differ, so the length is really covered.
    const [longer] = await presignParts({
      key: sourceKey(U, M),
      uploadId: "up",
      size: size + 1,
      partNumbers: [3],
    });
    const sign = (url: string) => new URL(url).searchParams.get("X-Amz-Signature");
    expect(sign(longer!.url)).not.toBe(sign(parts[1]!.url));
  });

  it("cleans the download name", async () => {
    const url = new URL(await presignGet("k", 300, 'a"b\r\n.mp4'));
    expect(url.searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="a_b__.mp4"',
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
  });
});

describe("deleting", () => {
  it("removes one match, or one user, across pages and open uploads, and nothing else", async () => {
    const r2 = fakeR2();
    for (const key of [
      sourceKey(U, M),
      playbackKey(U, M),
      highlightKey(U, M, U),
      highlightKey(U, M, U2),
      highlightKey(U, M, M2),
      playbackKey(U, M2),
      playbackKey(U2, M),
    ]) {
      r2.objects.set(key, 1);
    }
    r2.uploads.set("a", sourceKey(U, M));
    r2.uploads.set("b", sourceKey(U, M2));
    r2.uploads.set("c", sourceKey(U2, M));

    expect(await deleteMatchObjects(U, M)).toBe(5);
    expect([...r2.objects.keys()]).toEqual([playbackKey(U, M2), playbackKey(U2, M)]);
    expect([...r2.uploads.keys()]).toEqual(["b", "c"]);

    expect(await deleteUserObjects(U)).toBe(1);
    expect([...r2.objects.keys()]).toEqual([playbackKey(U2, M)]);
    expect([...r2.uploads.keys()]).toEqual(["c"]);
  });
});
