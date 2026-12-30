import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/database";
import { isPlanRenewing, periodJustChanged } from "./renewal";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const hours = (count: number) => new Date(NOW + count * 3_600_000).toISOString();
const period = (start: number, end: number, extra = {}) => ({
  status: "active",
  current_period_start: hours(start),
  current_period_end: hours(end),
  cancel_at_period_end: false,
  ...extra,
});

describe("periodJustChanged", () => {
  it.each([
    ["the new period began", period(-0.3, 720), true],
    ["the old period ended and the update has not arrived", period(-720, -0.3), true],
    ["the middle of a period", period(-300, 420), false],
    ["long after an unpaid start", period(-7, 713), false],
    ["the plan ended for good", period(-720, -0.3, { cancel_at_period_end: true }), false],
    ["the payment failed", period(-0.3, 720, { status: "past_due" }), false],
    ["no plan", null, false],
  ])("%s", (_name, subscription, expected) => expect(periodJustChanged(subscription, NOW)).toBe(expected));
});

it("stops waiting once this period's credits were given, even if they are spent", async () => {
  const client = (grants: object[]) => {
    const start = new Date(Date.now() - 60_000).toISOString();
    const answers = {
      subscriptions: { data: { ...period(0, 720), current_period_start: start }, error: null },
      credit_grants: { data: grants, error: null },
    };
    const from = (table: keyof typeof answers) => {
      const query = { select: () => query, eq: () => query, gt: () => query } as Record<string, unknown>;
      query.maybeSingle = query.limit = async () => answers[table];
      return query;
    };
    return { from } as unknown as SupabaseClient<Database>;
  };
  expect(await isPlanRenewing(client([]), "user")).toBe(true);
  expect(await isPlanRenewing(client([{ id: "grant" }]), "user")).toBe(false);
});
