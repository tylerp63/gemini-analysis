import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/supabase/server", () => ({ getSessionUser: async () => null }));

const { grantCredits, reserveMatch, revokeGrant, summarizeGrants } = await import("./index");

beforeEach(() => rpc.mockReset());

describe("summarizeGrants", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  const soon = "2027-01-20T00:00:00Z";
  const later = "2027-02-01T00:00:00Z";
  const grant = (kind: "monthly" | "purchase" | "adjustment", remaining: number, expires_at: string | null) => ({
    kind,
    remaining,
    expires_at,
    revoked_at: null as string | null,
  });

  it("adds up what can be spent and finds what expires first", () => {
    const balance = summarizeGrants(
      [
        grant("monthly", 2, later),
        grant("monthly", 3, later),
        grant("adjustment", 1, soon),
        grant("purchase", 4, null),
      ],
      false,
      now,
    );
    expect(balance).toEqual({
      total: 10,
      monthly: 5,
      purchased: 4,
      adjustments: 1,
      nextExpiry: { at: soon, credits: 1 },
      trialAvailable: false,
    });
  });

  it("adds grants that expire together", () => {
    const { nextExpiry } = summarizeGrants([grant("monthly", 2, later), grant("monthly", 3, later)], true, now);
    expect(nextExpiry).toEqual({ at: later, credits: 5 });
  });

  it("leaves out expired, spent and revoked grants", () => {
    const balance = summarizeGrants(
      [
        grant("monthly", 2, now.toISOString()),
        grant("purchase", 0, null),
        { ...grant("purchase", 1, null), revoked_at: soon },
      ],
      true,
      now,
    );
    expect(balance).toMatchObject({ total: 0, nextExpiry: null, trialAvailable: true });
  });
});

describe("database wrappers", () => {
  it("grants with the reference that makes it happen once", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    const expiresAt = new Date("2027-02-01T00:00:00Z");
    await expect(
      grantCredits({ userId: "u", kind: "monthly", amount: 2, expiresAt, sourceRef: "in_1" }),
    ).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("grant_credits", {
      p_user: "u",
      p_kind: "monthly",
      p_amount: 2,
      p_expires: "2027-02-01T00:00:00.000Z",
      p_source_ref: "in_1",
    });
  });

  it("turns database codes into API errors when spending", async () => {
    rpc.mockResolvedValueOnce({ data: "job-1", error: null });
    await expect(reserveMatch("u", "m")).resolves.toBe("job-1");
    for (const code of ["NO_CREDITS", "TRIAL_USED", "ALREADY_ACTIVE", "NOT_FOUND"]) {
      rpc.mockResolvedValueOnce({ data: null, error: { message: code } });
      await expect(reserveMatch("u", "m")).rejects.toMatchObject({ name: "ApiError", code });
    }
  });

  it("passes other database failures on", async () => {
    const error = { message: "connection lost", code: "08006" };
    rpc.mockResolvedValue({ data: null, error });
    await expect(reserveMatch("u", "m")).rejects.toBe(error);
    await expect(revokeGrant("cs_1")).rejects.toBe(error);
  });
});
