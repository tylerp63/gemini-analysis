import { z } from "zod";
import {
  CHECKOUT_ITEMS,
  limits,
  MAX_WINDOW_SECONDS,
  MIN_WINDOW_SECONDS,
  type PaidPlanId,
  TRIAL_WINDOW_SECONDS,
} from "@/config/plans";
import {
  EVENT_ACTIONS,
  EVENT_RESULTS,
  type EventAction,
  type EventResult,
  type MatchStats,
  TEAM_IDS,
  type TeamId,
} from "@/lib/volleyball/types";

/**
 * The shared contract: request bodies, responses, the worker protocol, database rows and error codes.
 * Safe to import in the browser.
 *
 * Times: every `t`, `window_*`, clip `start` and clip `end` in this app is in seconds on the FULL source
 * timeline. The one exception is `HighlightDispatch.clips`, which is in playback-file seconds. Convert with
 * `playbackOffset`.
 */

export type { EventAction, EventResult, MatchStats, TeamId };

// ---------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------

/** HTTP status and default message for each code. Messages are shown to people as they are. */
export const API_ERRORS = {
  BAD_REQUEST: { status: 400, message: "Something in that request was not valid." },
  VALIDATION_FAILED: { status: 400, message: "Check the highlighted fields and try again." },
  UNAUTHENTICATED: { status: 401, message: "Sign in to continue." },
  INVALID_SIGNATURE: { status: 401, message: "The request signature was not valid." },
  NO_CREDITS: { status: 402, message: "You have no match credits left." },
  TRIAL_USED: { status: 402, message: "You have already used your free analysis." },
  FORBIDDEN: { status: 403, message: "You do not have access to this." },
  BAD_ORIGIN: { status: 403, message: "This request came from another site and was blocked." },
  ONBOARDING_REQUIRED: { status: 403, message: "Confirm your age and accept the terms to continue." },
  NOT_FOUND: { status: 404, message: "We could not find that." },
  ALREADY_ACTIVE: { status: 409, message: "This match has already been analyzed or is in progress." },
  INVALID_STATE: { status: 409, message: "That is not possible for this match right now." },
  CONFLICT: { status: 409, message: "This changed while you were working. Refresh and try again." },
  ALREADY_SUBSCRIBED: { status: 409, message: "You already have a plan. Manage it in billing." },
  VIDEO_EXPIRED: { status: 410, message: "This video has been deleted. The report is still here." },
  PAYLOAD_TOO_LARGE: { status: 413, message: "That is too large to send." },
  UNSUPPORTED_MEDIA: { status: 415, message: "Use an MP4, MOV, WebM or MKV video." },
  UPLOAD_INCOMPLETE: { status: 422, message: "The upload did not finish. Try again." },
  RATE_LIMITED: { status: 429, message: "Too many requests. Wait a moment and try again." },
  INTERNAL: { status: 500, message: "Something went wrong on our side. Try again." },
  SERVICE_UNAVAILABLE: { status: 503, message: "This service is not available right now." },
} as const satisfies Record<string, { status: number; message: string }>;

export type ApiErrorCode = keyof typeof API_ERRORS;
export const API_ERROR_CODES = Object.keys(API_ERRORS) as [ApiErrorCode, ...ApiErrorCode[]];

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    /** Field path to message. Only for VALIDATION_FAILED. */
    fields: z.record(z.string(), z.string()).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

export const WORKER_ERROR_CODES = [
  "VIDEO_UNAVAILABLE",
  "VIDEO_INVALID",
  "NOT_VOLLEYBALL",
  "WINDOW_INVALID",
  "AI_UNAVAILABLE",
  "INTERNAL",
] as const;
export type WorkerErrorCode = (typeof WORKER_ERROR_CODES)[number];

/** Codes stored in `jobs.error_code`: the worker's codes plus the ones the web app sets itself. */
export const JOB_ERROR_CODES = [...WORKER_ERROR_CODES, "STALE", "DISPATCH_FAILED"] as const;
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

