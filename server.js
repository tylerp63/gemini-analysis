"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const Stripe = require("stripe");
const { GoogleGenAI } = require("@google/genai");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const firebaseConfig = require("./firebase-applet-config.json");
const {
  enrichSessionWithStats,
  parseTimestampToSeconds,
  sessionToFirestoreFields,
} = require("./src/volleyball");
const { createBilling, BillingError } = require("./src/billing");

const GEMINI_MODEL_ID = "gemini-4-neon";
const FRONTEND_DIR = path.join(__dirname, "frontend");
const UPLOADS_DIR = path.join(os.tmpdir(), "setpoint-film-uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Initialize Firebase Admin SDK with explicit projectId & named databaseId
const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const stripeKey = (process.env.STRIPE_SECRET_KEY || "").trim();
const billing = createBilling({
  db: adminDb,
  stripe: stripeKey ? new Stripe(stripeKey) : null,
  livemode: /_live_/.test(stripeKey),
  webhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || "").trim(),
});

const ALLOWED_VIDEO_MIMES = {
  ".mp4": "video/mp4",
  ".mov": "video/mov",
  ".webm": "video/webm",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpg",
  ".avi": "video/avi",
  ".wmv": "video/wmv",
  ".3gp": "video/3gpp",
  ".flv": "video/x-flv",
};

const VOLLEYBALL_ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    match_title: {
      type: "string",
      description: "Descriptive title for the volleyball match or segment.",
    },
    team_a: {
      type: "object",
      properties: {
        name: { type: "string" },
        short_code: { type: "string" },
        jersey_color: { type: "string" },
        initial_court_side: { type: "string" },
      },
      required: ["name", "short_code", "jersey_color", "initial_court_side"],
    },
    team_b: {
      type: "object",
      properties: {
        name: { type: "string" },
        short_code: { type: "string" },
        jersey_color: { type: "string" },
        initial_court_side: { type: "string" },
      },
      required: ["name", "short_code", "jersey_color", "initial_court_side"],
    },
    tactical_summary: {
      type: "object",
      properties: {
        headline: { type: "string" },
        team_a_strengths: { type: "array", items: { type: "string" } },
        team_b_strengths: { type: "array", items: { type: "string" } },
        key_adjustments: { type: "array", items: { type: "string" } },
        match_notes: { type: "string" },
      },
      required: [
        "headline",
        "team_a_strengths",
        "team_b_strengths",
        "key_adjustments",
        "match_notes",
      ],
    },
    events: {
      type: "array",
      items: {
        type: "object",
        properties: {
          rally_number: { type: "integer" },
          set_number: { type: "integer" },
          timestamp: {
            type: "string",
            description: "Exact video timestamp in MM:SS or HH:MM:SS format.",
          },
          team: { type: "string", enum: ["team_a", "team_b"] },
          player: {
            type: ["string", "null"],
            description: "Jersey number and role if visible, e.g. '#12 OH', or null.",
          },
          action: {
            type: "string",
            enum: [
              "serve",
              "receive",
              "set",
              "attack",
              "block",
              "dig",
              "freeball",
              "fault",
            ],
          },
          result: {
            type: "string",
            enum: [
              "ace",
              "kill",
              "assist",
              "stuff_block",
              "block_touch",
              "dig_success",
              "pass_3",
              "pass_2",
              "pass_1",
              "pass_0",
              "in_play",
              "blocked",
              "error",
            ],
          },
          point_winner: {
            type: ["string", "null"],
            enum: ["team_a", "team_b", null],
          },
          zone_from: { type: ["integer", "null"] },
          zone_to: { type: ["integer", "null"] },
          description: { type: "string" },
          confidence: { type: "number" },
        },
        required: [
          "rally_number",
          "set_number",
          "timestamp",
          "team",
          "player",
          "action",
          "result",
          "point_winner",
          "zone_from",
          "zone_to",
          "description",
          "confidence",
        ],
      },
    },
  },
  required: ["match_title", "team_a", "team_b", "tactical_summary", "events"],
};

