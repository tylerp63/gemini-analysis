import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";

import firebaseConfig from "../firebase-applet-config.json";
import {
  enrichSessionWithStats,
  firestoreDocToSession,
  getDemoSession,
  sessionToFirestoreFields,
} from "./volleyball";

// Normalize 127.0.0.1 -> localhost on load per Firebase Auth redirect domain requirements
if (typeof window !== "undefined" && window.location.hostname === "127.0.0.1") {
  const normalizedUrl = new URL(window.location.href);
  normalizedUrl.hostname = "localhost";
  window.location.replace(normalizedUrl.toString());
}

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(firebaseApp);

const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
};

function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid || null,
      email: u?.email || null,
      emailVerified: u?.emailVerified || null,
      isAnonymous: u?.isAnonymous || null,
      tenantId: u?.tenantId || null,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const state = {
  config: { api_key_configured: false, model: "gemini-4-neon" },
  byokKey: sessionStorage.getItem("volleyneon_gemini_key") || "",
  user: null,
  unsubMatches: null,
  savedSessionsMap: new Map(),
  demoSession: getDemoSession(),
  session: getDemoSession(),
  ingestSource: "youtube",
  selectedUploadFile: null,
  activeEventId: null,
  videoDuration: 48,
  currentTime: 0,
  ytApiReady: false,
  ytPlayer: null,
  ytPollTimer: null,
  jobPollTimer: null,
  pendingSelectSessionId: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatSeconds(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function parseOptionalTimeInput(raw) {
  const txt = (raw || "").trim();
  if (!txt) return null;
  if (/^\d+(\.\d+)?$/.test(txt)) return Number(txt);
  const parts = txt.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function formatHittingPct(val, attempts) {
  if (!attempts) return "—";
  const num = Number(val) || 0;
  const sign = num < 0 ? "-" : "";
  const absFixed = Math.abs(num).toFixed(3);
  return sign + (absFixed.startsWith("0.") ? absFixed.slice(1) : absFixed);
}

function hasUsableApiKey() {
  return Boolean(state.config.api_key_configured || state.byokKey);
}

function updateApiKeyBadge() {
  const dot = $("api-status-dot");
  const txt = $("api-status-text");
  const msg = $("server-key-status-msg");
  const ready = hasUsableApiKey();
  dot.classList.toggle("ready", ready);
  if (state.byokKey) {
    txt.textContent = "API Key: Active";
  } else if (state.config.api_key_configured) {
    txt.textContent = "API Key: Ready";
  } else {
    txt.textContent = "Set API Key";
  }
  if (msg) {
    msg.textContent = state.config.api_key_configured
      ? "A default Gemini API key is active on this server. You can optionally override it for your current browser session below."
      : "Enter your paid-tier Gemini API key below to analyze new YouTube links and MP4 uploads with Gemini 4 Neon.";
  }
}

function showStandaloneSignInLink() {
  const link = $("link-open-standalone");
  if (!link) return;
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === "127.0.0.1") {
    standaloneUrl.hostname = "localhost";
  }
  link.href = standaloneUrl.toString();
  link.style.display = "inline-flex";
}

function updateAuthUI() {
  const btnSignIn = $("btn-google-signin");
  const chip = $("user-chip");
  const nameEl = $("user-display-name");
  const standaloneLink = $("link-open-standalone");

  if (state.user) {
    btnSignIn.style.display = "none";
    standaloneLink.style.display = "none";
    chip.style.display = "inline-flex";
    nameEl.textContent = state.user.displayName || "Signed In";
  } else {
    chip.style.display = "none";
    btnSignIn.style.display = "inline-flex";
    if (window.self !== window.top) {
      showStandaloneSignInLink();
    }
  }
}

async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;

  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === "127.0.0.1") {
    standaloneUrl.hostname = "localhost";
    window.location.replace(standaloneUrl.toString());
    return null;
  }

  try {
    const cred = await signInWithPopup(auth, new GoogleAuthProvider());
    return cred.user;
  } catch (err) {
    const code = err?.code || "";
    if (
      window.self !== window.top ||
      [
        "auth/popup-blocked",
        "auth/popup-closed-by-user",
        "auth/cancelled-popup-request",
        "auth/unauthorized-domain",
      ].includes(code)
    ) {
      showStandaloneSignInLink();
    }
    showJobBanner(
      "Sign-in required to save match film",
      code === "auth/unauthorized-domain"
        ? "Auth domain is still propagating (~60s). Reload shortly or click 'Open in Browser to Sign In'."
        : "Sign in with Google (or click 'Open in Browser to Sign In' if popups are blocked in this preview).",
      true,
      false
    );
    return null;
  }
}

async function buildAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (state.byokKey) {
    headers["X-Gemini-Api-Key"] = state.byokKey;
  }
  if (auth.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

// Firestore Live Subscription (gated strictly inside onAuthStateChanged)
function initAuthAndMatchesListener() {
  if (window.self !== window.top) {
    showStandaloneSignInLink();
  }

  onAuthStateChanged(auth, (user) => {
    if (state.unsubMatches) {
      state.unsubMatches();
      state.unsubMatches = null;
    }
    state.user = user;
    state.savedSessionsMap.clear();
    updateAuthUI();

    if (!user) {
      state.session = state.demoSession;
      renderAll(true);
      return;
    }

    const q = query(collection(db, "matches"), where("ownerId", "==", user.uid));
    state.unsubMatches = onSnapshot(
      q,
      (snap) => {
        state.savedSessionsMap.clear();
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          const sess = firestoreDocToSession(docSnap.id, data);
          sess._updatedMs = data.updatedAt?.toMillis?.() || data.createdAt?.toMillis?.() || 0;
          state.savedSessionsMap.set(docSnap.id, sess);
        });

        if (state.pendingSelectSessionId && state.savedSessionsMap.has(state.pendingSelectSessionId)) {
          const targetId = state.pendingSelectSessionId;
          state.pendingSelectSessionId = null;
          state.session = state.savedSessionsMap.get(targetId);
          renderAll(true);
          return;
        }

        if (state.session && state.savedSessionsMap.has(state.session.session_id)) {
          const prevId = state.session.session_id;
          state.session = state.savedSessionsMap.get(prevId);
          renderAll(false);
        } else {
          renderSessionDropdown();
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, "matches");
        } catch (wrapped) {
          showJobBanner("Could not load saved matches", err?.message || String(wrapped), true, false);
        }
      }
    );
  });
}

// Video Player Abstraction
function ensureYouTubeIframeApi() {
  if (window.YT && window.YT.Player) {
    state.ytApiReady = true;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      state.ytApiReady = true;
      if (typeof prevCallback === "function") prevCallback();
      resolve();
    };
    if (!existing) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
    setTimeout(resolve, 3500);
  });
}

function stopYouTubePolling() {
  if (state.ytPollTimer) {
    clearInterval(state.ytPollTimer);
    state.ytPollTimer = null;
  }
}