/** What to show for a failed job. Never show a worker's raw message. */
export const JOB_ERROR_MESSAGES: Record<JobErrorCode, string> = {
  VIDEO_UNAVAILABLE: "We could not open this video. Check that it is public and still online.",
  VIDEO_INVALID: "We could not read this file as a video. Try exporting it as MP4.",
  NOT_VOLLEYBALL: "We could not find a volleyball match in this part of the video.",
  WINDOW_INVALID: "The start or end time is outside the video.",
  AI_UNAVAILABLE: "The analysis service was not available. Try again in a little while.",
  INTERNAL: "Something went wrong during the analysis. Try again.",
  STALE: "The analysis stopped responding. Try again.",
  DISPATCH_FAILED: "We could not start the analysis. Try again.",
};

export function jobErrorMessage(code: string | null): string {
  return JOB_ERROR_MESSAGES[code as JobErrorCode] ?? JOB_ERROR_MESSAGES.INTERNAL;
}

// ---------------------------------------------------------------------------------------------------------
// Shared values
// ---------------------------------------------------------------------------------------------------------

export const SOURCE_TYPES = ["youtube", "upload"] as const;
export const MATCH_STATUSES = [
  "draft",
  "uploading",
  "queued",
  "processing",
  "ready",
  "failed",
] as const;
export const JOB_KINDS = ["analysis", "highlight"] as const;
export const JOB_STATUSES = ["queued", "running", "succeeded", "failed"] as const;
export const GRANT_KINDS = ["monthly", "purchase", "adjustment"] as const;
export const USE_KINDS = ["credit", "trial"] as const;
export const EVENT_SOURCES = ["ai", "user"] as const;
export const HIGHLIGHT_STATUSES = ["queued", "processing", "ready", "failed"] as const;

export type SourceType = (typeof SOURCE_TYPES)[number];
export type MatchStatus = (typeof MATCH_STATUSES)[number];
export type JobKind = (typeof JOB_KINDS)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];
export type GrantKind = (typeof GRANT_KINDS)[number];
export type UseKind = (typeof USE_KINDS)[number];
export type EventSource = (typeof EVENT_SOURCES)[number];
export type HighlightStatus = (typeof HIGHLIGHT_STATUSES)[number];

/** Worker stages in order, with labels for the progress screen. Unknown stages must not break the UI. */
export const ANALYSIS_STAGES = {
  queued: "Waiting to start",
  preparing: "Preparing the video",
  identifying: "Finding the teams",
  tagging: "Tagging every contact",
  merging: "Putting the match together",
  summarizing: "Writing the notes",
  finishing: "Finishing up",
} as const;
export type AnalysisStage = keyof typeof ANALYSIS_STAGES;

export function stageLabel(stage: string | null): string {
  return ANALYSIS_STAGES[stage as AnalysisStage] ?? "Working on it";
}

const uuid = z.uuid();
const teamId = z.enum(TEAM_IDS);
const zone = z.int().min(1).max(6);
const seconds = z.number().min(0).max(86_400);
const trimmed = (max: number) => z.string().trim().max(max);
/** Trims, and turns an empty string into null. */
const optionalText = (max: number) => trimmed(max).transform((value) => value || null).nullable();

export const idParams = z.object({ id: uuid });
export const eventParams = z.object({ id: uuid, eventId: uuid });

export const teamInfoSchema = z.object({
  name: trimmed(80).min(1),
  short_code: trimmed(6),
  jersey_color: trimmed(60),
  initial_court_side: trimmed(24),
});
export type TeamInfo = z.infer<typeof teamInfoSchema>;

/** What the owner may say about a team before the analysis. Sent to the worker as data. */
export const teamHintSchema = z.strictObject({
  name: optionalText(80).default(null),
  jersey_color: optionalText(60).default(null),
});
export type TeamHint = z.infer<typeof teamHintSchema>;