const SYSTEM_INSTRUCTION = `You are an elite NCAA/FIVB volleyball video scout and DataVolley statistician powered by Gemini 4 Neon.
Watch the volleyball video carefully and annotate every visible rally chronologically for BOTH teams (team_a and team_b).

Rules for accurate volleyball scouting:
1. Identify both teams clearly by scoreboard labels, court side (near/far or left/right), and jersey colors. Note contrasting libero jerseys so libero digs and receptions are credited to the correct team.
2. Tag key contacts in each rally in chronological order with precise MM:SS timestamps:
   - serve: 'ace', 'error', or 'in_play'.
   - receive: grade serve-receive quality on the 0-3 scale ('pass_3' perfect, 'pass_2' good, 'pass_1' out-of-system, 'pass_0' overpass/shank).
   - set: mark 'assist' ONLY when the set directly leads to a 'kill'; otherwise 'in_play' or 'error'.
   - attack: 'kill', 'blocked' (stuff-blocked for opponent point), 'error' (out/net), or 'in_play'.
   - block: 'stuff_block' (immediate point), 'block_touch' (kept in play), or 'error'. When an attack is stuff-blocked, tag the attacker's attack as 'blocked' (point_winner=null) followed by the defender's block as 'stuff_block' (point_winner=blocking team).
   - dig: 'dig_success' or 'error'.
   - freeball / fault: tag net violations, ball-handling faults, or freeball errors.
3. Set point_winner ('team_a' or 'team_b') on EXACTLY ONE event per rally — the final rally-ending contact. All earlier contacts in that rally MUST have point_winner set to null.
4. Use standard FIVB court zones 1 through 6 (1=Right Back, 2=Right Front, 3=Middle Front, 4=Left Front, 5=Left Back, 6=Middle Back) whenever visible.`;

function extractYoutubeId(rawUrl) {
  const cleaned = String(rawUrl || "").trim();
  if (!cleaned) return null;
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch (_) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  let candidate = null;
  if (host.includes("youtu.be")) {
    candidate = parsed.pathname.replace(/^\/+/, "").split("/")[0];
  } else if (host.includes("youtube.com") || host.includes("youtube-nocookie.com")) {
    if (parsed.pathname === "/watch") {
      candidate = parsed.searchParams.get("v");
    } else {
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (segs.length >= 2 && ["shorts", "embed", "live", "v"].includes(segs[0])) {
        candidate = segs[1];
      }
    }
  }
  return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
}

function canonicalizeYoutubeUrl(rawUrl) {
  const vid = extractYoutubeId(rawUrl);
  if (!vid) {
    throw new Error(
      "Invalid YouTube URL. Please enter a public YouTube match link (e.g. https://www.youtube.com/watch?v=...)."
    );
  }
  return { url: `https://www.youtube.com/watch?v=${vid}`, videoId: vid };
}

function siteApiKey() {
  for (const name of ["GEMINI_API_KEY", "GOOGLE_API_KEY"]) {
    const val = (process.env[name] || "").trim();
    if (val) return val;
  }
  return null;
}

// With a key of its own the site is a hosted product: it pays for each analysis, so
// matches count against a plan. Without one, coaches bring a key and nothing is counted.
const isHosted = () => siteApiKey() !== null;

function resolveApiKey(headerKey) {
  return siteApiKey() || String(headerKey || "").trim() || null;
}