async function mountVideoForSession(session) {
  const html5 = $("html5-video");
  const ytWrap = $("yt-player-wrap");
  const speedControls = $("speed-controls");
  stopYouTubePolling();

  const maxEventSec = (session.events || []).reduce((m, e) => Math.max(m, e.timestamp_seconds || 0), 30);
  state.videoDuration = Math.max(maxEventSec + 4, 30);
  state.currentTime = 0;

  if (session.source_type === "youtube" && session.youtube_video_id) {
    html5.pause();
    html5.removeAttribute("src");
    html5.style.display = "none";
    ytWrap.style.display = "block";
    speedControls.style.display = "none";

    await ensureYouTubeIframeApi();
    if (window.YT && window.YT.Player) {
      if (state.ytPlayer && typeof state.ytPlayer.loadVideoById === "function") {
        state.ytPlayer.loadVideoById(session.youtube_video_id, session.clip_start_seconds || 0);
      } else {
        $("yt-player-host").innerHTML = "";
        state.ytPlayer = new window.YT.Player("yt-player-host", {
          videoId: session.youtube_video_id,
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            start: Math.floor(session.clip_start_seconds || 0),
          },
          events: {
            onReady: () => {
              const dur = state.ytPlayer.getDuration?.() || 0;
              if (dur > 0) {
                state.videoDuration = dur;
                renderTimelineMarkers();
              }
            },
          },
        });
      }
      state.ytPollTimer = setInterval(() => {
        if (state.ytPlayer && typeof state.ytPlayer.getCurrentTime === "function") {
          const t = Number(state.ytPlayer.getCurrentTime()) || 0;
          const d = Number(state.ytPlayer.getDuration?.()) || 0;
          if (d > 0 && Math.abs(d - state.videoDuration) > 1) {
            state.videoDuration = d;
            renderTimelineMarkers();
          }
          onPlayheadUpdate(t);
        }
      }, 250);
    } else {
      $("yt-player-host").innerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(
        session.youtube_video_id
      )}?rel=0&enablejsapi=1" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    }
  } else {
    if (state.ytPlayer && typeof state.ytPlayer.stopVideo === "function") {
      try {
        state.ytPlayer.stopVideo();
      } catch (_) {}
    }
    ytWrap.style.display = "none";
    html5.style.display = "block";
    speedControls.style.display = "flex";
    if (html5.getAttribute("src") !== session.source_url) {
      html5.src = session.source_url;
      html5.load();
    }
  }
  onPlayheadUpdate(0);
}

function seekVideoTo(seconds, autoPlay = false) {
  const target = Math.max(0, Number(seconds) || 0);
  const session = state.session;
  if (!session) return;

  if (session.source_type === "youtube") {
    if (state.ytPlayer && typeof state.ytPlayer.seekTo === "function") {
      state.ytPlayer.seekTo(target, true);
      if (autoPlay && typeof state.ytPlayer.playVideo === "function") {
        state.ytPlayer.playVideo();
      }
    }
  } else {
    const html5 = $("html5-video");
    html5.currentTime = target;
    if (autoPlay) {
      html5.play().catch(() => {});
    }
  }
  onPlayheadUpdate(target);
}

function onPlayheadUpdate(currentSec) {
  state.currentTime = currentSec;
  const dur = Math.max(1, state.videoDuration || 48);
  const pct = Math.min(100, Math.max(0, (currentSec / dur) * 100));
  $("timeline-playhead").style.left = `${pct.toFixed(2)}%`;
  $("timecode-readout").textContent = `${formatSeconds(currentSec)} / ${formatSeconds(dur)}`;

  if (!state.session) return;
  const events = state.session.events || [];
  let latestPast = null;
  for (const ev of events) {
    if (ev.timestamp_seconds <= currentSec + 0.35) {
      latestPast = ev;
    } else {
      break;
    }
  }

  const liveA = latestPast ? latestPast.score_team_a : 0;
  const liveB = latestPast ? latestPast.score_team_b : 0;
  $("sb-live-playhead-score").textContent = `At ${formatSeconds(currentSec)}: ${state.session.team_a.short_code} ${liveA}–${liveB} ${state.session.team_b.short_code}`;

  const hud = $("hud-event-pill");
  if (latestPast && Math.abs(currentSec - latestPast.timestamp_seconds) <= 1.85) {
    const tCode = latestPast.team === "team_a" ? state.session.team_a.short_code : state.session.team_b.short_code;
    const pLabel = latestPast.player ? ` ${escapeHtml(latestPast.player)}` : "";
    const resLabel = latestPast.result.replace(/_/g, " ").toUpperCase();
    hud.innerHTML = `<strong style="color: ${
      latestPast.team === "team_a" ? "var(--team-a-bright)" : "var(--team-b-bright)"
    }">[${escapeHtml(tCode)}${pLabel}]</strong> ${escapeHtml(latestPast.action.toUpperCase())} • ${escapeHtml(
      resLabel
    )} — ${escapeHtml(latestPast.description)}`;
    hud.classList.add("active");
  } else {
    hud.classList.remove("active");
  }

  const nextActiveId = latestPast ? latestPast.id : null;
  if (nextActiveId !== state.activeEventId) {
    state.activeEventId = nextActiveId;
    document.querySelectorAll(".event-row").forEach((el) => {
      const match = el.dataset.eventId === nextActiveId;
      el.classList.toggle("active-event", match);
      if (match && $("chk-autoscroll").checked) {
        const feed = $("event-feed");
        const top = el.offsetTop - feed.offsetTop - feed.clientHeight / 2 + el.clientHeight / 2;
        feed.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      }
    });
  }
}

// Rendering
function getOrderedSessions() {
  const saved = [...state.savedSessionsMap.values()].sort((a, b) => (b._updatedMs || 0) - (a._updatedMs || 0));
  return [...saved, state.demoSession];
}

function renderSessionDropdown() {
  const sel = $("session-selector");
  sel.innerHTML = "";
  const all = getOrderedSessions();
  for (const item of all) {
    const opt = document.createElement("option");
    opt.value = item.session_id;
    const prefix = item.is_sample
      ? "[Sample] "
      : item.source_type === "youtube"
      ? "[YouTube] "
      : "[Video] ";
    opt.textContent = `${prefix}${item.title} (${(item.events || []).length} tags)`;
    if (state.session && state.session.session_id === item.session_id) {
      opt.selected = true;
    }
    sel.appendChild(opt);
  }
  const btnDel = $("btn-delete-match");
  if (btnDel) {
    btnDel.style.display = state.session && !state.session.is_sample && state.user ? "inline-flex" : "none";
  }
}

function renderScoreboardAndHeader() {
  const s = state.session;
  if (!s) return;

  $("sb-code-a").textContent = s.team_a.short_code;
  $("sb-name-a").textContent = s.team_a.name;
  $("sb-jersey-a").textContent = s.team_a.jersey_color;

  $("sb-code-b").textContent = s.team_b.short_code;
  $("sb-name-b").textContent = s.team_b.name;
  $("sb-jersey-b").textContent = s.team_b.jersey_color;

  const ptsA = s.stats_team_a ? s.stats_team_a.points_won : 0;
  const ptsB = s.stats_team_b ? s.stats_team_b.points_won : 0;
  $("sb-score-a").textContent = ptsA;
  $("sb-score-b").textContent = ptsB;
  $("sb-rally-count").textContent = `${(s.rallies || []).length} Rallies`;
  $("sb-event-count").textContent = `${(s.events || []).length} Contacts`;

  $("match-title-heading").textContent = s.title;
  const srcBadge = s.source_type === "youtube" ? "YouTube Match" : s.is_sample ? "Sample Court Film" : "Uploaded Match Film";
  $("match-source-subtitle").textContent = `${srcBadge} • Gemini 4 Neon (${s.thinking_level} thinking, ${s.fps_sampled} FPS)`;

  $("tl-label-a").textContent = s.team_a.short_code;
  $("tl-label-b").textContent = s.team_b.short_code;

  const fTeam = $("filter-team");
  fTeam.options[1].textContent = `${s.team_a.short_code} — ${s.team_a.name}`;
  fTeam.options[2].textContent = `${s.team_b.short_code} — ${s.team_b.name}`;

  const cTeam = $("court-filter-team");
  cTeam.options[1].textContent = `${s.team_a.short_code} Only`;
  cTeam.options[2].textContent = `${s.team_b.short_code} Only`;

  $("ev-team").options[0].textContent = `${s.team_a.short_code} — ${s.team_a.name}`;
  $("ev-team").options[1].textContent = `${s.team_b.short_code} — ${s.team_b.name}`;
  $("ev-point-winner").options[1].textContent = `Point ${s.team_a.short_code}`;
  $("ev-point-winner").options[2].textContent = `Point ${s.team_b.short_code}`;
}