export const tacticalSummarySchema = z.object({
  headline: trimmed(600),
  team_a_strengths: z.array(trimmed(600)).max(12).default([]),
  team_b_strengths: z.array(trimmed(600)).max(12).default([]),
  key_adjustments: z.array(trimmed(600)).max(12).default([]),
  match_notes: trimmed(4000).default(""),
});
export type TacticalSummary = z.infer<typeof tacticalSummarySchema>;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** Returns the video id from a youtube.com or youtu.be link, or null. Playlists and channels are refused. */
export function parseYouTubeId(value: string): string | null {
  let url: URL;
  try {
    const text = value.trim();
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  let id: string | null | undefined = null;
  if (host === "youtu.be") {
    id = url.pathname.split("/")[1];
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const [, first, second] = url.pathname.split("/");
    if (first === "watch") id = url.searchParams.get("v");
    else if (first && ["embed", "live", "shorts", "v"].includes(first)) id = second;
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * Seconds to subtract from a full-timeline time to get a position in the player. An uploaded match plays
 * from `playback.mp4`, which the worker trims to start exactly at `window_start`. YouTube plays the original.
 */
export function playbackOffset(match: Pick<MatchRow, "source_type" | "window_start">): number {
  return match.source_type === "upload" ? match.window_start : 0;
}

// ---------------------------------------------------------------------------------------------------------
// Matches
// ---------------------------------------------------------------------------------------------------------

export const createMatchBody = z
  .strictObject({
    source_type: z.enum(SOURCE_TYPES),
    youtube_url: z.string().trim().max(2048).optional(),
    title: optionalText(140).optional(),
    match_date: z.iso.date().nullish(),
    window_start: seconds,
    window_end: seconds,
    team_a_hint: teamHintSchema.nullish(),
    team_b_hint: teamHintSchema.nullish(),
    my_team: teamId.nullish(),
    my_player: optionalText(40).optional(),
    rights_confirmed: z.literal(true, "Confirm that you have the right to use this video."),
    trial: z.boolean().default(false),
  })
  .check((ctx) => {
    const body = ctx.value;
    const fail = (path: string, message: string) =>
      ctx.issues.push({ code: "custom", path: [path], message, input: body });
    if (body.source_type === "youtube" && !parseYouTubeId(body.youtube_url ?? "")) {
      fail("youtube_url", "Paste a link to one public YouTube video.");
    }
    if (body.source_type === "upload" && body.youtube_url) {
      fail("youtube_url", "Leave the YouTube link out when uploading a file.");
    }
    const length = body.window_end - body.window_start;
    const max = body.trial ? TRIAL_WINDOW_SECONDS : MAX_WINDOW_SECONDS;
    if (length < MIN_WINDOW_SECONDS) {
      fail("window_end", `The end must be at least ${MIN_WINDOW_SECONDS} seconds after the start.`);
    } else if (length > max) {
      fail("window_end", `Choose ${max / 60} minutes or less.`);
    }
  });
export type CreateMatchBody = z.input<typeof createMatchBody>;
export interface CreateMatchResponse {
  id: string;
  status: MatchStatus;
}

export const patchMatchBody = z
  .strictObject({
    title: trimmed(140).min(1).optional(),
    match_date: z.iso.date().nullable().optional(),
    team_a: teamInfoSchema.partial().optional(),
    team_b: teamInfoSchema.partial().optional(),
    my_team: teamId.nullable().optional(),
    my_player: optionalText(40).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one change.");
export type PatchMatchBody = z.input<typeof patchMatchBody>;
export interface MatchResponse {
  match: MatchRow;
}

export const startUploadBody = z.strictObject({
  file_name: trimmed(255).min(1),
  content_type: z.enum(limits.upload.contentTypes, API_ERRORS.UNSUPPORTED_MEDIA.message),
  size: z.int().positive().max(limits.upload.maxBytes, "This file is larger than 10 GB."),
});
export type StartUploadBody = z.input<typeof startUploadBody>;
export interface StartUploadResponse {
  upload_id: string;
  part_size: number;
}

const partNumber = z.int().min(1).max(10_000);

export const uploadPartsBody = z.strictObject({
  part_numbers: z
    .array(partNumber)
    .min(1)
    .max(limits.upload.maxPartsPerRequest)
    .refine((parts) => new Set(parts).size === parts.length, "Part numbers must be unique."),
});
export type UploadPartsBody = z.input<typeof uploadPartsBody>;
export interface UploadPartsResponse {
  parts: { part_number: number; url: string }[];
  expires_in: number;
}

export const completeUploadBody = z.strictObject({
  parts: z
    .array(z.strictObject({ part_number: partNumber, etag: z.string().min(1).max(200) }))
    .min(1)
    .max(10_000)
    .refine(
      (parts) => new Set(parts.map((part) => part.part_number)).size === parts.length,
      "Part numbers must be unique.",
    ),
});
export type CompleteUploadBody = z.input<typeof completeUploadBody>;
export interface CompleteUploadResponse {
  status: MatchStatus;
  size: number;
}

export interface AnalyzeResponse {
  job_id: string;
  status: MatchStatus;
}

export interface JobView {
  id: string;
  kind: JobKind;
  status: JobStatus;
  stage: string | null;
  progress: number;
  error: { code: JobErrorCode; message: string } | null;
}

export interface MatchStatusResponse {
  match_id: string;
  status: MatchStatus;
  is_simulated: boolean;
  /** The latest analysis job, or null before the first one. */
  job: JobView | null;
  highlights: { id: string; status: HighlightStatus; progress: number }[];
}

export interface SignedUrlResponse {
  url: string;
  /** Seconds until the link stops working. */
  expires_in: number;
}

export interface OkResponse {
  ok: true;
}

// ---------------------------------------------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------------------------------------------

const eventFields = {
  set_number: z.int().min(1).max(9),
  rally_number: z.int().min(1).max(999),
  t: seconds,
  team: teamId,
  player: optionalText(40),
  action: z.enum(EVENT_ACTIONS),
  result: z.enum(EVENT_RESULTS),
  point_winner: teamId.nullable(),
  zone_from: zone.nullable(),
  zone_to: zone.nullable(),
  description: trimmed(500),
};

export const createEventBody = z.strictObject({
  ...eventFields,
  player: eventFields.player.default(null),
  point_winner: eventFields.point_winner.default(null),
  zone_from: eventFields.zone_from.default(null),
  zone_to: eventFields.zone_to.default(null),
  description: eventFields.description.default(""),
});
export type CreateEventBody = z.input<typeof createEventBody>;

/**
 * If `team`, `action` or `result` changes and `point_winner` is not sent, the server clears `point_winner`,
 * so the stats engine works out the winner again instead of keeping a stale one.
 */
export const patchEventBody = z
  .strictObject(eventFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Send at least one change.");
export type PatchEventBody = z.input<typeof patchEventBody>;

export interface EventMutationResponse {
  event: MatchEventRow;
  stats: MatchStats;
}
export interface EventDeleteResponse {
  id: string;
  stats: MatchStats;
}

// ---------------------------------------------------------------------------------------------------------
// Highlights and sharing
// ---------------------------------------------------------------------------------------------------------

export const clipSchema = z
  .strictObject({ start: seconds, end: seconds, label: trimmed(120).default("") })
  .refine((clip) => clip.end > clip.start, "A clip must end after it starts.");
export type Clip = z.output<typeof clipSchema>;

export const createHighlightBody = z.strictObject({
  title: trimmed(120).min(1).default("Highlights"),
  clips: z
    .array(clipSchema)
    .min(1, "Choose at least one clip.")
    .max(limits.highlights.maxClips, `Choose ${limits.highlights.maxClips} clips or fewer.`)
    .refine(
      (clips) =>
        clips.reduce((sum, clip) => sum + clip.end - clip.start, 0) <=
        limits.highlights.maxTotalSeconds,
      `Keep the total under ${limits.highlights.maxTotalSeconds / 60} minutes.`,
    ),
});
export type CreateHighlightBody = z.input<typeof createHighlightBody>;
export interface HighlightResponse {
  highlight: HighlightRow;
}

export const createShareBody = z.strictObject({ include_video: z.boolean().default(false) });
export type CreateShareBody = z.input<typeof createShareBody>;
export interface CreateShareResponse {
  id: string;
  /** The full link. Shown once; only its hash is stored. */
  url: string;
  include_video: boolean;
}

// ---------------------------------------------------------------------------------------------------------
// Billing and account
// ---------------------------------------------------------------------------------------------------------

export const checkoutBody = z.strictObject({ item: z.enum(CHECKOUT_ITEMS) });
export type CheckoutBody = z.input<typeof checkoutBody>;
export interface RedirectResponse {
  url: string;
}

export const DELETE_ACCOUNT_PHRASE = "DELETE";
export const deleteAccountBody = z.strictObject({
  confirm: z.literal(DELETE_ACCOUNT_PHRASE, `Type ${DELETE_ACCOUNT_PHRASE} to confirm.`),
});
export type DeleteAccountBody = z.input<typeof deleteAccountBody>;

/** The only profile columns a signed-in user may update directly through Supabase. */
export const profileUpdateSchema = z.strictObject({
  display_name: optionalText(80).optional(),
  email_reports: z.boolean().optional(),
});
export type ProfileUpdate = z.output<typeof profileUpdateSchema>;

/**
 * Sent as `options.data` in `supabase.auth.signUp`. The signup trigger reads these keys and stamps
 * `age_confirmed_at` and `terms_accepted_at`. Never put the date of birth here. OAuth signups carry no such
 * data: the server must set those columns before the person can use the app.
 */
export interface SignupMetadata {
  display_name?: string;
  age_confirmed: true;
  terms_version: string;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  checks: Record<string, "ok" | "error" | "not_configured">;
}

export interface MaintenanceResponse {
  stale_jobs_failed: number;
  videos_deleted: number;
  uploads_abandoned: number;
  rate_limits_purged: number;
  deleted_accounts_cleared: number;
}

// ---------------------------------------------------------------------------------------------------------
// Worker protocol
// ---------------------------------------------------------------------------------------------------------

export const WORKER_TIMESTAMP_HEADER = "x-spf-timestamp";
export const WORKER_SIGNATURE_HEADER = "x-spf-signature";
export const WORKER_SIGNATURE_MAX_AGE_SECONDS = 300;
/** Below Vercel's 4.5 MB request limit. Applies to the body as sent. */
export const WORKER_CALLBACK_MAX_BYTES = 4_000_000;
export const MAX_EVENTS_PER_MATCH = 10_000;

export const analysisDispatchSchema = z.object({
  job_id: uuid,
  kind: z.literal("analysis"),
  callback_url: z.url(),
  source: z.discriminatedUnion("type", [
    z.object({ type: z.literal("youtube"), url: z.url() }),
    z.object({ type: z.literal("upload"), key: z.string().min(1) }),
  ]),
  window: z.object({ start: seconds, end: seconds }),
  hints: z.object({ team_a: teamHintSchema.nullable(), team_b: teamHintSchema.nullable() }),
  playback_key: z.string().min(1),
});
export type AnalysisDispatch = z.infer<typeof analysisDispatchSchema>;

export const highlightDispatchSchema = z.object({
  job_id: uuid,
  kind: z.literal("highlight"),
  callback_url: z.url(),
  playback_key: z.string().min(1),
  output_key: z.string().min(1),
  /** In playback-file seconds: subtract `playbackOffset(match)` from the stored clip times. */
  clips: z.array(z.object({ start: seconds, end: seconds, label: z.string() })).min(1),
});
export type HighlightDispatch = z.infer<typeof highlightDispatchSchema>;

export const dispatchSchema = z.discriminatedUnion("kind", [
  analysisDispatchSchema,
  highlightDispatchSchema,
]);
export type WorkerDispatch = z.infer<typeof dispatchSchema>;

/** One contact as the worker reports it. `seq` orders contacts across the match, starting at 1. */
export const workerEventSchema = z.object({
  ...eventFields,
  seq: z.int().min(0).max(1_000_000),
  confidence: z.number().min(0).max(1).nullable(),
});
export type WorkerEvent = z.infer<typeof workerEventSchema>;

export const analysisResultSchema = z.object({
  title: trimmed(140),
  team_a: teamInfoSchema,
  team_b: teamInfoSchema,
  tactical_summary: tacticalSummarySchema.nullable(),
  events: z.array(workerEventSchema).max(MAX_EVENTS_PER_MATCH),
  duration_seconds: seconds.nullable(),
  playback_key: z.string().min(1).nullable(),
});
export type AnalysisResult = z.infer<typeof analysisResultSchema>;

export const highlightResultSchema = z.object({ output_key: z.string().min(1) });
export type HighlightResult = z.infer<typeof highlightResultSchema>;

/** Token counts for cost tracking. Extra keys are kept. */
export const usageSchema = z.looseObject({
  model: z.string().max(100).optional(),
  requests: z.int().min(0).optional(),
  input_tokens: z.int().min(0).optional(),
  output_tokens: z.int().min(0).optional(),
  thinking_tokens: z.int().min(0).optional(),
});
export type Usage = z.infer<typeof usageSchema>;

const progressCallback = z.object({
  job_id: uuid,
  type: z.literal("progress"),
  stage: trimmed(40),
  progress: z.number().min(0).max(100),
});
const completedCallback = z.object({
  job_id: uuid,
  type: z.literal("completed"),
  // Which shape applies depends on the stored job kind. Parse it with `parseWorkerResult`.
  result: z.unknown(),
  usage: usageSchema.default({}),
  cost_usd: z.number().min(0).nullable().default(null),
});
const failedCallback = z.object({
  job_id: uuid,
  type: z.literal("failed"),
  code: z.enum(WORKER_ERROR_CODES),
  message: trimmed(500).default(""),
});

export const callbackSchema = z.discriminatedUnion("type", [
  progressCallback,
  completedCallback,
  failedCallback,
]);
export type WorkerCallback = z.infer<typeof callbackSchema>;

export function parseWorkerResult(kind: "analysis", result: unknown): AnalysisResult;
export function parseWorkerResult(kind: "highlight", result: unknown): HighlightResult;
export function parseWorkerResult(kind: JobKind, result: unknown): AnalysisResult | HighlightResult {
  return kind === "analysis"
    ? analysisResultSchema.parse(result)
    : highlightResultSchema.parse(result);
}

/** `applied` is false when the job had already finished, which is not an error. */
export interface CallbackResponse {
  ok: true;
  applied: boolean;
}

// ---------------------------------------------------------------------------------------------------------
// Database rows. Types, not interfaces: the Supabase client needs implicit index signatures.
// ---------------------------------------------------------------------------------------------------------

export type ProfileRow = {
  id: string;
  display_name: string | null;
  age_confirmed_at: string | null;
  terms_accepted_at: string | null;
  terms_version: string | null;
  stripe_customer_id: string | null;
  free_trial_used_at: string | null;
  email_reports: boolean;
  created_at: string;
  updated_at: string;
};

export type SubscriptionRow = {
  user_id: string;
  stripe_subscription_id: string;
  plan: PaidPlanId;
  /** Stripe's subscription status, unchanged. */
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  last_event_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CreditGrantRow = {
  id: string;
  user_id: string;
  kind: GrantKind;
  amount: number;
  remaining: number;
  expires_at: string | null;
  source_ref: string;
  /** Set when the purchase was refunded or disputed. A revoked grant can never be spent or refilled. */
  revoked_at: string | null;
  created_at: string;
};

export type CreditUseRow = {
  id: string;
  user_id: string;
  grant_id: string | null;
  /** Null after the match is deleted. The use still counts. */
  match_id: string | null;
  kind: UseKind;
  refunded_at: string | null;
  created_at: string;
};

export type StripeEventRow = {
  id: string;
  type: string;
  processed_at: string | null;
  error: string | null;
  created_at: string;
};

/** Before the analysis `team_a` and `team_b` may hold only the owner's hints. */
export type StoredTeam = Partial<{ [K in keyof TeamInfo]: TeamInfo[K] | null }>;

export type MatchRow = {
  id: string;
  user_id: string;
  title: string | null;
  source_type: SourceType;
  youtube_video_id: string | null;
  source_key: string | null;
  /** The open R2 multipart upload, while one exists. */
  upload_id: string | null;
  playback_key: string | null;
  source_bytes: number | null;
  duration_seconds: number | null;
  window_start: number;
  window_end: number;
  status: MatchStatus;
  is_trial: boolean;
  is_simulated: boolean;
  match_date: string | null;
  team_a: StoredTeam | null;
  team_b: StoredTeam | null;
  my_team: TeamId | null;
  my_player: string | null;
  tactical_summary: TacticalSummary | null;
  stats: MatchStats | null;
  /**
   * Counts stats writes. To recompute safely: read this, then read the events, then update with
   * `.eq("stats_version", old)` and `stats_version: old + 1`. No updated row means someone else got there
   * first, so start again. The calculation rules have their own version in `stats.engine_version`.
   */
  stats_version: number;
  video_expires_at: string | null;
  video_deleted_at: string | null;
  rights_confirmed_at: string;
  created_at: string;
  updated_at: string;
};

export type MatchEventRow = {
  id: string;
  match_id: string;
  set_number: number;
  rally_number: number;
  seq: number;
  t: number;
  team: TeamId;
  player: string | null;
  action: EventAction;
  result: EventResult;
  point_winner: TeamId | null;
  zone_from: number | null;
  zone_to: number | null;
  description: string;
  confidence: number | null;
  source: EventSource;
  edited_at: string | null;
  deleted_at: string | null;
  /** The AI version from before the first edit. */
  original: WorkerEvent | null;
  created_at: string;
};

export type JobRow = {
  id: string;
  match_id: string;
  user_id: string;
  kind: JobKind;
  status: JobStatus;
  stage: string | null;
  progress: number;
  attempt: number;
  error_code: string | null;
  error_message: string | null;
  heartbeat_at: string;
  usage: Usage | null;
  cost_usd: number | null;
  created_at: string;
  updated_at: string;
};

export type HighlightRow = {
  id: string;
  match_id: string;
  user_id: string;
  job_id: string | null;
  title: string;
  clips: Clip[];
  output_key: string | null;
  status: HighlightStatus;
  created_at: string;
  updated_at: string;
};

export type ShareLinkRow = {
  id: string;
  match_id: string;
  user_id: string;
  token_hash: string;
  include_video: boolean;
  revoked_at: string | null;
  created_at: string;
};

/** Waits for one last clean-up of files stored after the account was deleted. */
export type DeletedAccountRow = { id: string; created_at: string };
export type RateLimitRow = { key: string; window_start: string; count: number };

/**
 * Some columns are hidden from signed-in users, so `select("*")` fails on these two tables with the user's
 * client. Pass these column lists instead. The admin client can read everything.
 */
export const JOB_USER_COLUMNS =
  "id,match_id,user_id,kind,status,stage,progress,attempt,error_code,heartbeat_at,created_at,updated_at";
export const SHARE_LINK_USER_COLUMNS = "id,match_id,user_id,include_video,revoked_at,created_at";

export type JobUserRow = Omit<JobRow, "error_message" | "usage" | "cost_usd">;
export type ShareLinkUserRow = Omit<ShareLinkRow, "token_hash">;

/** Messages raised by the database functions. `src/lib/http.ts` maps them to API errors. */
export const DB_ERROR_CODES = ["NO_CREDITS", "TRIAL_USED", "ALREADY_ACTIVE", "NOT_FOUND"] as const;
export type DbErrorCode = (typeof DB_ERROR_CODES)[number];

/** Argument of `complete_analysis`. The web app computes `stats` from `events` before calling it. */
export type CompleteAnalysisPayload = AnalysisResult & {
  stats: MatchStats;
  usage: Usage;
  cost_usd: number | null;
  /** When uploaded video must be deleted. Null for YouTube. */
  video_expires_at: string | null;
};