function buildUserPrompt({ teamAHint, teamBHint, clipStart, clipEnd, focusNotes }) {
  const lines = [
    "Watch this volleyball game footage and generate a complete rally-by-rally event log and tactical scouting breakdown for both teams.",
  ];
  if (teamAHint) lines.push(`- Team A hint from coach: ${teamAHint}`);
  if (teamBHint) lines.push(`- Team B hint from coach: ${teamBHint}`);
  if (clipStart != null || clipEnd != null) {
    const s = `${Math.floor(Number(clipStart) || 0)}s`;
    const e = clipEnd != null ? `${Math.floor(Number(clipEnd))}s` : "end";
    lines.push(
      `- Focus strictly on the video window from ${s} to ${e}. Report timestamps relative to the full video timeline in MM:SS.`
    );
  }
  if (focusNotes) lines.push(`- Additional scouting instructions: ${focusNotes}`);
  lines.push(
    "Ensure every rally has sequential rally_number values, accurate MM:SS timestamps, zone_from/zone_to (1-6) where visible, and point_winner set only on each rally's final contact."
  );
  return lines.join("\n");
}

function buildVideoMetadata({ fps, clipStart, clipEnd }) {
  const meta = {};
  const fpsNum = Number(fps);
  if (fpsNum && fpsNum !== 1) meta.fps = fpsNum;
  if (clipStart != null && Number(clipStart) > 0) meta.startOffset = `${Math.floor(Number(clipStart))}s`;
  if (clipEnd != null && Number(clipEnd) > 0) meta.endOffset = `${Math.floor(Number(clipEnd))}s`;
  return Object.keys(meta).length > 0 ? meta : undefined;
}

async function invokeGemini4Neon({ apiKey, videoPart, promptText, thinkingLevel }) {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: 900000 },
  });

  // Per Gemini 4 Neon specs: omit temperature/topP/topK, place videoPart before text prompt, use 65536 maxOutputTokens
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL_ID,
    contents: [
      {
        role: "user",
        parts: [videoPart, { text: promptText }],
      },
    ],
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      thinkingConfig: {
        thinkingLevel: thinkingLevel || "high",
        includeThoughts: true,
      },
      maxOutputTokens: 65536,
      responseMimeType: "application/json",
      responseJsonSchema: VOLLEYBALL_ANALYSIS_SCHEMA,
    },
  });

  const thoughts = [];
  const answerChunks = [];
  const parts = response?.candidates?.[0]?.content?.parts || [];
  for (const part of parts) {
    if (part.thought && part.text) {
      thoughts.push(part.text.trim());
    } else if (part.text) {
      answerChunks.push(part.text);
    }
  }

  const rawJson = answerChunks.join("").trim() || String(response?.text || "").trim();
  if (!rawJson) {
    throw new Error("Gemini 4 Neon returned an empty response. Check video visibility or clip window.");
  }

  const um = response?.usageMetadata || {};
  const tokenUsage = {};
  if (typeof um.promptTokenCount === "number") tokenUsage.input_tokens = um.promptTokenCount;
  if (typeof um.candidatesTokenCount === "number") tokenUsage.output_tokens = um.candidatesTokenCount;
  if (typeof um.thoughtsTokenCount === "number") tokenUsage.thinking_tokens = um.thoughtsTokenCount;
  if (typeof um.totalTokenCount === "number") tokenUsage.total_tokens = um.totalTokenCount;

  return {
    payload: JSON.parse(rawJson),
    thoughtSummary: thoughts.length > 0 ? thoughts.join("\n\n") : null,
    tokenUsage,
  };
}