function renderTimelineMarkers() {
  const track = $("timeline-track");
  const playhead = $("timeline-playhead");
  track.innerHTML = "";
  track.appendChild(playhead);

  if (!state.session) return;
  const dur = Math.max(1, state.videoDuration || 48);

  for (const ev of state.session.events || []) {
    const pct = Math.min(99.2, Math.max(0.8, (ev.timestamp_seconds / dur) * 100));
    const dot = document.createElement("div");
    const teamCls = ev.team === "team_a" ? "team-a" : "team-b";
    const ptCls = ev.point_winner ? "point" : "";
    dot.className = `timeline-marker ${teamCls} ${ptCls}`.trim();
    dot.style.left = `${pct.toFixed(2)}%`;
    const tCode = ev.team === "team_a" ? state.session.team_a.short_code : state.session.team_b.short_code;
    dot.title = `${ev.timestamp} [${tCode}] ${ev.action.toUpperCase()} (${ev.result.replace(/_/g, " ")})`;
    dot.addEventListener("mouseenter", () => {
      $("tl-hover-hint").textContent = dot.title;
    });
    dot.addEventListener("mouseleave", () => {
      $("tl-hover-hint").textContent = "Click any dot to jump to contact";
    });
    dot.addEventListener("click", (e) => {
      e.stopPropagation();
      seekVideoTo(ev.timestamp_seconds, true);
    });
    track.appendChild(dot);
  }
}

function resultBadgeClass(result) {
  if (["kill", "ace", "assist", "stuff_block", "dig_success", "pass_3"].includes(result)) {
    return "badge-result-positive";
  }
  if (["error", "blocked", "pass_0"].includes(result)) {
    return "badge-result-error";
  }
  return "badge-result-neutral";
}

function formatResultLabel(result) {
  const map = {
    pass_3: "3-PT PASS",
    pass_2: "2-PT PASS",
    pass_1: "1-PT PASS",
    pass_0: "0-PT PASS",
    stuff_block: "STUFF BLOCK",
    block_touch: "BLOCK TOUCH",
    dig_success: "DIG",
    in_play: "IN PLAY",
  };
  return map[result] || String(result).toUpperCase();
}

function renderEventFeed() {
  const feed = $("event-feed");
  feed.innerHTML = "";
  if (!state.session) return;

  const teamFilter = $("filter-team").value;
  const actionFilter = $("filter-action").value;
  const outcomeFilter = $("filter-outcome").value;

  const allEvents = state.session.events || [];
  const filtered = allEvents.filter((ev) => {
    if (teamFilter !== "all" && ev.team !== teamFilter) return false;
    if (actionFilter !== "all" && ev.action !== actionFilter) return false;
    if (outcomeFilter === "points" && !ev.point_winner) return false;
    if (outcomeFilter === "kills_aces_blocks" && !["kill", "ace", "stuff_block"].includes(ev.result)) return false;
    if (outcomeFilter === "errors" && !["error", "blocked", "pass_0"].includes(ev.result)) return false;
    return true;
  });

  $("filtered-count-label").textContent =
    filtered.length === allEvents.length
      ? `Showing all ${allEvents.length} contacts`
      : `Showing ${filtered.length} of ${allEvents.length} contacts`;

  const rallyMap = new Map();
  for (const r of state.session.rallies || []) {
    rallyMap.set(`${r.set_number}-${r.rally_number}`, r);
  }

  let lastRallyKey = null;
  for (const ev of filtered) {
    const rKey = `${ev.set_number}-${ev.rally_number}`;
    if (rKey !== lastRallyKey) {
      lastRallyKey = rKey;
      const rInfo = rallyMap.get(rKey);
      const div = document.createElement("div");
      div.className = "rally-divider";
      const srvCode = rInfo?.serving_team
        ? rInfo.serving_team === "team_a"
          ? `${state.session.team_a.short_code} Serve`
          : `${state.session.team_b.short_code} Serve`
        : "Rally";
      const outTag = rInfo?.point_winner
        ? `${rInfo.is_sideout ? "Sideout" : "Break Point"} → ${
            rInfo.point_winner === "team_a" ? state.session.team_a.short_code : state.session.team_b.short_code
          } (${rInfo.score_team_a}–${rInfo.score_team_b})`
        : "";
      div.innerHTML = `<span>SET ${ev.set_number} • RALLY ${ev.rally_number} (${escapeHtml(srvCode)})</span><span>${escapeHtml(outTag)}</span>`;
      feed.appendChild(div);
    }

    const row = document.createElement("div");
    row.className = `event-row${ev.id === state.activeEventId ? " active-event" : ""}`;
    row.dataset.eventId = ev.id;

    const isA = ev.team === "team_a";
    const tCode = isA ? state.session.team_a.short_code : state.session.team_b.short_code;
    const zoneTag =
      ev.zone_from || ev.zone_to
        ? `<span class="badge badge-result-neutral">Z${ev.zone_from || "?"}→Z${ev.zone_to || "?"}</span>`
        : "";
    const playerTag = ev.player ? `<span class="badge badge-result-neutral">${escapeHtml(ev.player)}</span>` : "";

    let pointHtml = "";
    if (ev.point_winner) {
      const pwA = ev.point_winner === "team_a";
      const pwCode = pwA ? state.session.team_a.short_code : state.session.team_b.short_code;
      pointHtml = `<span class="point-pill ${pwA ? "team-a" : "team-b"}">+1 ${escapeHtml(pwCode)} (${ev.score_team_a}–${ev.score_team_b})</span>`;
    }

    row.innerHTML = `
      <div class="event-time">${escapeHtml(ev.timestamp)}</div>
      <div class="event-main">
        <div class="event-tags-line">
          <span class="badge ${isA ? "badge-team-a" : "badge-team-b"}">${escapeHtml(tCode)}</span>
          ${playerTag}
          <span class="badge badge-action">${escapeHtml(ev.action)}</span>
          <span class="badge ${resultBadgeClass(ev.result)}">${escapeHtml(formatResultLabel(ev.result))}</span>
          ${zoneTag}
        </div>
        <div class="event-desc">${escapeHtml(ev.description)}</div>
      </div>
      <div class="event-right">
        ${pointHtml}
        <button class="row-edit-btn" type="button" data-edit-id="${escapeHtml(ev.id)}">Edit</button>
      </div>
    `;

    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-edit-id]")) {
        openEventModal(ev);
        return;
      }
      seekVideoTo(ev.timestamp_seconds, false);
    });
    feed.appendChild(row);
  }

  if (filtered.length === 0) {
    feed.innerHTML = `<div style="padding: 28px 18px; text-align: center; color: var(--text-muted);">No tagged contacts match the selected filters.</div>`;
  }
}

