/** All prices, credit counts and product limits. Prices are provisional. */

export const PLAN_IDS = ["free", "player", "plus"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const PAID_PLAN_IDS = ["player", "plus"] as const;
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];

export const CHECKOUT_ITEMS = ["player", "plus", "extra"] as const;
export type CheckoutItem = (typeof CHECKOUT_ITEMS)[number];

const MINUTE = 60;
const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

export interface Plan {
  id: PlanId;
  name: string;
  priceUsd: number;
  /** Match credits granted each billing period. */
  creditsPerPeriod: number;
  summary: string;
  features: readonly string[];
}

/** Longest video window one credit covers. */
export const MAX_WINDOW_SECONDS = 150 * MINUTE;
/** Longest window for the single free analysis. */
export const TRIAL_WINDOW_SECONDS = 10 * MINUTE;
export const MIN_WINDOW_SECONDS = 10;

export const plans: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Free",
    priceUsd: 0,
    creditsPerPeriod: 0,
    summary: "Try it on a short stretch of your own match.",
    features: ["Full sample match", "One analysis of up to 10 minutes"],
  },
  player: {
    id: "player",
    name: "Player",
    priceUsd: 19,
    creditsPerPeriod: 2,
    summary: "For a match or two each month.",
    features: [
      "2 full matches per month",
      "Up to 150 minutes per match",
      "Share links, trends and highlight clips",
    ],
  },
  plus: {
    id: "plus",
    name: "Player Plus",
    priceUsd: 39,
    creditsPerPeriod: 5,
    summary: "For club season and tournament weekends.",
    features: [
      "5 full matches per month",
      "Up to 150 minutes per match",
      "Share links, trends and highlight clips",
    ],
  },
};

export const extraMatch = {
  id: "extra",
  name: "Extra match",
  priceUsd: 9,
  credits: 1,
  summary: "One full match. Does not expire. No subscription needed.",
} as const;

export const limits = {
  upload: {
    maxBytes: 10 * GIB,
    partSizeBytes: 16 * MIB,
    maxPartsPerRequest: 50,
    partUrlTtlSeconds: 60 * MINUTE,
    contentTypes: ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska"],
  },
  highlights: { maxClips: 40, maxTotalSeconds: 10 * MINUTE },
  playbackUrlTtlSeconds: 60 * MINUTE,
  downloadUrlTtlSeconds: 5 * MINUTE,
  retention: {
    videoDays: 90,
    abandonedUploadHours: 24,
    /** A running job that reports nothing for this long has died. */
    staleJobMinutes: 30,
    /** A job that waits for a free worker reports nothing until it starts. */
    queuedJobHours: 6,
  },
  /** Per user in 24 hours. A failed analysis is refunded, but the worker has often been paid for by then. */
  daily: { analysisStarts: 10, unusableVideos: 4 },
  /** Refunding a monthly credit after its period ended gives a replacement that lasts this long. */
  expiredRefundDays: 30,
} as const;

export function planCredits(plan: PaidPlanId): number {
  return plans[plan].creditsPerPeriod;
}

export function formatPrice(usd: number): string {
  return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`;
}