function buildSessionFromGemini({
  sessionId,
  payload,
  sourceType,
  sourceUrl,
  youtubeVideoId,
  thinkingLevel,
  fps,
  clipStart,
  clipEnd,
  thoughtSummary,
  tokenUsage,
}) {
  const ta = payload.team_a || {};
  const tb = payload.team_b || {};
  const tac = payload.tactical_summary || {};

  const events = (payload.events || []).map((item, idx) => ({
    id: `ev-${String(idx + 1).padStart(4, "0")}`,
    rally_number: Math.max(1, Number(item.rally_number) || 1),
    set_number: Math.max(1, Number(item.set_number) || 1),
    timestamp: String(item.timestamp || "00:00"),
    timestamp_seconds: parseTimestampToSeconds(item.timestamp || "00:00"),
    team: item.team === "team_b" ? "team_b" : "team_a",
    player: item.player || null,
    action: item.action || "attack",
    result: item.result || "in_play",
    point_winner: ["team_a", "team_b"].includes(item.point_winner) ? item.point_winner : null,
    zone_from: Number.isInteger(item.zone_from) && item.zone_from >= 1 && item.zone_from <= 6 ? item.zone_from : null,
    zone_to: Number.isInteger(item.zone_to) && item.zone_to >= 1 && item.zone_to <= 6 ? item.zone_to : null,
    description: String(item.description || "Volleyball contact").trim(),
    confidence: typeof item.confidence === "number" ? item.confidence : 0.9,
  }));

  const teamA = {
    id: "team_a",
    name: ta.name || "Team A",
    short_code: String(ta.short_code || "TMA").slice(0, 4).toUpperCase(),
    jersey_color: ta.jersey_color || "Home Jersey",
    initial_court_side: ta.initial_court_side || "near",
  };
  const teamB = {
    id: "team_b",
    name: tb.name || "Team B",
    short_code: String(tb.short_code || "TMB").slice(0, 4).toUpperCase(),
    jersey_color: tb.jersey_color || "Away Jersey",
    initial_court_side: tb.initial_court_side || "far",
  };

  return enrichSessionWithStats({
    session_id: sessionId,
    title: payload.match_title || `${teamA.name} vs. ${teamB.name}`,
    source_type: sourceType,
    source_url: sourceUrl,
    youtube_video_id: youtubeVideoId || null,
    model_used: GEMINI_MODEL_ID,
    thinking_level: thinkingLevel,
    fps_sampled: fps,
    clip_start_seconds: clipStart ?? null,
    clip_end_seconds: clipEnd ?? null,
    thought_summary: thoughtSummary,
    token_usage: tokenUsage,
    team_a: teamA,
    team_b: teamB,
    tactical_summary: {
      headline: tac.headline || `${teamA.name} vs. ${teamB.name} Film Breakdown`,
      team_a_strengths: Array.isArray(tac.team_a_strengths) ? tac.team_a_strengths : [],
      team_b_strengths: Array.isArray(tac.team_b_strengths) ? tac.team_b_strengths : [],
      key_adjustments: Array.isArray(tac.key_adjustments) ? tac.key_adjustments : [],
      match_notes: tac.match_notes || "",
    },
    events,
  });
}

async function persistSessionToFirestore(session, uid, displayName) {
  const fields = sessionToFirestoreFields(session, uid, displayName);
  await adminDb
    .collection("matches")
    .doc(session.session_id)
    .set({
      ...fields,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
}

// Express Application
const app = express();

// Stripe signs the exact bytes it sent, so this comes before JSON parsing.
app.post("/api/billing/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
  try {
    res.json({ result: await billing.handleWebhook(req.body, req.headers["stripe-signature"]) });
  } catch (err) {
    if (!(err instanceof BillingError)) console.error("Stripe webhook failed:", err.message);
    // Anything but a 2xx makes Stripe send the event again later.
    res.status(err.status || 500).json({ detail: "Webhook not processed." });
  }
});

app.use(express.json({ limit: "4mb" }));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || ".mp4").toLowerCase() || ".mp4";
    cb(null, `${crypto.randomBytes(8).toString("hex")}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 512 * 1024 * 1024 },
});

const JOBS = new Map();

async function requireAuth(req, res, next) {
  const authHeader = String(req.headers.authorization || "");
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ detail: "Please sign in with Google to analyze and save match film." });
  }
  const idToken = authHeader.slice("Bearer ".length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({ detail: "Invalid or expired sign-in token. Please sign in again." });
  }
}

function sendBillingError(res, err) {
  if (err instanceof BillingError) return res.status(err.status).json({ detail: err.message, code: err.code });
  console.error("Billing failed:", err.message);
  return res.status(503).json({ detail: "Your plan could not be checked. Try again in a minute.", code: "unavailable" });
}

function siteOrigin(req) {
  const fixed = (process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0].trim();
  return `${proto}://${req.get("host")}`;
}