function renderTeamComparison() {
  const host = $("team-comparison-bars");
  host.innerHTML = "";
  if (!state.session || !state.session.stats_team_a || !state.session.stats_team_b) return;

  const a = state.session.stats_team_a;
  const b = state.session.stats_team_b;

  const metrics = [
    { label: "Total Points Won", va: a.points_won, vb: b.points_won, fmtA: a.points_won, fmtB: b.points_won },
    { label: "Earned Points (Kills + Aces + Blocks)", va: a.earned_points, vb: b.earned_points, fmtA: a.earned_points, fmtB: b.earned_points },
    { label: "Kills / Total Attacks", va: a.kills, vb: b.kills, fmtA: `${a.kills} / ${a.attack_attempts}`, fmtB: `${b.kills} / ${b.attack_attempts}` },
    {
      label: "Hitting Efficiency",
      va: Math.max(0, (a.hitting_pct + 0.25) * 100),
      vb: Math.max(0, (b.hitting_pct + 0.25) * 100),
      fmtA: formatHittingPct(a.hitting_pct, a.attack_attempts),
      fmtB: formatHittingPct(b.hitting_pct, b.attack_attempts),
    },
    {
      label: "Service Aces (Serve In %)",
      va: a.aces + a.serve_in_pct * 0.01,
      vb: b.aces + b.serve_in_pct * 0.01,
      fmtA: `${a.aces} (${a.serve_in_pct}%)`,
      fmtB: `${b.aces} (${b.serve_in_pct}%)`,
    },
    {
      label: "Serve-Receive Pass Rating (0–3.00)",
      va: a.pass_rating,
      vb: b.pass_rating,
      maxScale: 3.0,
      fmtA: a.receptions ? a.pass_rating.toFixed(2) : "—",
      fmtB: b.receptions ? b.pass_rating.toFixed(2) : "—",
    },
    {
      label: "Sideout Efficiency",
      va: a.sideout_pct,
      vb: b.sideout_pct,
      maxScale: 100,
      fmtA: `${a.sideout_pct}% (${a.sideouts_won}/${a.sideout_opportunities})`,
      fmtB: `${b.sideout_pct}% (${b.sideouts_won}/${b.sideout_opportunities})`,
    },
    {
      label: "Stuff Blocks (+ Soft Touches)",
      va: a.stuff_blocks + a.block_touches * 0.35,
      vb: b.stuff_blocks + b.block_touches * 0.35,
      fmtA: `${a.stuff_blocks} (+${a.block_touches})`,
      fmtB: `${b.stuff_blocks} (+${b.block_touches})`,
    },
    { label: "Digs", va: a.digs, vb: b.digs, fmtA: a.digs, fmtB: b.digs },
    { label: "Unforced Errors Committed", va: a.unforced_errors_committed, vb: b.unforced_errors_committed, fmtA: a.unforced_errors_committed, fmtB: b.unforced_errors_committed },
  ];

  for (const m of metrics) {
    const denom = m.maxScale || Math.max(1, m.va + m.vb);
    const pctA = Math.min(100, Math.round((m.va / denom) * 100));
    const pctB = Math.min(100, Math.round((m.vb / denom) * 100));

    const row = document.createElement("div");
    row.className = "comp-item";
    row.innerHTML = `
      <div class="comp-header">
        <span class="comp-val-a">${escapeHtml(m.fmtA)}</span>
        <span class="comp-label">${escapeHtml(m.label)}</span>
        <span class="comp-val-b">${escapeHtml(m.fmtB)}</span>
      </div>
      <div class="comp-track">
        <div class="comp-half-a"><div class="comp-fill-a" style="width: ${pctA}%;"></div></div>
        <div class="comp-half-b"><div class="comp-fill-b" style="width: ${pctB}%;"></div></div>
      </div>
    `;
    host.appendChild(row);
  }
}

function renderCourtShotMap() {
  const svg = $("court-svg");
  if (!state.session) return;
  const teamFilter = $("court-filter-team").value;
  const skillFilter = $("court-filter-skill").value;

  const nearZones = { 4: [120, 188], 3: [220, 188], 2: [320, 188], 5: [120, 252], 6: [220, 252], 1: [320, 252] };
  const farZones = { 2: [120, 122], 3: [220, 122], 4: [320, 122], 1: [120, 58], 6: [220, 58], 5: [320, 58] };

  const matchingEvents = (state.session.events || []).filter((ev) => {
    if (teamFilter !== "all" && ev.team !== teamFilter) return false;
    if (skillFilter === "attack" && ev.action !== "attack") return false;
    if (skillFilter === "serve" && ev.action !== "serve") return false;
    if (skillFilter === "all" && !["attack", "serve"].includes(ev.action)) return false;
    return Boolean(ev.zone_from && ev.zone_to);
  });

  let vectorsSvg = "";
  matchingEvents.forEach((ev, idx) => {
    const originLookup = ev.team === "team_a" ? nearZones : farZones;
    const targetLookup = ev.team === "team_a" ? farZones : nearZones;
    const p1 = originLookup[ev.zone_from] || [220, 220];
    const p2 = targetLookup[ev.zone_to] || [220, 90];

    const jitter = ((idx % 5) - 2) * 4.5;
    const x1 = p1[0] + jitter;
    const y1 = ev.action === "serve" ? (ev.team === "team_a" ? 294 : 16) : p1[1];
    const x2 = p2[0] - jitter * 0.7;
    const y2 = p2[1] + ((idx % 3) - 1) * 4;

    let stroke = "hsl(38, 92%, 56%)";
    let markerId = "arrow-amber";
    if (["kill", "ace"].includes(ev.result)) {
      stroke = "hsl(152, 68%, 46%)";
      markerId = "arrow-green";
    } else if (["error", "blocked"].includes(ev.result)) {
      stroke = "hsl(4, 78%, 58%)";
      markerId = "arrow-red";
    }

    const tCode = ev.team === "team_a" ? state.session.team_a.short_code : state.session.team_b.short_code;
    const tip = `${ev.timestamp} [${tCode}${ev.player ? " " + ev.player : ""}] ${ev.action.toUpperCase()} Z${ev.zone_from}→Z${ev.zone_to} (${ev.result})`;

    vectorsSvg += `
      <g class="shot-vector" data-sec="${ev.timestamp_seconds}" style="cursor: pointer;">
        <title>${escapeHtml(tip)}</title>
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="2.4" stroke-opacity="0.88" marker-end="url(#${markerId})" />
        <circle cx="${x1}" cy="${y1}" r="3.4" fill="${ev.team === "team_a" ? "hsl(172, 74%, 58%)" : "hsl(349, 88%, 70%)"}" />
      </g>
    `;
  });

  let zoneLabels = "";
  for (const [z, [zx, zy]] of Object.entries(farZones)) {
    zoneLabels += `<text x="${zx}" y="${zy + 4}" text-anchor="middle" fill="rgba(75, 42, 14, 0.55)" font-family="JetBrains Mono" font-size="11" font-weight="700">Z${z}</text>`;
  }
  for (const [z, [zx, zy]] of Object.entries(nearZones)) {
    zoneLabels += `<text x="${zx}" y="${zy + 4}" text-anchor="middle" fill="rgba(75, 42, 14, 0.55)" font-family="JetBrains Mono" font-size="11" font-weight="700">Z${z}</text>`;
  }

  svg.innerHTML = `
    <defs>
      <marker id="arrow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="hsl(152, 68%, 46%)" />
      </marker>
      <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="hsl(38, 92%, 56%)" />
      </marker>
      <marker id="arrow-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="hsl(4, 78%, 58%)" />
      </marker>
    </defs>
    <rect x="8" y="4" width="424" height="302" rx="10" fill="hsl(215, 25%, 13%)" />
    <rect x="70" y="20" width="300" height="135" fill="hsl(30, 48%, 49%)" stroke="#f8fafc" stroke-width="2.2" />
    <rect x="70" y="155" width="300" height="135" fill="hsl(32, 54%, 54%)" stroke="#f8fafc" stroke-width="2.2" />
    <line x1="70" y1="110" x2="370" y2="110" stroke="rgba(255,255,255,0.75)" stroke-width="1.6" />
    <line x1="70" y1="200" x2="370" y2="200" stroke="rgba(255,255,255,0.75)" stroke-width="1.6" />
    <line x1="170" y1="20" x2="170" y2="290" stroke="rgba(255,255,255,0.14)" stroke-dasharray="3 3" />
    <line x1="270" y1="20" x2="270" y2="290" stroke="rgba(255,255,255,0.14)" stroke-dasharray="3 3" />
    <text x="36" y="92" text-anchor="middle" fill="hsl(349, 88%, 70%)" font-family="JetBrains Mono" font-size="11" font-weight="700">${escapeHtml(
      state.session.team_b.short_code
    )}</text>
    <text x="36" y="228" text-anchor="middle" fill="hsl(172, 74%, 58%)" font-family="JetBrains Mono" font-size="11" font-weight="700">${escapeHtml(
      state.session.team_a.short_code
    )}</text>
    ${zoneLabels}
    <line x1="56" y1="155" x2="384" y2="155" stroke="#f8fafc" stroke-width="4" />
    <circle cx="56" cy="155" r="4.5" fill="hsl(348, 80%, 58%)" />
    <circle cx="384" cy="155" r="4.5" fill="hsl(348, 80%, 58%)" />
    ${vectorsSvg}
  `;

  svg.querySelectorAll(".shot-vector").forEach((el) => {
    el.addEventListener("click", () => seekVideoTo(Number(el.dataset.sec) || 0, true));
  });
}