// Turn someone away before they upload half a gigabyte, not after.
async function requireMatchLeft(req, res, next) {
  if (!isHosted()) return next();
  try {
    await billing.check(req.user.uid);
    return next();
  } catch (err) {
    return sendBillingError(res, err);
  }
}

const holdMatch = async (uid, jobId) => {
  if (isHosted()) await billing.reserve(uid, jobId);
};
const settleMatch = async (uid, jobId, succeeded) => {
  if (!isHosted()) return;
  try {
    await billing.settle(uid, jobId, succeeded);
  } catch (err) {
    console.error("Could not update a match count:", err.message);
  }
};

app.get("/api/account", requireAuth, async (req, res) => {
  try {
    res.json(await billing.getAccount(req.user.uid));
  } catch (err) {
    sendBillingError(res, err);
  }
});

app.post("/api/billing/refresh", requireAuth, async (req, res) => {
  try {
    res.json(await billing.refresh(req.user.uid));
  } catch (err) {
    sendBillingError(res, err);
  }
});

app.post("/api/billing/choose", requireAuth, async (req, res) => {
  try {
    res.json({ url: await billing.choosePlan(req.user, req.body?.plan, siteOrigin(req)) });
  } catch (err) {
    sendBillingError(res, err);
  }
});

app.post("/api/billing/portal", requireAuth, async (req, res) => {
  try {
    res.json({ url: await billing.openPortal(req.user.uid, siteOrigin(req)) });
  } catch (err) {
    sendBillingError(res, err);
  }
});

app.get("/api/config", (_req, res) => {
  res.json({
    model: GEMINI_MODEL_ID,
    api_key_configured: isHosted(),
    hosted: isHosted(),
    billing_ready: billing.ready,
    supported_thinking_levels: ["low", "medium", "high", "xhigh"],
    default_thinking_level: "high",
    supported_extensions: Object.keys(ALLOWED_VIDEO_MIMES).sort(),
  });
});

app.post("/api/analyze/youtube", requireAuth, async (req, res) => {
  const apiKey = resolveApiKey(req.headers["x-gemini-api-key"]);
  if (!apiKey) {
    return res.status(401).json({
      detail: "Gemini API key required. Click the API Key button in the top bar to enter your paid-tier Gemini API key.",
    });
  }

  const {
    youtube_url,
    thinking_level = "high",
    fps = 1.0,
    clip_start = null,
    clip_end = null,
    team_a_hint = null,
    team_b_hint = null,
    focus_notes = null,
  } = req.body || {};
  const sampleFps = Math.min(isHosted() ? 2 : 5, Math.max(0.2, Number(fps) || 1));

  let canonical;
  try {
    canonical = canonicalizeYoutubeUrl(youtube_url);
  } catch (err) {
    return res.status(400).json({ detail: err.message });
  }

  if (clip_start != null && clip_end != null && Number(clip_end) <= Number(clip_start)) {
    return res.status(400).json({ detail: "Clip end time must be greater than clip start time." });
  }

  const jobId = `job-${crypto.randomBytes(5).toString("hex")}`;
  try {
    await holdMatch(req.user.uid, jobId);
  } catch (err) {
    return sendBillingError(res, err);
  }
  const job = {
    job_id: jobId,
    ownerId: req.user.uid,
    status: "running",
    stage: `Gemini 4 Neon (${thinking_level} thinking) is watching YouTube game film...`,
    started_at: Date.now(),
    elapsed_seconds: 0,
    session_id: null,
    error: null,
  };
  JOBS.set(jobId, job);

  (async () => {
    try {
      const videoMetadata = buildVideoMetadata({ fps: sampleFps, clipStart: clip_start, clipEnd: clip_end });
      const videoPart = {
        fileData: { fileUri: canonical.url },
        ...(videoMetadata ? { videoMetadata } : {}),
      };
      const promptText = buildUserPrompt({
        teamAHint: team_a_hint,
        teamBHint: team_b_hint,
        clipStart: clip_start,
        clipEnd: clip_end,
        focusNotes: focus_notes,
      });

      const { payload, thoughtSummary, tokenUsage } = await invokeGemini4Neon({
        apiKey,
        videoPart,
        promptText,
        thinkingLevel: ["low", "medium", "high", "xhigh"].includes(thinking_level) ? thinking_level : "high",
      });

      const sessionId = `yt-${crypto.randomBytes(5).toString("hex")}`;
      const session = buildSessionFromGemini({
        sessionId,
        payload,
        sourceType: "youtube",
        sourceUrl: canonical.url,
        youtubeVideoId: canonical.videoId,
        thinkingLevel: thinking_level,
        fps: sampleFps,
        clipStart: clip_start,
        clipEnd: clip_end,
        thoughtSummary,
        tokenUsage,
      });

      job.stage = "Saving tagged contacts and dual-team stats...";
      await persistSessionToFirestore(session, req.user.uid, req.user.name || "Coach");
      await settleMatch(req.user.uid, jobId, true);

      job.session_id = sessionId;
      job.status = "completed";
      job.stage = "Analysis complete!";
      job.elapsed_seconds = Math.round((Date.now() - job.started_at) / 100) / 10;
    } catch (err) {
      await settleMatch(req.user.uid, jobId, false);
      job.status = "failed";
      job.error = err?.message || String(err);
      job.stage = "Analysis failed";
      job.elapsed_seconds = Math.round((Date.now() - job.started_at) / 100) / 10;
    }
  })();

  return res.json(job);
});