function renderBoxScoreTable() {
  const tbody = $("boxscore-tbody");
  tbody.innerHTML = "";
  if (!state.session) return;

  const s = state.session;
  const playersA = (s.player_stats || []).filter((p) => p.team === "team_a");
  const playersB = (s.player_stats || []).filter((p) => p.team === "team_b");

  function appendTeamSection(teamProfile, teamStats, players, isTeamA) {
    if (!teamStats) return;
    const accent = isTeamA ? "var(--team-a-bright)" : "var(--team-b-bright)";
    const bg = isTeamA ? "hsla(173, 76%, 42%, 0.08)" : "hsla(348, 80%, 58%, 0.08)";

    const trTeam = document.createElement("tr");
    trTeam.style.background = bg;
    trTeam.innerHTML = `
      <td class="player-cell" style="color: ${accent};">${escapeHtml(teamProfile.short_code)} — ${escapeHtml(
        teamProfile.name
      )} (Team Total)</td>
      <td class="highlight-stat">${teamStats.earned_points}</td>
      <td class="highlight-stat">${teamStats.kills}</td>
      <td>${teamStats.attack_errors}</td>
      <td>${teamStats.attack_attempts}</td>
      <td class="highlight-stat">${formatHittingPct(teamStats.hitting_pct, teamStats.attack_attempts)}</td>
      <td>${teamStats.assists}</td>
      <td class="highlight-stat">${teamStats.aces}</td>
      <td>${teamStats.service_errors}</td>
      <td>${teamStats.serve_attempts}</td>
      <td>${teamStats.receptions}</td>
      <td class="highlight-stat">${teamStats.receptions ? teamStats.pass_rating.toFixed(2) : "—"}</td>
      <td>${teamStats.digs}</td>
      <td class="highlight-stat">${teamStats.stuff_blocks}</td>
      <td>${teamStats.block_touches}</td>
    `;
    tbody.appendChild(trTeam);

    for (const p of players) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="player-cell" style="padding-left: 30px;">${escapeHtml(p.player)}</td>
        <td class="highlight-stat">${p.points_contributed}</td>
        <td>${p.kills}</td>
        <td>${p.attack_errors}</td>
        <td>${p.attack_attempts}</td>
        <td>${formatHittingPct(p.hitting_pct, p.attack_attempts)}</td>
        <td>${p.assists}</td>
        <td>${p.aces}</td>
        <td>${p.service_errors}</td>
        <td>${p.serve_attempts}</td>
        <td>${p.receptions}</td>
        <td>${p.receptions ? p.pass_rating.toFixed(2) : "—"}</td>
        <td>${p.digs}</td>
        <td>${p.stuff_blocks}</td>
        <td>${p.block_touches}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  appendTeamSection(s.team_a, s.stats_team_a, playersA, true);
  appendTeamSection(s.team_b, s.stats_team_b, playersB, false);
}

function renderMomentumAndScouting() {
  const s = state.session;
  if (!s) return;

  const svg = $("momentum-svg");
  const pillsHost = $("rally-pills-strip");
  pillsHost.innerHTML = "";

  const rallies = s.rallies || [];
  const W = 560;
  const H = 190;
  const padX = 42;
  const midY = H / 2;

  if (rallies.length === 0) {
    svg.innerHTML = `<text x="280" y="95" text-anchor="middle" fill="hsl(215,14%,52%)" font-size="13">No completed rallies tagged yet.</text>`;
  } else {
    const diffs = rallies.map((r) => (r.score_team_a || 0) - (r.score_team_b || 0));
    const maxAbs = Math.max(3, ...diffs.map((d) => Math.abs(d)));
    const stepX = rallies.length > 1 ? (W - padX * 2) / (rallies.length - 1) : 0;

    const pts = rallies.map((r, i) => {
      const x = rallies.length === 1 ? W / 2 : padX + i * stepX;
      const diff = (r.score_team_a || 0) - (r.score_team_b || 0);
      const y = midY - (diff / maxAbs) * (midY - 24);
      return { x, y, r };
    });

    const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    let nodesHtml = "";
    for (const p of pts) {
      const col =
        p.r.point_winner === "team_a"
          ? "hsl(172, 74%, 58%)"
          : p.r.point_winner === "team_b"
          ? "hsl(349, 88%, 70%)"
          : "hsl(215, 14%, 60%)";
      nodesHtml += `
        <g class="rally-node" data-sec="${p.r.start_seconds}" style="cursor: pointer;">
          <title>Rally ${p.r.rally_number} (${p.r.start_timestamp}): ${s.team_a.short_code} ${p.r.score_team_a}–${p.r.score_team_b} ${s.team_b.short_code}</title>
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5.5" fill="${col}" stroke="#0b1018" stroke-width="2" />
        </g>
      `;
    }

    svg.innerHTML = `
      <rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="hsl(216, 26%, 9%)" />
      <line x1="${padX}" y1="${midY}" x2="${W - padX + 10}" y2="${midY}" stroke="rgba(255,255,255,0.16)" stroke-dasharray="4 4" />
      <text x="10" y="28" fill="hsl(172, 74%, 58%)" font-family="JetBrains Mono" font-size="10.5">+${maxAbs} ${escapeHtml(
        s.team_a.short_code
      )}</text>
      <text x="10" y="${midY + 4}" fill="hsl(215, 14%, 55%)" font-family="JetBrains Mono" font-size="10.5">EVEN</text>
      <text x="10" y="${H - 18}" fill="hsl(349, 88%, 70%)" font-family="JetBrains Mono" font-size="10.5">+${maxAbs} ${escapeHtml(
        s.team_b.short_code
      )}</text>
      <polyline fill="none" stroke="rgba(226, 232, 240, 0.72)" stroke-width="2.2" points="${polyline}" />
      ${nodesHtml}
    `;

    svg.querySelectorAll(".rally-node").forEach((el) => {
      el.addEventListener("click", () => seekVideoTo(Number(el.dataset.sec) || 0, true));
    });

    for (const r of rallies) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-sm btn-ghost";
      const wCode =
        r.point_winner === "team_a"
          ? s.team_a.short_code
          : r.point_winner === "team_b"
          ? s.team_b.short_code
          : "—";
      btn.style.borderColor =
        r.point_winner === "team_a"
          ? "hsla(173, 76%, 42%, 0.45)"
          : r.point_winner === "team_b"
          ? "hsla(348, 80%, 58%, 0.45)"
          : "var(--border-subtle)";
      btn.innerHTML = `<span style="font-family: var(--font-mono);">R${r.rally_number} • ${escapeHtml(wCode)} (${r.score_team_a}-${r.score_team_b})</span>`;
      btn.title = r.terminal_play;
      btn.addEventListener("click", () => seekVideoTo(r.start_seconds, true));
      pillsHost.appendChild(btn);
    }
  }

  const tac = s.tactical_summary || {};
  $("scouting-headline").textContent = tac.headline || "";
  $("scouting-col-a-title").textContent = `${s.team_a.short_code} Strengths`;
  $("scouting-col-b-title").textContent = `${s.team_b.short_code} Strengths`;

  const fillList = (elId, items) => {
    const ul = $(elId);
    ul.innerHTML = "";
    (items && items.length ? items : ["No notes recorded."]).forEach((txt) => {
      const li = document.createElement("li");
      li.textContent = txt;
      ul.appendChild(li);
    });
  };

  fillList("scouting-list-a", tac.team_a_strengths);
  fillList("scouting-list-b", tac.team_b_strengths);
  fillList("scouting-adjustments", tac.key_adjustments);

  const u = s.token_usage || {};
  if (u.total_tokens) {
    $("token-usage-label").textContent = `${u.total_tokens.toLocaleString()} tokens (${(
      u.thinking_tokens || 0
    ).toLocaleString()} thinking)`;
  } else {
    $("token-usage-label").textContent = "Gemini 4 Neon";
  }

  const thoughtBox = $("thought-trace-box");
  if (s.thought_summary) {
    thoughtBox.style.display = "block";
    $("thought-trace-text").textContent = s.thought_summary;
  } else {
    thoughtBox.style.display = "none";
  }
}

async function renderAll(remountVideo = true) {
  renderSessionDropdown();
  renderScoreboardAndHeader();
  if (remountVideo && state.session) {
    await mountVideoForSession(state.session);
  }
  renderTimelineMarkers();
  renderEventFeed();
  renderTeamComparison();
  renderCourtShotMap();
  renderBoxScoreTable();
  renderMomentumAndScouting();
}

function showJobBanner(title, detail = "", isError = false, showSpinner = true) {
  const banner = $("job-status-banner");
  banner.classList.add("visible");
  banner.classList.toggle("error", isError);
  $("job-spinner").style.display = showSpinner ? "block" : "none";
  $("job-stage-title").textContent = title;
  $("job-stage-detail").textContent = detail;
}

function hideJobBanner() {
  $("job-status-banner").classList.remove("visible", "error");
}

function pollJobUntilDone(jobId) {
  if (state.jobPollTimer) clearInterval(state.jobPollTimer);
  const btnRun = $("btn-run-analysis");
  btnRun.disabled = true;

  state.jobPollTimer = setInterval(async () => {
    try {
      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { headers });
      if (!res.ok) throw new Error("Failed to check analysis status.");
      const job = await res.json();
      $("job-elapsed").textContent = `${(job.elapsed_seconds || 0).toFixed(1)}s`;

      if (job.status === "completed" && job.session_id) {
        clearInterval(state.jobPollTimer);
        state.jobPollTimer = null;
        btnRun.disabled = false;
        $("ingest-drawer").classList.remove("open");
        showJobBanner("Gemini 4 Neon finished tagging game film!", `Completed in ${job.elapsed_seconds}s`, false, false);
        setTimeout(hideJobBanner, 4500);

        if (state.savedSessionsMap.has(job.session_id)) {
          state.session = state.savedSessionsMap.get(job.session_id);
          await renderAll(true);
        } else {
          state.pendingSelectSessionId = job.session_id;
        }
      } else if (job.status === "failed") {
        clearInterval(state.jobPollTimer);
        state.jobPollTimer = null;
        btnRun.disabled = false;
        showJobBanner("Video analysis failed", job.error || "Unknown error", true, false);
      } else {
        showJobBanner(
          job.stage || "Gemini 4 Neon is watching the game...",
          "Extracting timestamps, contacts, and dual-team stats...",
          false,
          true
        );
      }
    } catch (err) {
      clearInterval(state.jobPollTimer);
      state.jobPollTimer = null;
      btnRun.disabled = false;
      showJobBanner("Connection error while checking analysis progress", err.message, true, false);
    }
  }, 1500);
}