app.post("/api/analyze/upload", requireAuth, requireMatchLeft, upload.single("video"), async (req, res) => {
  const apiKey = resolveApiKey(req.headers["x-gemini-api-key"]);
  if (!apiKey) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    return res.status(401).json({
      detail: "Gemini API key required. Click the API Key button in the top bar to enter your paid-tier Gemini API key.",
    });
  }

  if (!req.file) {
    return res.status(400).json({ detail: "No video file received." });
  }

  const ext = path.extname(req.file.originalname || ".mp4").toLowerCase() || ".mp4";
  const mimeType = ALLOWED_VIDEO_MIMES[ext] || req.file.mimetype || "video/mp4";
  if (!mimeType.startsWith("video/")) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ detail: `Unsupported file format '${ext}'. Upload MP4, MOV, or WebM.` });
  }

  const thinkingLevel = ["low", "medium", "high", "xhigh"].includes(req.body?.thinking_level)
    ? req.body.thinking_level
    : "high";
  const fps = Math.min(isHosted() ? 2 : 5, Math.max(0.2, Number(req.body?.fps) || 1));
  const clipStart = req.body?.clip_start != null && req.body.clip_start !== "" ? Number(req.body.clip_start) : null;
  const clipEnd = req.body?.clip_end != null && req.body.clip_end !== "" ? Number(req.body.clip_end) : null;

  if (clipStart != null && clipEnd != null && clipEnd <= clipStart) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ detail: "Clip end time must be greater than clip start time." });
  }

  const playbackUrl = `/uploads/${path.basename(req.file.path)}`;
  const jobId = `job-${crypto.randomBytes(5).toString("hex")}`;
  try {
    await holdMatch(req.user.uid, jobId);
  } catch (err) {
    fs.unlink(req.file.path, () => {});
    return sendBillingError(res, err);
  }
  const job = {
    job_id: jobId,
    ownerId: req.user.uid,
    status: "running",
    stage: "Uploading match video to Gemini Files API...",
    started_at: Date.now(),
    elapsed_seconds: 0,
    session_id: null,
    error: null,
  };
  JOBS.set(jobId, job);

  (async () => {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 900000 } });
    let uploadedName = null;
    try {
      let uploaded = await ai.files.upload({
        file: req.file.path,
        config: {
          mimeType,
          displayName: req.file.originalname || path.basename(req.file.path),
        },
      });
      uploadedName = uploaded.name;

      const pollStart = Date.now();
      while (!uploaded.state || uploaded.state === "PROCESSING") {
        if (Date.now() - pollStart > 600000) {
          throw new Error("Timed out waiting for video frame indexing.");
        }
        job.stage = "Indexing video frames & audio stream...";
        await new Promise((r) => setTimeout(r, 3000));
        uploaded = await ai.files.get({ name: uploadedName });
      }

      if (uploaded.state !== "ACTIVE") {
        throw new Error(`Video processing failed with state: ${uploaded.state}`);
      }

      job.stage = `Gemini 4 Neon (${thinkingLevel} thinking) is watching game film and tagging rallies...`;
      const videoMetadata = buildVideoMetadata({ fps, clipStart, clipEnd });
      const videoPart = {
        fileData: {
          fileUri: uploaded.uri,
          mimeType: uploaded.mimeType || mimeType,
        },
        ...(videoMetadata ? { videoMetadata } : {}),
      };
      const promptText = buildUserPrompt({
        teamAHint: req.body?.team_a_hint || null,
        teamBHint: req.body?.team_b_hint || null,
        clipStart,
        clipEnd,
        focusNotes: req.body?.focus_notes || null,
      });

      const { payload, thoughtSummary, tokenUsage } = await invokeGemini4Neon({
        apiKey,
        videoPart,
        promptText,
        thinkingLevel,
      });

      const sessionId = `mp4-${crypto.randomBytes(5).toString("hex")}`;
      const session = buildSessionFromGemini({
        sessionId,
        payload,
        sourceType: "upload",
        sourceUrl: playbackUrl,
        youtubeVideoId: null,
        thinkingLevel,
        fps,
        clipStart,
        clipEnd,
        thoughtSummary,
        tokenUsage,
      });

      job.stage = "Saving tagged contacts and dual-team stats...";
      await persistSessionToFirestore(session, req.user.uid, req.user.name || "Coach");
      await settleMatch(req.user.uid, jobId, true);

      job.session_id = sessionId;
      job.status = "completed";
      job.stage = "Analysis complete!";
      job.elapsed_seconds = Math.round((Date.now() - job.started_at) / 100) / 10;
    } catch (err) {
      await settleMatch(req.user.uid, jobId, false);
      job.status = "failed";
      job.error = err?.message || String(err);
      job.stage = "Analysis failed";
      job.elapsed_seconds = Math.round((Date.now() - job.started_at) / 100) / 10;
    } finally {
      if (uploadedName) {
        try {
          await ai.files.delete({ name: uploadedName });
        } catch (_) {}
      }
    }
  })();

  return res.json(job);
});

app.get("/api/jobs/:jobId", requireAuth, (req, res) => {
  const job = JOBS.get(req.params.jobId);
  if (!job || job.ownerId !== req.user.uid) {
    return res.status(404).json({ detail: "Analysis job not found." });
  }
  if (job.status === "queued" || job.status === "running") {
    job.elapsed_seconds = Math.round((Date.now() - job.started_at) / 100) / 10;
  }
  return res.json(job);
});

app.use("/uploads", express.static(UPLOADS_DIR));
app.use("/static", express.static(FRONTEND_DIR));

app.get("/", (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, "index.html"));
});

app.get("/pricing", (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, "pricing.html"));
});

app.get("/film", (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, "film.html"));
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
app.listen(port, host, () => {
  console.log(`Setpoint Film server listening at http://localhost:${port}`);
});