// Save or Update Session in Firestore (Deferred Sign-In on Save)
async function saveSessionChangesToCloud(updatedSession) {
  const user = await ensureSignedIn();
  if (!user) return;

  const isCloningSample = Boolean(updatedSession.is_sample || updatedSession.session_id === "demo-match-01");
  const targetId = isCloningSample ? `match-${Date.now().toString(36)}` : updatedSession.session_id;
  const sessionToPersist = enrichSessionWithStats({
    ...updatedSession,
    session_id: targetId,
    is_sample: false,
    title: isCloningSample && !updatedSession.title.includes("(Edited)")
      ? `${updatedSession.title} (Edited)`
      : updatedSession.title,
  });

  const fields = sessionToFirestoreFields(sessionToPersist, user.uid, user.displayName || "Coach");
  const ref = doc(db, "matches", targetId);

  try {
    if (isCloningSample || !state.savedSessionsMap.has(targetId)) {
      state.pendingSelectSessionId = targetId;
      await setDoc(ref, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    try {
      handleFirestoreError(err, isCloningSample ? OperationType.CREATE : OperationType.UPDATE, `matches/${targetId}`);
    } catch (wrapped) {
      showJobBanner("Could not save changes", err?.message || String(wrapped), true, false);
    }
  }
}

// Client-Side CSV & JSON Export
function downloadBlob(filename, mimeType, content) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function exportCurrentSessionCsv() {
  if (!state.session) return;
  const s = state.session;
  const header = [
    "Set",
    "Rally",
    "Timestamp",
    "Seconds",
    "TeamCode",
    "TeamName",
    "Player",
    "Action",
    "Result",
    "ZoneFrom",
    "ZoneTo",
    "PointWinner",
    `Score_${s.team_a.short_code}`,
    `Score_${s.team_b.short_code}`,
    "Confidence",
    "Description",
  ];
  const csvCell = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
  const rows = [header.map(csvCell).join(",")];

  for (const ev of s.events || []) {
    const tProf = ev.team === "team_a" ? s.team_a : s.team_b;
    const pwCode =
      ev.point_winner === "team_a" ? s.team_a.short_code : ev.point_winner === "team_b" ? s.team_b.short_code : "";
    rows.push(
      [
        ev.set_number,
        ev.rally_number,
        ev.timestamp,
        ev.timestamp_seconds,
        tProf.short_code,
        tProf.name,
        ev.player || "",
        ev.action,
        ev.result,
        ev.zone_from || "",
        ev.zone_to || "",
        pwCode,
        ev.score_team_a,
        ev.score_team_b,
        Number(ev.confidence || 0.9).toFixed(2),
        ev.description,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  downloadBlob(`volleyneon_${s.session_id}_events.csv`, "text/csv;charset=utf-8", rows.join("\n"));
}

function openEventModal(existingEv = null) {
  if (!state.session) return;
  const isEdit = Boolean(existingEv);
  $("modal-event-title").textContent = isEdit ? "Edit Volleyball Contact Tag" : "Tag Contact at Playhead";
  $("btn-delete-event").style.display = isEdit ? "inline-flex" : "none";

  if (isEdit) {
    $("ev-id").value = existingEv.id;
    $("ev-timestamp").value = existingEv.timestamp;
    $("ev-set").value = existingEv.set_number;
    $("ev-rally").value = existingEv.rally_number;
    $("ev-team").value = existingEv.team;
    $("ev-player").value = existingEv.player || "";
    $("ev-action").value = existingEv.action;
    $("ev-result").value = existingEv.result;
    $("ev-zone-from").value = existingEv.zone_from || "";
    $("ev-zone-to").value = existingEv.zone_to || "";
    $("ev-point-winner").value = existingEv.point_winner || "";
    $("ev-description").value = existingEv.description;
  } else {
    const nowSec = state.currentTime || 0;
    const past = (state.session.events || []).filter((e) => e.timestamp_seconds <= nowSec + 0.5);
    const last = past[past.length - 1];
    const nextRally = last ? (last.point_winner ? last.rally_number + 1 : last.rally_number) : 1;
    $("ev-id").value = "";
    $("ev-timestamp").value = formatSeconds(nowSec);
    $("ev-set").value = last ? last.set_number : 1;
    $("ev-rally").value = nextRally;
    $("ev-team").value = "team_a";
    $("ev-player").value = "";
    $("ev-action").value = "attack";
    $("ev-result").value = "kill";
    $("ev-zone-from").value = "4";
    $("ev-zone-to").value = "5";
    $("ev-point-winner").value = "team_a";
    $("ev-description").value = "";
  }
  $("modal-event").classList.add("open");
}

function bindEvents() {
  const html5 = $("html5-video");
  html5.addEventListener("loadedmetadata", () => {
    if (html5.duration && Number.isFinite(html5.duration)) {
      state.videoDuration = html5.duration;
      renderTimelineMarkers();
      onPlayheadUpdate(html5.currentTime);
    }
  });
  html5.addEventListener("timeupdate", () => onPlayheadUpdate(html5.currentTime));

  $("timeline-track").addEventListener("click", (e) => {
    const rect = $("timeline-track").getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekVideoTo(ratio * (state.videoDuration || 48), false);
  });

  $("btn-step-back").addEventListener("click", () => seekVideoTo(state.currentTime - 3, false));
  $("btn-step-fwd").addEventListener("click", () => seekVideoTo(state.currentTime + 3, false));
  $("btn-prev-rally").addEventListener("click", () => {
    if (!state.session) return;
    const rallies = state.session.rallies || [];
    const prev = [...rallies].reverse().find((r) => r.start_seconds < state.currentTime - 0.8) || rallies[0];
    if (prev) seekVideoTo(prev.start_seconds, true);
  });
  $("btn-next-rally").addEventListener("click", () => {
    if (!state.session) return;
    const rallies = state.session.rallies || [];
    const next = rallies.find((r) => r.start_seconds > state.currentTime + 0.4);
    if (next) seekVideoTo(next.start_seconds, true);
  });

  document.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      html5.playbackRate = Number(btn.dataset.rate) || 1;
    });
  });

  // Google Sign-In & Sign-Out
  $("btn-google-signin").addEventListener("click", async () => {
    const u = await ensureSignedIn();
    if (u) hideJobBanner();
  });
  $("btn-signout").addEventListener("click", async () => {
    await signOut(auth);
  });

  // Session switcher & Delete saved match
  $("session-selector").addEventListener("change", async (e) => {
    const id = e.target.value;
    if (id === "demo-match-01") {
      state.session = state.demoSession;
    } else if (state.savedSessionsMap.has(id)) {
      state.session = state.savedSessionsMap.get(id);
    }
    state.activeEventId = null;
    await renderAll(true);
  });

  $("btn-delete-match").addEventListener("click", async () => {
    if (!state.session || state.session.is_sample || !auth.currentUser) return;
    const targetId = state.session.session_id;
    try {
      await deleteDoc(doc(db, "matches", targetId));
      state.session = state.demoSession;
      await renderAll(true);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `matches/${targetId}`);
      } catch (_) {
        showJobBanner("Could not delete match", err?.message || "Permission error", true, false);
      }
    }
  });

  // Ingest drawer
  $("btn-open-ingest").addEventListener("click", () => $("ingest-drawer").classList.toggle("open"));
  $("btn-close-ingest").addEventListener("click", () => $("ingest-drawer").classList.remove("open"));

  const setSourceTab = (src) => {
    state.ingestSource = src;
    $("tab-source-youtube").classList.toggle("active", src === "youtube");
    $("tab-source-youtube").setAttribute("aria-selected", String(src === "youtube"));
    $("tab-source-upload").classList.toggle("active", src === "upload");
    $("tab-source-upload").setAttribute("aria-selected", String(src === "upload"));
    $("pane-youtube").style.display = src === "youtube" ? "flex" : "none";
    $("pane-upload").style.display = src === "upload" ? "flex" : "none";
  };
  $("tab-source-youtube").addEventListener("click", () => setSourceTab("youtube"));
  $("tab-source-upload").addEventListener("click", () => setSourceTab("upload"));

  const dropzone = $("upload-dropzone");
  const fileInput = $("input-video-file");
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      state.selectedUploadFile = file;
      $("dropzone-filename").textContent = `${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`;
    }
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file) {
      state.selectedUploadFile = file;
      $("dropzone-filename").textContent = `${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`;
    }
  });

  // Submit New Analysis (Deferred Sign-In -> Gemini 4 Neon -> Firestore)
  $("form-analyze").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = await ensureSignedIn();
    if (!user) return;

    if (!hasUsableApiKey()) {
      $("modal-apikey").classList.add("open");
      return;
    }

    const thinking = $("select-thinking-level").value;
    const fps = Number($("select-fps").value) || 1;
    const clipStart = parseOptionalTimeInput($("input-clip-start").value);
    const clipEnd = parseOptionalTimeInput($("input-clip-end").value);
    const teamAHint = $("input-team-a-hint").value.trim() || null;
    const teamBHint = $("input-team-b-hint").value.trim() || null;
    const focusNotes = $("input-focus-notes").value.trim() || null;

    try {
      if (state.ingestSource === "youtube") {
        const ytUrl = $("input-youtube-url").value.trim();
        if (!ytUrl) {
          showJobBanner("Please enter a YouTube URL", "", true, false);
          return;
        }
        showJobBanner("Submitting YouTube match to Gemini 4 Neon...", ytUrl, false, true);
        const headers = await buildAuthHeaders({ "Content-Type": "application/json" });
        const res = await fetch("/api/analyze/youtube", {
          method: "POST",
          headers,
          body: JSON.stringify({
            youtube_url: ytUrl,
            thinking_level: thinking,
            fps,
            clip_start: clipStart,
            clip_end: clipEnd,
            team_a_hint: teamAHint,
            team_b_hint: teamBHint,
            focus_notes: focusNotes,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed to start YouTube analysis.");
        pollJobUntilDone(data.job_id);
      } else {
        const file = state.selectedUploadFile || fileInput.files?.[0];
        if (!file) {
          showJobBanner("Please choose an MP4 or video file to upload", "", true, false);
          return;
        }
        showJobBanner(`Uploading ${file.name} for Gemini 4 Neon scouting...`, "", false, true);
        const fd = new FormData();
        fd.append("video", file);
        fd.append("thinking_level", thinking);
        fd.append("fps", String(fps));
        if (clipStart !== null) fd.append("clip_start", String(clipStart));
        if (clipEnd !== null) fd.append("clip_end", String(clipEnd));
        if (teamAHint) fd.append("team_a_hint", teamAHint);
        if (teamBHint) fd.append("team_b_hint", teamBHint);
        if (focusNotes) fd.append("focus_notes", focusNotes);

        const headers = await buildAuthHeaders();
        const res = await fetch("/api/analyze/upload", {
          method: "POST",
          headers,
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed to start video upload analysis.");
        pollJobUntilDone(data.job_id);
      }
    } catch (err) {
      showJobBanner("Could not start analysis", err.message, true, false);
    }
  });

  ["filter-team", "filter-action", "filter-outcome"].forEach((id) => {
    $(id).addEventListener("change", renderEventFeed);
  });
  ["court-filter-team", "court-filter-skill"].forEach((id) => {
    $(id).addEventListener("change", renderCourtShotMap);
  });

  // Event Tag Modal
  $("btn-tag-playhead").addEventListener("click", () => openEventModal(null));
  $("btn-cancel-event").addEventListener("click", () => $("modal-event").classList.remove("open"));

  $("form-event").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.session) return;
    const editId = $("ev-id").value;
    const tsStr = $("ev-timestamp").value.trim();
    const tsSec = parseOptionalTimeInput(tsStr) ?? 0;
    const zf = Number($("ev-zone-from").value);
    const zt = Number($("ev-zone-to").value);

    const payload = {
      id: editId || `ev-manual-${Date.now()}`,
      rally_number: Math.max(1, Number($("ev-rally").value) || 1),
      set_number: Math.max(1, Number($("ev-set").value) || 1),
      timestamp: tsStr.includes(":") ? tsStr : formatSeconds(tsSec),
      timestamp_seconds: tsSec,
      team: $("ev-team").value,
      player: $("ev-player").value.trim() || null,
      action: $("ev-action").value,
      result: $("ev-result").value,
      point_winner: $("ev-point-winner").value || null,
      score_team_a: 0,
      score_team_b: 0,
      zone_from: zf >= 1 && zf <= 6 ? zf : null,
      zone_to: zt >= 1 && zt <= 6 ? zt : null,
      description: $("ev-description").value.trim(),
      confidence: 1.0,
    };

    const current = [...(state.session.events || [])];
    const idx = current.findIndex((item) => item.id === editId);
    if (idx >= 0) current[idx] = payload;
    else current.push(payload);

    $("modal-event").classList.remove("open");
    await saveSessionChangesToCloud({ ...state.session, events: current });
  });

  $("btn-delete-event").addEventListener("click", async () => {
    const editId = $("ev-id").value;
    if (!editId || !state.session) return;
    const remaining = (state.session.events || []).filter((item) => item.id !== editId);
    $("modal-event").classList.remove("open");
    await saveSessionChangesToCloud({ ...state.session, events: remaining });
  });

  // Teams Modal
  $("btn-edit-teams").addEventListener("click", () => {
    if (!state.session) return;
    $("edit-match-title").value = state.session.title;
    $("edit-ta-name").value = state.session.team_a.name;
    $("edit-ta-code").value = state.session.team_a.short_code;
    $("edit-ta-jersey").value = state.session.team_a.jersey_color;
    $("edit-tb-name").value = state.session.team_b.name;
    $("edit-tb-code").value = state.session.team_b.short_code;
    $("edit-tb-jersey").value = state.session.team_b.jersey_color;
    $("modal-teams").classList.add("open");
  });
  $("btn-cancel-teams").addEventListener("click", () => $("modal-teams").classList.remove("open"));
  $("form-teams").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.session) return;
    $("modal-teams").classList.remove("open");
    await saveSessionChangesToCloud({
      ...state.session,
      title: $("edit-match-title").value.trim(),
      team_a: {
        ...state.session.team_a,
        name: $("edit-ta-name").value.trim(),
        short_code: $("edit-ta-code").value.trim().toUpperCase(),
        jersey_color: $("edit-ta-jersey").value.trim(),
      },
      team_b: {
        ...state.session.team_b,
        name: $("edit-tb-name").value.trim(),
        short_code: $("edit-tb-code").value.trim().toUpperCase(),
        jersey_color: $("edit-tb-jersey").value.trim(),
      },
    });
  });

  // API Key Modal
  $("btn-api-key").addEventListener("click", () => {
    $("input-byok-key").value = state.byokKey;
    updateApiKeyBadge();
    $("modal-apikey").classList.add("open");
  });
  $("btn-close-apikey").addEventListener("click", () => $("modal-apikey").classList.remove("open"));
  $("btn-save-apikey").addEventListener("click", () => {
    state.byokKey = $("input-byok-key").value.trim();
    if (state.byokKey) sessionStorage.setItem("volleyneon_gemini_key", state.byokKey);
    else sessionStorage.removeItem("volleyneon_gemini_key");
    updateApiKeyBadge();
    $("modal-apikey").classList.remove("open");
  });
  $("btn-clear-apikey").addEventListener("click", () => {
    state.byokKey = "";
    $("input-byok-key").value = "";
    sessionStorage.removeItem("volleyneon_gemini_key");
    updateApiKeyBadge();
  });

  // Exports
  $("btn-export-csv").addEventListener("click", exportCurrentSessionCsv);
  $("btn-export-json").addEventListener("click", () => {
    if (!state.session) return;
    downloadBlob(
      `volleyneon_${state.session.session_id}_full.json`,
      "application/json;charset=utf-8",
      JSON.stringify(state.session, null, 2)
    );
  });

  document.addEventListener("keydown", (e) => {
    const tag = (e.target?.tagName || "").toLowerCase();
    if (["input", "textarea", "select"].includes(tag)) return;
    if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      openEventModal(null);
    }
  });
}

async function bootstrap() {
  bindEvents();
  try {
    const cfgRes = await fetch("/api/config");
    if (cfgRes.ok) {
      state.config = await cfgRes.json();
    }
  } catch (_) {}
  updateApiKeyBadge();
  await renderAll(true);
  initAuthAndMatchesListener();
}

document.addEventListener("DOMContentLoaded", bootstrap);
