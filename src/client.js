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
import { PAID } from "./plans.js";
import {
  enrichSessionWithStats,
  firestoreDocToSession,
  getDemoSession,
  sessionToFirestoreFields,
} from "./volleyball";
import {
  actionLabel,
  courtSvg,
  escapeHtml,
  formatClock,
  formatHitting,
  outcomeOf,
  playsFor,
  resultLabel,
  ROUTE_THRESHOLD,
  routesFor,
  shotsFor,
  statLabel,
} from "./plays";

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


const KEY_STORE = "setpoint_gemini_key";
const DEMO_ID = "demo-match-01";
const VIEWS = ["film", "stats", "map", "flow", "report"];
const TEAMS = ["team_a", "team_b"];

const state = {
  config: { api_key_configured: false, model: "gemini-4-neon" },
  byokKey: sessionStorage.getItem(KEY_STORE) || "",
  user: null,
  // Plan and matches left, from the server: null until signed in
  account: null,
  unsubMatches: null,
  saved: new Map(),
  demo: getDemoSession(),
  session: null,
  mountedFilm: null,
  view: "film",
  file: null,
  now: null,
  duration: 48,
  time: 0,
  playing: false,
  speed: 1,
  ytApiReady: false,
  ytPlayer: null,
  ytPollTimer: null,
  jobPollTimer: null,
  pendingSelectSessionId: null,
  // The stat whose plays are listed: { team, player, stat, plays, title }
  focus: null,
  // Playing those plays back to back: { index, until }
  reel: null,
  sort: "points",
};
state.session = state.demo;

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const codeOf = (team) => state.session[team].short_code;
const other = (team) => (team === "team_a" ? "team_b" : "team_a");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const describe = (ev) => `${actionLabel(ev.action)}, ${resultLabel(ev.result)}`;
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const OUTCOME_ICON = { scores: "scores", play: "stays", error: "error" };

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

/* ---------- Notices ---------- */

let noticeTimer = null;
function notify(title, { detail = "", kind = "busy", time = "", clearAfter = 0 } = {}) {
  clearTimeout(noticeTimer);
  const el = $("notice");
  el.hidden = false;
  el.className = `notice ${kind}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  $("notice-spinner").hidden = kind !== "busy";
  $("notice-title").textContent = title;
  $("notice-detail").textContent = detail;
  $("notice-time").textContent = time;
  $("notice-close").hidden = kind === "busy";
  if (clearAfter) noticeTimer = setTimeout(clearNotice, clearAfter);
}
function clearNotice() {
  $("notice").hidden = true;
}
function setError(id, message) {
  $(id).textContent = message || "";
  $(id).hidden = !message;
  if (message) $(id).scrollIntoView({ block: "nearest" });
}

/* ---------- API key and sign-in ---------- */

const isHosted = () => Boolean(state.config.hosted);
const hasUsableApiKey = () => Boolean(state.config.api_key_configured || state.byokKey);

function renderAccess() {
  const keyText = state.byokKey ? "Yours" : state.config.api_key_configured ? "Ready" : "Not set";
  $("key-state").textContent = keyText;
  $("key-msg").textContent = state.config.api_key_configured
    ? "This site already has a key, so you can analyze matches without adding your own. A key entered here is used instead."
    : "Analyzing a new match needs a Gemini API key. This site does not have one set up, so add yours.";
  $("btn-key-clear").hidden = !state.byokKey;
  $("btn-signin").hidden = Boolean(state.user);
  $("btn-signin-menu").hidden = Boolean(state.user);
  $("btn-signout").hidden = !state.user;
  $("menu-user").hidden = !state.user;
  $("menu-user").textContent = state.user ? state.user.displayName || state.user.email || "Signed in" : "";
  if (state.user) $("link-standalone").hidden = true;

  $("btn-key").hidden = isHosted();
  $("btn-plan").hidden = !isHosted();
  $("plan-state").textContent = !state.user ? "See plans" : state.account ? `${state.account.plan_name}, ${state.account.left} left` : "";

  const needs = [];
  const a = state.account;
  if (isHosted() && !state.user) needs.push("<li>Your first match is free. You will be asked to sign in with Google.</li>");
  else if (isHosted() && a) {
    const left = a.payment_failed ? "Your last payment did not go through." : a.plan === "free" ? (a.left ? "This is your free match." : "You have used your free match.") : `${a.left} of ${a.limit} matches left this month.`;
    needs.push(`<li><span>${left}</span>${a.left ? "" : '<button class="btn small" type="button" id="btn-needs-plan">See plans</button>'}</li>`);
  } else if (!state.user) needs.push("<li>You will be asked to sign in with Google first.</li>");
  if (!hasUsableApiKey()) {
    needs.push('<li>A Gemini API key is needed.<button class="btn small" type="button" id="btn-needs-key">Add key</button></li>');
  }
  $("needs").innerHTML = needs.join("");
}

function showStandaloneLink() {
  const url = new URL(window.location.href);
  if (url.hostname === "127.0.0.1") url.hostname = "localhost";
  $("link-standalone").href = url.toString();
  $("link-standalone").hidden = false;
}

/** Resolves to the user, or throws an Error whose message can be shown as it is. */
async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;
  if (window.location.hostname === "127.0.0.1") {
    const url = new URL(window.location.href);
    url.hostname = "localhost";
    window.location.replace(url.toString());
    throw new Error("Reloading to sign in.");
  }
  try {
    return (await signInWithPopup(auth, new GoogleAuthProvider())).user;
  } catch (err) {
    const code = err?.code || "";
    if (["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(code)) {
      if (window.self !== window.top) showStandaloneLink();
      throw new Error("Sign-in was closed before it finished. Try again when you are ready.");
    }
    if (code === "auth/unauthorized-domain") {
      showStandaloneLink();
      throw new Error("Google sign-in is not switched on for this web address yet. If it was just added, wait a minute and reload.");
    }
    if (code === "auth/popup-blocked" || window.self !== window.top) {
      showStandaloneLink();
      throw new Error("The sign-in window was blocked. Allow pop-ups for this site, or open it in a new tab.");
    }
    throw new Error("Could not reach Google to sign you in. Check your connection and try again.");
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

// Saved matches stream in only while someone is signed in.
function listenForMatches() {
  if (window.self !== window.top) showStandaloneLink();

  onAuthStateChanged(auth, (user) => {
    state.unsubMatches?.();
    state.unsubMatches = null;
    state.user = user;
    state.account = null;
    state.saved.clear();
    renderAccess();
    if ($("dlg-plan").open) renderPlan();
    if (user && state.billingReturn) {
      state.billingReturn = false;
      finishBilling();
    } else {
      loadAccount().catch((err) => console.error("Could not load the plan:", err.message));
    }

    if (!user) {
      openSession(state.demo);
      return;
    }

    const q = query(collection(db, "matches"), where("ownerId", "==", user.uid));
    state.unsubMatches = onSnapshot(
      q,
      (snap) => {
        state.saved.clear();
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          const session = firestoreDocToSession(docSnap.id, data);
          session._updatedMs = data.updatedAt?.toMillis?.() || data.createdAt?.toMillis?.() || Date.now();
          state.saved.set(docSnap.id, session);
        });
        const wanted = state.pendingSelectSessionId;
        if (wanted && state.saved.has(wanted)) {
          state.pendingSelectSessionId = null;
          openSession(state.saved.get(wanted));
        } else if (state.saved.has(state.session.session_id)) {
          openSession(state.saved.get(state.session.session_id));
        } else if (state.session.session_id !== DEMO_ID && !wanted) {
          openSession(state.demo);
        } else {
          renderMatchList();
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, "matches");
        } catch (_) {
          notify("Your saved matches could not be loaded.", { detail: "Reload the page to try again.", kind: "error" });
        }
      }
    );
  });
}

/* ---------- Plan ---------- */

const dateOf = (seconds) => new Date(seconds * 1000).toLocaleDateString(undefined, { month: "long", day: "numeric" });

async function callAccount(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: path === "/api/account" ? "GET" : "POST",
      headers: await buildAuthHeaders({ "Content-Type": "application/json" }),
      body: body && JSON.stringify(body),
    });
  } catch (_) {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Your plan could not be checked. Try again in a minute.");
  return data;
}

async function loadAccount({ fromStripe = false } = {}) {
  if (!isHosted() || !state.user) return null;
  const { uid } = state.user;
  const account = await callAccount(fromStripe ? "/api/billing/refresh" : "/api/account");
  if (state.user?.uid !== uid) return null;
  state.account = account;
  renderAccess();
  if ($("dlg-plan").open) renderPlan();
  return account;
}

function planSummary() {
  const a = state.account;
  if (!state.user) return "Your first match is free. Pick a plan when you need more.";
  if (!a) return "Checking your plan.";
  if (a.on_hold) return "Your plan is paused because a payment is being disputed with the bank.";
  if (a.payment_failed) return "Your last payment did not go through, so this month’s matches are on hold. Open the billing page below to pay it.";
  if (a.plan === "free") return a.left ? "You are on Free, with one match to try." : "You are on Free, and have used your free match.";
  return `You are on ${a.plan_name}, with ${a.left} of ${a.limit} matches left. ${a.cancels ? "It ends" : "It renews"} on ${dateOf(a.renews_at)}.`;
}

function renderPlan() {
  const current = state.account?.plan;
  const picked = document.querySelector('input[name="plan"]:checked')?.value;
  $("plan-now").textContent = planSummary();
  const go = $("btn-plan-go");
  const plan = PAID.find((p) => p.id === picked);
  go.disabled = !state.config.billing_ready || picked === current;
  go.textContent = !state.config.billing_ready
    ? "Not open yet"
    : picked === current
      ? "Your current plan"
      : !state.user
        ? "Sign in and continue"
        : current && current !== "free"
          ? `Change to ${plan.name}`
          : "Continue to payment";
  $("btn-portal").hidden = !state.account?.can_manage;
}

function openPlan({ plan = "", message = "" } = {}) {
  const current = state.account?.plan;
  const pick = PAID.some((p) => p.id === plan) ? plan : current === "team" ? "club" : current === "club" ? "club" : "team";
  $("plan-options").innerHTML = PAID.map(
    (p) =>
      `<label><input type="radio" name="plan" value="${p.id}"${p.id === pick ? " checked" : ""} /><span><b>${p.name}</b>${p.matches} matches a month</span><span class="num">$${p.price} a month</span></label>`
  ).join("");
  setError("plan-error", message);
  renderPlan();
  if (!$("dlg-plan").open) $("dlg-plan").showModal();
}

async function goToStripe(button, path, body) {
  setError("plan-error", "");
  try {
    await withBusy(button, "Opening Stripe", async () => {
      state.user = await ensureSignedIn();
      const { url } = await callAccount(path, body);
      window.location.assign(url);
    });
  } catch (err) {
    setError("plan-error", err.message);
  }
  renderPlan();
}

function bindPlan() {
  $("btn-plan").addEventListener("click", () => {
    $("menu-more").hidePopover();
    openPlan();
  });
  $("plan-options").addEventListener("change", renderPlan);
  $("form-plan").addEventListener("submit", (e) => {
    e.preventDefault();
    const plan = document.querySelector('input[name="plan"]:checked').value;
    goToStripe($("btn-plan-go"), "/api/billing/choose", { plan });
  });
  $("btn-portal").addEventListener("click", () => goToStripe($("btn-portal"), "/api/billing/portal"));
  $("needs").addEventListener("click", (e) => {
    if (e.target.id !== "btn-needs-plan") return;
    $("dlg-ingest").close();
    openPlan();
  });
}

// Back from Stripe: ask it directly, because its message to our server may still be on the way.
async function finishBilling() {
  try {
    const a = await loadAccount({ fromStripe: true });
    if (a && a.plan !== "free") {
      notify(`You are on the ${a.plan_name} plan.`, { detail: `${a.left} of ${a.limit} matches left this month.`, kind: "ok", clearAfter: 8000 });
    }
  } catch (_) {
    notify("Your plan could not be checked.", { detail: "If you just paid, reload in a minute.", kind: "error" });
  }
}

/* ---------- Film ---------- */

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
  clearInterval(state.ytPollTimer);
  state.ytPollTimer = null;
}

const onYouTube = () => state.session.source_type === "youtube" && Boolean(state.session.youtube_video_id);
const yt = (method, ...args) => (typeof state.ytPlayer?.[method] === "function" ? state.ytPlayer[method](...args) : undefined);

function setPlaying(playing) {
  state.playing = playing;
  $("play-icon").setAttribute("href", playing ? "#i-pause" : "#i-play");
  $("btn-play").setAttribute("aria-label", playing ? "Pause" : "Play");
}

function setDuration(seconds) {
  if (!(seconds > 0) || !Number.isFinite(seconds) || Math.abs(seconds - state.duration) < 0.05) return;
  state.duration = seconds;
  renderTimeline();
}

async function mountFilm(session) {
  const film = session.youtube_video_id || session.source_url;
  if (state.mountedFilm === film) return;
  state.mountedFilm = film;
  const video = $("video");
  stopYouTubePolling();
  setPlaying(false);
  $("video-error").hidden = true;
  state.duration = Math.max(30, 4 + (session.events || []).reduce((m, e) => Math.max(m, e.timestamp_seconds || 0), 26));
  onPlayhead(0);

  if (!onYouTube()) {
    yt("stopVideo");
    $("yt-wrap").hidden = true;
    video.hidden = false;
    video.src = session.source_url;
    video.playbackRate = state.speed;
    video.load();
    return;
  }

  video.pause();
  video.removeAttribute("src");
  video.hidden = true;
  $("yt-wrap").hidden = false;
  await ensureYouTubeIframeApi();
  if (state.mountedFilm !== film) return;

  const startSeconds = Math.floor(session.clip_start_seconds || 0);
  if (!window.YT?.Player) {
    $("yt-host").innerHTML = `<iframe title="Match film" src="https://www.youtube.com/embed/${encodeURIComponent(film)}?rel=0&start=${startSeconds}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
    notify("YouTube’s player controls did not load.", { detail: "You can watch here, but the tags will not follow the film. Reload to try again.", kind: "error" });
    return;
  }
  if (state.ytPlayer) {
    yt("cueVideoById", film, startSeconds);
  } else {
    state.ytPlayer = new window.YT.Player("yt-host", {
      videoId: film,
      playerVars: { rel: 0, playsinline: 1, start: startSeconds },
      events: {
        onReady: () => setDuration(yt("getDuration") || 0),
        onStateChange: (e) => setPlaying(e.data === 1 || e.data === 3),
        onError: () => {
          $("video-error").hidden = false;
        },
      },
    });
  }
  state.ytPollTimer = setInterval(() => {
    const t = Number(yt("getCurrentTime"));
    if (!Number.isFinite(t)) return;
    setDuration(Number(yt("getDuration")) || 0);
    onPlayhead(t);
  }, 200);
}

function play() {
  if (onYouTube()) yt("playVideo");
  else $("video").play().catch(() => {});
}
function pause() {
  if (onYouTube()) yt("pauseVideo");
  else $("video").pause();
}
function togglePlay() {
  state.reel = state.playing ? null : state.reel;
  if (state.playing) pause();
  else play();
}
function seek(seconds, { autoplay = false, keepReel = false } = {}) {
  if (!keepReel) state.reel = null;
  const target = Math.min(Math.max(0, Number(seconds) || 0), state.duration);
  if (onYouTube()) yt("seekTo", target, true);
  else $("video").currentTime = target;
  if (autoplay) play();
  onPlayhead(target);
}
/** Open on a play a moment before contact, so the approach is visible. */
const seekToContact = (ev, opts = {}) => seek(ev.timestamp_seconds - 0.6, { autoplay: true, ...opts });

function stepRally(direction) {
  const rallies = state.session.rallies || [];
  const target =
    direction < 0
      ? [...rallies].reverse().find((r) => r.start_seconds < state.time - 1.4) || rallies[0]
      : rallies.find((r) => r.start_seconds > state.time + 0.8);
  if (target) seek(target.start_seconds - 0.5, { autoplay: true });
}

function setSpeed(rate) {
  state.speed = rate;
  $("speed").value = String(rate);
  $("video").playbackRate = rate;
  yt("setPlaybackRate", rate);
}

function contactAt(seconds) {
  let found = null;
  for (const ev of state.session.events || []) {
    if (ev.timestamp_seconds <= seconds + 0.2 && (!found || ev.timestamp_seconds >= found.timestamp_seconds)) found = ev;
  }
  return found;
}

function onPlayhead(seconds) {
  state.time = seconds;
  const pct = Math.min(100, Math.max(0, (seconds / state.duration) * 100));
  $("playhead").style.left = `${pct}%`;
  $("clock").innerHTML = `${formatClock(seconds)}<span> / ${formatClock(state.duration)}</span>`;
  const track = $("track");
  track.setAttribute("aria-valuemax", String(Math.round(state.duration)));
  track.setAttribute("aria-valuenow", String(Math.round(seconds)));
  track.setAttribute("aria-valuetext", formatClock(seconds));

  const ev = contactAt(seconds);
  $("score-a").textContent = ev?.score_team_a ?? 0;
  $("score-b").textContent = ev?.score_team_b ?? 0;
  const recent = ev && seconds - ev.timestamp_seconds < 2.2;
  $("now").innerHTML = recent
    ? `<i class="dot ${ev.team}"></i><b>${escapeHtml(codeOf(ev.team))} ${escapeHtml(ev.player || "")}</b> ${escapeHtml(describe(ev))}`
    : ev
      ? `Set ${ev.set_number}, rally ${ev.rally_number}`
      : "";

  if (ev?.id !== state.now) {
    state.now = ev?.id ?? null;
    markCurrent();
  }
  if (state.reel && state.playing && seconds >= state.reel.until) advanceReel();
}

function markCurrent() {
  const feed = $("feed");
  for (const row of feed.querySelectorAll(".contact.is-now")) row.classList.remove("is-now");
  for (const shot of $("court").querySelectorAll(".is-active")) shot.classList.remove("is-active");
  if (!state.now) return;
  const id = CSS.escape(state.now);
  $("court").querySelector(`[data-id="${id}"]`)?.classList.add("is-active");
  const row = feed.querySelector(`.contact[data-id="${id}"]`);
  if (!row) return;
  row.classList.add("is-now");
  // Follow only inside the list's own scroller, never by moving the page.
  if ($("follow").checked && feed.scrollHeight > feed.clientHeight + 4) {
    const top = row.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop;
    feed.scrollTo({ top: top - feed.clientHeight / 2 + row.offsetHeight / 2, behavior: reducedMotion.matches ? "auto" : "smooth" });
  }
}

/* ---------- Stat to film ---------- */

function focusStat(team, player, stat) {
  const plays = playsFor(state.session, { team, player, stat });
  const label = plays.length === 1 ? statLabel(stat).replace(/s(?= won$|$)/, "") : statLabel(stat);
  const name = state.session[team].name;
  const who = player ? `${codeOf(team)} ${player}` : name.length > 20 ? codeOf(team) : name;
  focusPlays({ team, player, stat, plays, title: `${who}: ${plays.length} ${label}` });
}
function focusPlays(focus) {
  if (!focus.plays.length) return;
  state.focus = focus;
  closeEditor();
  renderFeed();
  renderTimeline();
  syncStatButtons();
  playReel(0);
}
function clearFocus() {
  state.focus = null;
  state.reel = null;
  renderFeed();
  renderTimeline();
  syncStatButtons();
  markCurrent();
}
function playReel(index) {
  const ev = state.focus?.plays[index];
  if (!ev) return;
  state.reel = { index, until: ev.timestamp_seconds + 1.4 };
  seekToContact(ev, { keepReel: true });
}
function advanceReel() {
  const next = state.reel.index + 1;
  if (state.focus && next < state.focus.plays.length) {
    playReel(next);
  } else {
    state.reel = null;
    pause();
  }
}

function statButton(team, player, stat, text, label) {
  const count = playsFor(state.session, { team, player, stat }).length;
  if (!count) return `<span class="nil">${escapeHtml(text)}</span>`;
  const who = player ? `${codeOf(team)} ${player}` : state.session[team].name;
  return `<button type="button" class="stat" aria-pressed="false" data-team="${team}" data-player="${escapeHtml(player || "")}" data-stat="${stat}" aria-label="${escapeHtml(`${who}, ${label}: ${text}. Watch ${plural(count, "play")}`)}">${escapeHtml(text)}</button>`;
}
function syncStatButtons() {
  const f = state.focus;
  for (const b of document.querySelectorAll(".stat")) {
    const on = Boolean(f && b.dataset.team === f.team && b.dataset.player === (f.player || "") && b.dataset.stat === f.stat);
    b.setAttribute("aria-pressed", String(on));
  }
  for (const r of $("court").querySelectorAll(".route")) r.classList.toggle("is-on", r.dataset.route === f?.route);
}

/* ---------- Rendering ---------- */

function renderMatchList() {
  const saved = [...state.saved.values()].sort((a, b) => (b._updatedMs || 0) - (a._updatedMs || 0));
  $("match-select").innerHTML = [...saved, state.demo]
    .map((s) => `<option value="${escapeHtml(s.session_id)}"${s.session_id === state.session.session_id ? " selected" : ""}>${s.is_sample ? "Sample match: " : ""}${escapeHtml(s.title)}</option>`)
    .join("");
  $("btn-delete").hidden = Boolean(state.session.is_sample || !state.user);
}

function renderNames() {
  const s = state.session;
  $("name-a").textContent = s.team_a.name;
  $("name-b").textContent = s.team_b.name;
  $("lane-a").textContent = s.team_a.short_code;
  $("lane-b").textContent = s.team_b.short_code;
  $("match-title").textContent = `Film room: ${s.title}`;
  document.title = `${s.title} | Setpoint Film`;
  for (const id of ["f-team", "map-team", "ev-team", "ev-point"]) {
    const [a, b] = [...$(id).options].slice(-2);
    const prefix = id === "ev-point" ? "Point " : "";
    a.textContent = prefix + s.team_a.name;
    b.textContent = prefix + s.team_b.name;
  }
}

function renderTimeline() {
  const dur = state.duration || 1;
  const at = (sec) => `${Math.min(100, Math.max(0, (sec / dur) * 100)).toFixed(3)}%`;
  const events = state.session.events || [];
  const focused = state.focus ? new Set(state.focus.plays.map((e) => e.id)) : null;
  // A full match has too many contacts to tell apart, so show only what ended each rally.
  const crowded = events.length > 260;
  $("track").classList.toggle("crowded", crowded);
  const sets = events.filter((e, i) => i && e.set_number !== events[i - 1].set_number);
  const rallies = crowded
    ? sets.map((e) => `<div class="setmark" style="left:${at(e.timestamp_seconds - 6)}"></div>`).join("")
    : (state.session.rallies || [])
    .map((r) => `<div class="rally" style="left:${at(r.start_seconds - 0.4)};width:max(3px, calc(${at(r.end_seconds + 0.6)} - ${at(r.start_seconds - 0.4)}))"></div>`)
    .join("");
  const marks = events
    .filter((e) => !crowded || e.point_winner || focused?.has(e.id))
    .map((e) => `<i class="mark ${e.team}${e.point_winner ? " point" : ""}${focused ? (focused.has(e.id) ? " focus" : " dim") : ""}" style="left:${at(e.timestamp_seconds)}"></i>`)
    .join("");
  $("marks").innerHTML = rallies + marks;
}

function renderFeed() {
  const s = state.session;
  const all = s.events || [];
  const f = { team: $("f-team").value, action: $("f-action").value, outcome: $("f-outcome").value };
  const events = state.focus
    ? state.focus.plays
    : all.filter(
        (e) =>
          (f.team === "all" || e.team === f.team) &&
          (f.action === "all" || e.action === f.action) &&
          (f.outcome === "all" || (f.outcome === "points" ? Boolean(e.point_winner) : outcomeOf(e) === f.outcome))
      );

  $("filters").hidden = Boolean(state.focus);
  $("reel").hidden = !state.focus;
  $("contacts").classList.toggle("has-reel", Boolean(state.focus));
  $("reel-title").textContent = state.focus?.title || "";
  $("contacts-title").innerHTML = `Contacts <small class="num">${events.length === all.length ? all.length : `${events.length} of ${all.length}`}</small>`;

  if (!events.length) {
    $("feed").innerHTML = all.length
      ? '<div class="empty"><p>No contacts match these filters.</p><button class="btn small" type="button" data-reset>Clear filters</button></div>'
      : '<div class="empty"><p>Nothing is tagged in this match yet. Play the film and press N at each contact.</p></div>';
    return;
  }

  const manySets = new Set(all.map((e) => e.set_number)).size > 1;
  const rallies = new Map((s.rallies || []).map((r) => [`${r.set_number}:${r.rally_number}`, r]));
  let last = null;
  let html = "";
  for (const e of events) {
    const key = `${e.set_number}:${e.rally_number}`;
    if (key !== last) {
      last = key;
      const r = rallies.get(key);
      const serving = r?.serving_team ? `${codeOf(r.serving_team)} serving` : "";
      const won = r?.point_winner ? `${codeOf(r.point_winner)} ${!r.serving_team ? "point" : r.is_sideout ? "sideout" : "break point"}` : "";
      html += `<div class="rally-head"><span><b>${manySets ? `Set ${e.set_number}, rally` : "Rally"} ${e.rally_number}</b>${escapeHtml(serving)}</span><span>${escapeHtml(won)}</span></div>`;
    }
    const point = e.point_winner
      ? `<span class="pt num ${e.point_winner}" title="Point ${escapeHtml(codeOf(e.point_winner))}">${e.score_team_a}–${e.score_team_b}</span>`
      : "";
    const zones = e.zone_from && e.zone_to ? ` <span class="sr-only">Zone ${e.zone_from} to ${e.zone_to}.</span>` : "";
    html += `<div class="contact ${e.team}${e.id === state.now ? " is-now" : ""}" data-id="${escapeHtml(e.id)}">
      <button class="contact-main" type="button">
        <span class="t num">${escapeHtml(e.timestamp)}</span>
        <span class="what">${icon(OUTCOME_ICON[outcomeOf(e)])}<span>${escapeHtml(describe(e))} <span class="who">${escapeHtml(codeOf(e.team))} ${escapeHtml(e.player || "")}</span></span></span>
        ${point}
        <span class="note">${escapeHtml(e.description)}${zones}</span>
      </button>
      <button class="btn small icon-only quiet edit" type="button" aria-label="Edit ${escapeHtml(`${e.timestamp} ${describe(e)}`)}">${icon("edit")}</button>
    </div>`;
  }
  $("feed").innerHTML = html;
  $("feed").scrollTop = 0;
}

const BOX_COLUMNS = [
  { group: "", stat: "points", head: "Pts", label: "points", read: (l, isTeam) => (isTeam ? l.earned_points : l.points_contributed) },
  { group: "Attack", stat: "kills", head: "K", label: "kills", read: (l) => l.kills },
  { group: "Attack", stat: "attack_errors", head: "E", label: "attack errors", read: (l) => l.attack_errors },
  { group: "Attack", stat: "attack_attempts", head: "TA", label: "attack attempts", read: (l) => l.attack_attempts },
  { group: "Attack", stat: "hitting_pct", head: "Hit %", label: "hitting percentage", read: (l) => (l.attack_attempts ? l.hitting_pct : null), show: (v) => formatHitting(v, 1) },
  { group: "Set", stat: "assists", head: "Ast", label: "assists", read: (l) => l.assists },
  { group: "Serve", stat: "aces", head: "SA", label: "aces", read: (l) => l.aces },
  { group: "Serve", stat: "service_errors", head: "SE", label: "service errors", read: (l) => l.service_errors },
  { group: "Serve", stat: "serve_attempts", head: "TS", label: "total serves", read: (l) => l.serve_attempts },
  { group: "Pass", stat: "receptions", head: "Rec", label: "serve receptions", read: (l) => l.receptions },
  { group: "Pass", stat: "pass_rating", head: "Avg", label: "pass rating", read: (l) => (l.receptions ? l.pass_rating : null), show: (v) => v.toFixed(2) },
  { group: "Defense", stat: "digs", head: "Dig", label: "digs", read: (l) => l.digs },
  { group: "Defense", stat: "stuff_blocks", head: "Blk", label: "stuff blocks", read: (l) => l.stuff_blocks },
  { group: "Defense", stat: "block_touches", head: "BT", label: "block touches", read: (l) => l.block_touches },
];

function renderBoxScore() {
  const s = state.session;
  const groups = [];
  for (const c of BOX_COLUMNS) {
    const g = groups[groups.length - 1];
    if (g && g.name === c.group) g.span += 1;
    else groups.push({ name: c.group, span: 1 });
  }
  const sortCol = BOX_COLUMNS.find((c) => c.stat === state.sort);
  const line = (team, player, l, isTeam) =>
    BOX_COLUMNS.map((c) => {
      const v = c.read(l, isTeam);
      const text = v === null ? "–" : c.show ? c.show(v) : String(v);
      return `<td>${v === null ? `<span class="nil">${text}</span>` : statButton(team, player, c.stat, text, c.label)}</td>`;
    }).join("");
  const body = TEAMS.map((team) => {
    const players = (s.player_stats || [])
      .filter((p) => p.team === team)
      .sort((a, b) => (sortCol.read(b, false) ?? -Infinity) - (sortCol.read(a, false) ?? -Infinity));
    return `<tbody>
      <tr class="total"><th scope="row"><i class="dot ${team}"></i><span class="full">${escapeHtml(s[team].name)}</span><span class="code">${escapeHtml(s[team].short_code)}</span></th>${line(team, null, s[`stats_${team}`], true)}</tr>
      ${players.map((p) => `<tr><th scope="row">${escapeHtml(p.player)}</th>${line(team, p.player, p, false)}</tr>`).join("")}
    </tbody>`;
  }).join("");
  $("boxscore").innerHTML = `<thead>
    <tr class="groups"><th></th>${groups.map((g) => `<th colspan="${g.span}">${g.name}</th>`).join("")}</tr>
    <tr class="cols"><th scope="col"><span class="sr-only">Player</span></th>${BOX_COLUMNS.map(
      (c) => `<th scope="col" aria-sort="${c.stat === state.sort ? "descending" : "none"}"><button type="button" data-sort="${c.stat}" title="Sort by ${c.label}" aria-label="${c.head}, sort by ${c.label}">${c.head}</button></th>`
    ).join("")}</tr></thead>${body}`;
}

function renderComparison() {
  const s = state.session;
  const a = s.stats_team_a;
  const b = s.stats_team_b;
  const count = (stat, field, name) => ({ stat, name, a: a[field], b: b[field] });
  const rate = (stat, name, read, max, show) => ({ stat, name, a: read(a), b: read(b), max, show });
  const pct = (v) => `${Math.round(v)}%`;
  const rows = [
    count("points_won", "points_won", "Points won"),
    count("points", "earned_points", "Kills, aces and blocks"),
    rate("hitting_pct", "Hitting percentage", (t) => (t.attack_attempts ? t.hitting_pct : null), 1, (v) => formatHitting(v, 1)),
    rate("serve_attempts", "Serves in play", (t) => (t.serve_attempts ? t.serve_in_pct : null), 100, pct),
    rate("pass_rating", "Pass rating, out of 3", (t) => (t.receptions ? t.pass_rating : null), 3, (v) => v.toFixed(2)),
    rate("sideouts", "Sideout percentage", (t) => (t.sideout_opportunities ? t.sideout_pct : null), 100, pct),
    count("break_points", "break_points_won", "Points won on serve"),
    { name: "Longest run of points", a: a.longest_run, b: b.longest_run },
    count("stuff_blocks", "stuff_blocks", "Stuff blocks"),
    count("digs", "digs", "Digs"),
    count("unforced_errors", "unforced_errors_committed", "Unforced errors"),
  ];
  const cell = (r, team) => {
    const v = team === "team_a" ? r.a : r.b;
    if (!r.stat) return `<span class="plainval">${v}</span>`;
    return v === null ? '<span class="nil">–</span>' : statButton(team, null, r.stat, r.show ? r.show(v) : String(v), r.name);
  };
  $("compare").innerHTML =
    `<div class="head"><span><i class="dot"></i> ${escapeHtml(s.team_a.short_code)}</span><span>${escapeHtml(s.team_b.short_code)} <i class="dot team_b"></i></span></div>` +
    rows
      .map((r) => {
        const max = r.max || Math.max(1, r.a || 0, r.b || 0);
        const w = (v) => Math.max(0, Math.min(100, ((v || 0) / max) * 100)).toFixed(1);
        return `<div class="metric"><span class="val a">${cell(r, "team_a")}</span><span class="bar a"><i style="width:${w(r.a)}%"></i></span><span class="name">${r.name}</span><span class="bar b"><i style="width:${w(r.b)}%"></i></span><span class="val b">${cell(r, "team_b")}</span></div>`;
      })
      .join("");
}

function renderShotMap() {
  const s = state.session;
  const skill = $("map-skill").value;
  const team = $("map-team").value;
  const wanted = $("map-player").value;
  const names = team === "all" ? [] : (s.player_stats || []).filter((p) => p.team === team).map((p) => p.player);
  names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  $("map-player").innerHTML = `<option value="">All players</option>${names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("")}`;
  $("map-player").value = names.includes(wanted) ? wanted : "";
  $("map-player").hidden = team === "all";
  const setNumbers = [...new Set((s.events || []).map((e) => e.set_number))].sort((a, b) => a - b);
  const wantedSet = Number($("map-set").value) || 0;
  $("map-set").innerHTML = `<option value="0">All sets</option>${setNumbers.map((n) => `<option value="${n}">Set ${n}</option>`).join("")}`;
  $("map-set").value = String(setNumbers.includes(wantedSet) ? wantedSet : 0);
  $("map-set").hidden = setNumbers.length < 2;
  const player = $("map-player").value;
  const set = Number($("map-set").value);
  const inScope = (e) => (team === "all" || e.team === team) && (!player || e.player === player) && (!set || e.set_number === set);

  const pick = { skill, team, player, set, outcome: $("map-result").value };
  $("court").innerHTML = courtSvg(s, { ...pick, activeId: state.now });
  const shots = shotsFor(s, pick);
  const grouped = shots.length > ROUTE_THRESHOLD;
  const tally = (o) => shots.filter((x) => x.outcome === o).length;
  const untracked = (s.events || []).filter(
    (e) => (skill === "all" ? ["attack", "serve"].includes(e.action) : e.action === skill) && inScope(e) && (!pick.outcome || outcomeOf(e) === pick.outcome) && !(e.zone_from && e.zone_to)
  ).length;
  const outcomes = (mark) =>
    [["scores", "Scored"], ["play", "Stayed in play"], ["error", "Error or blocked"]]
      .filter(([o]) => !pick.outcome || o === pick.outcome)
      .map(([o, l]) => `<span>${mark ? icon(OUTCOME_ICON[o]) : ""}${l} <b class="num">${tally(o)}</b></span>`)
      .join("");
  const missing = untracked ? `<span>${plural(untracked, "shot")} without zones not shown</span>` : "";
  $("map-key").innerHTML = grouped
    ? `<span>Thicker lines carry more shots. The five busiest show their count; press any line to watch it.</span>${outcomes(Boolean(pick.outcome))}${missing}`
    : shots.length
    ? `<span><i class="dot"></i>${escapeHtml(s.team_a.short_code)}</span><span><i class="dot team_b"></i>${escapeHtml(s.team_b.short_code)}</span>
       ${outcomes(true)}${missing}`
    : "<span>No shots with zones for this choice. Zones can be added by editing a contact.</span>";

  const teams = team === "all" ? TEAMS : [team];
  const bySkill = skill === "serve" ? "serve" : "attack";
  $("zones").innerHTML = teams
    .map((t) => {
      const events = (s.events || []).filter((e) => e.team === t && e.action === bySkill && inScope(e));
      const rows = [1, 2, 3, 4, 5, 6]
        .map((z) => {
          const own = events.filter((e) => (bySkill === "serve" ? e.zone_to : e.zone_from) === z);
          const n = (fn) => own.filter(fn).length;
          if (!own.length) return "";
          const good = n((e) => outcomeOf(e) === "scores");
          const bad = n((e) => outcomeOf(e) === "error");
          return `<tr><th scope="row">Zone ${z}</th><td>${own.length}</td><td>${good}</td><td>${bad}</td>${bySkill === "attack" ? `<td>${formatHitting((good - bad) / own.length, own.length)}</td>` : ""}</tr>`;
        })
        .join("");
      const caption = `<caption><i class="dot ${t}"></i> ${escapeHtml(player ? `${s[t].short_code} ${player}` : s[t].name)}, ${bySkill === "serve" ? "serves by landing zone" : "attacks by starting zone"}</caption>`;
      const head = bySkill === "serve" ? "<th>Serves</th><th>Aces</th><th>Errors</th>" : "<th>Attacks</th><th>Kills</th><th>Errors</th><th>Hit %</th>";
      return rows ? `<table class="plain">${caption}<thead><tr><th>${bySkill === "serve" ? "Landed" : "From"}</th>${head}</tr></thead><tbody>${rows}</tbody></table>` : "";
    })
    .join("");
}

function renderFlow() {
  const s = state.session;
  const rallies = s.rallies || [];
  const host = $("flow-chart");
  if (!rallies.length) {
    host.innerHTML = '<p class="empty">Rallies appear here once contacts are tagged.</p>';
    $("rallies").innerHTML = "";
    return;
  }
  const W = Math.max(280, host.clientWidth || 720);
  const H = 240;
  const left = 58;
  const right = 14;
  const top = 16;
  const bottom = 26;
  const lead = rallies.map((r) => (r.score_team_a || 0) - (r.score_team_b || 0));
  const max = Math.max(2, ...lead.map(Math.abs));
  const step = (W - left - right) / rallies.length;
  const x = (i) => left + step * i;
  const y = (v) => top + (H - top - bottom) * (0.5 - v / (2 * max));

  // Each set starts level, so each is its own line.
  const sets = [];
  rallies.forEach((r, i) => {
    const cur = sets[sets.length - 1];
    if (!cur || cur.n !== r.set_number) sets.push({ n: r.set_number, from: i, pts: [[x(i), y(0)]] });
    sets[sets.length - 1].pts.push([x(i + 1), y(lead[i])]);
  });
  const lines = sets.map((g) => `<path class="lead" d="M${g.pts.map((p) => p.map((n) => n.toFixed(1)).join(" ")).join("L")}"/>`).join("");
  const areas = sets.map((g) => `M${g.pts.map((p) => p.map((n) => n.toFixed(1)).join(" ")).join("L")}L${g.pts[g.pts.length - 1][0].toFixed(1)} ${y(0)}Z`).join("");
  const setMarks = sets.length > 1
    ? sets.map((g, i) => `${i ? `<line class="setline" x1="${x(g.from)}" x2="${x(g.from)}" y1="${top}" y2="${H - bottom}"/>` : ""}<text x="${x(g.from) + 6}" y="${H - 6}">Set ${g.n}</text>`).join("")
    : `<text x="${left}" y="${H - 6}">Start</text><text x="${W - right}" y="${H - 6}" text-anchor="end">Rally ${rallies.length}</text>`;
  const dots = rallies.length <= 70
    ? rallies.map((r, i) => `<circle class="${r.point_winner || ""}" cx="${x(i + 1).toFixed(1)}" cy="${y(lead[i]).toFixed(1)}" r="5.5"/>`).join("")
    : "";
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Lead after each rally. The rally list below has the same information.">
    <clipPath id="above"><rect x="0" y="0" width="${W}" height="${y(0)}"/></clipPath><clipPath id="below"><rect x="0" y="${y(0)}" width="${W}" height="${H}"/></clipPath>
    <line class="grid" x1="${left}" x2="${W - right}" y1="${y(max)}" y2="${y(max)}"/><line class="grid" x1="${left}" x2="${W - right}" y1="${y(-max)}" y2="${y(-max)}"/>
    <path class="wash-a" clip-path="url(#above)" d="${areas}"/><path class="wash-b" clip-path="url(#below)" d="${areas}"/>
    <line class="even" x1="${left}" x2="${W - right}" y1="${y(0)}" y2="${y(0)}"/>
    <text x="0" y="${y(max) + 4}">${escapeHtml(s.team_a.short_code)} +${max}</text><text x="0" y="${y(0) + 4}">Even</text><text x="0" y="${y(-max) + 4}">${escapeHtml(s.team_b.short_code)} +${max}</text>
    ${setMarks}${lines}${dots}<line class="cross" id="flow-cross" y1="${top}" y2="${H - bottom}" visibility="hidden"/>
    <rect class="catch" id="flow-catch" x="${left}" y="0" width="${W - left - right}" height="${H}"/></svg><div class="bubble" id="flow-tip" hidden></div>`;

  const catcher = $("flow-catch");
  const indexAt = (e) => {
    const box = catcher.getBoundingClientRect();
    return Math.min(rallies.length - 1, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * rallies.length) - 1));
  };
  catcher.addEventListener("pointermove", (e) => {
    const i = indexAt(e);
    const r = rallies[i];
    const cross = $("flow-cross");
    cross.setAttribute("x1", x(i + 1));
    cross.setAttribute("x2", x(i + 1));
    cross.setAttribute("visibility", "visible");
    const tip = $("flow-tip");
    tip.hidden = false;
    tip.textContent = `${codeOf("team_a")} ${r.score_team_a}–${r.score_team_b} ${codeOf("team_b")}, rally ${r.rally_number}`;
    tip.style.left = `${Math.min(W - 80, Math.max(90, x(i + 1)))}px`;
  });
  catcher.addEventListener("pointerleave", () => {
    $("flow-tip").hidden = true;
    $("flow-cross").setAttribute("visibility", "hidden");
  });
  catcher.addEventListener("click", (e) => seek(rallies[indexAt(e)].start_seconds - 0.5, { autoplay: true }));

  $("rallies").innerHTML = `<thead><tr><th scope="col">Rally</th><th scope="col">Won by</th><th scope="col">Score</th><th scope="col">How it ended</th></tr></thead><tbody>${rallies
    .map(
      (r) => `<tr><td><button type="button" class="go" data-sec="${r.start_seconds}">${sets.length > 1 ? `Set ${r.set_number}, ` : ""}${sets.length > 1 ? "rally" : "Rally"} ${r.rally_number}</button></td>
      <td>${r.point_winner ? `<i class="dot ${r.point_winner}"></i>${escapeHtml(codeOf(r.point_winner))}${r.serving_team ? `, ${r.is_sideout ? "sideout" : "on serve"}` : ""}` : '<span class="muted">Not tagged</span>'}</td>
      <td>${r.score_team_a}–${r.score_team_b}</td><td>${escapeHtml(r.terminal_play)}</td></tr>`
    )
    .join("")}</tbody>`;
}

function renderReport() {
  const s = state.session;
  const t = s.tactical_summary || {};
  $("report-headline").textContent = t.headline || "No scouting notes for this match";
  const row = [
    ["sideouts", "Sideout", (l) => (l.sideout_opportunities ? `${Math.round(l.sideout_pct)}%` : "–")],
    ["hitting_pct", "Hitting", (l) => formatHitting(l.hitting_pct, l.attack_attempts)],
    ["pass_rating", "Passing", (l) => (l.receptions ? l.pass_rating.toFixed(2) : "–")],
    ["aces", "Aces", (l) => String(l.aces)],
    ["unforced_errors", "Unforced errors", (l) => String(l.unforced_errors_committed)],
  ];
  $("report-stats").innerHTML = `<table class="plain"><caption class="sr-only">Key stats. Press a number to watch the contacts behind it.</caption><thead><tr><th scope="col"><span class="sr-only">Team</span></th>${row.map(([, l]) => `<th scope="col">${l}</th>`).join("")}</tr></thead><tbody>${TEAMS.map(
    (t2) => `<tr><th scope="row"><i class="dot ${t2}"></i> ${escapeHtml(s[t2].short_code)}</th>${row.map(([stat, l, read]) => `<td>${statButton(t2, null, stat, read(s[`stats_${t2}`]), l)}</td>`).join("")}</tr>`
  ).join("")}</tbody></table>`;
  syncStatButtons();
  $("report-a").innerHTML = `<i class="dot"></i>What ${escapeHtml(s.team_a.name)} did well`;
  $("report-b").innerHTML = `<i class="dot team_b"></i>What ${escapeHtml(s.team_b.name)} did well`;
  const list = (id, items) => {
    $(id).innerHTML = (items?.length ? items : ["Nothing noted."]).map((x) => `<li>${escapeHtml(x)}</li>`).join("");
  };
  list("report-list-a", t.team_a_strengths);
  list("report-list-b", t.team_b_strengths);
  list("report-next", t.key_adjustments);
  $("thinking").hidden = !s.thought_summary;
  $("thinking-text").textContent = s.thought_summary || "";
  const level = { low: "low", medium: "medium", high: "high", xhigh: "extra high" }[s.thinking_level] || s.thinking_level;
  const tokens = s.token_usage?.total_tokens ? `, ${s.token_usage.total_tokens.toLocaleString()} tokens` : "";
  $("report-meta").textContent = `Written by Gemini 4 Neon with ${level} thinking at ${plural(Number(s.fps_sampled) || 1, "frame")} per second${tokens}. Notes are not updated when you edit contacts; the stats are.`;
}

const VIEW_RENDER = {
  film: () => {},
  stats: () => {
    renderBoxScore();
    renderComparison();
    syncStatButtons();
  },
  map: renderShotMap,
  flow: renderFlow,
  report: renderReport,
};

function showView(view) {
  const changed = state.view !== view;
  state.view = view;
  $("workspace").dataset.view = view;
  for (const v of VIEWS) {
    const tab = $(`tab-${v}`);
    tab.setAttribute("aria-selected", String(v === view));
    tab.tabIndex = v === view ? 0 : -1;
    if ($(`view-${v}`)) $(`view-${v}`).hidden = v !== view;
  }
  const bar = document.querySelector(".tabs");
  const tab = $(`tab-${view}`);
  bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
  if (changed) $("analysis").scrollTop = 0;
  VIEW_RENDER[view]();
  markCurrent();
  const hash = view === "film" ? "" : `#${view}`;
  if (window.location.hash !== hash) history.replaceState(null, "", window.location.pathname + window.location.search + hash);
}

/** Show a match. Keeps the film where it is when only the tags changed. */
function openSession(session) {
  const sameMatch = session.session_id === state.session.session_id || state.mountedFilm === (session.youtube_video_id || session.source_url);
  state.session = session;
  if (state.focus) {
    const { team, player, stat, route } = state.focus;
    const kept = new Set(state.focus.plays.map((e) => e.id));
    const plays = !sameMatch ? [] : route ? session.events.filter((e) => kept.has(e.id)) : playsFor(session, { team, player, stat });
    state.focus = plays.length ? { ...state.focus, plays, title: state.focus.title.replace(/: \d+/, `: ${plays.length}`) } : null;
  }
  if (!sameMatch) {
    for (const id of ["f-team", "f-action", "f-outcome"]) $(id).value = "all";
    // A full match is only readable one team at a time.
    $("map-team").value = shotsFor(session).length > ROUTE_THRESHOLD ? "team_a" : "all";
    $("map-player").value = "";
    $("map-result").value = "";
    $("map-set").value = "0";
    closeEditor();
  }
  renderMatchList();
  renderNames();
  renderFeed();
  mountFilm(session);
  renderTimeline();
  onPlayhead(state.time);
  VIEW_RENDER[state.view]();
  markCurrent();
}

/* ---------- Tagging ---------- */

const RESULTS = {
  serve: { in_play: "In play", ace: "Ace", error: "Error" },
  receive: { pass_3: "3 points, perfect", pass_2: "2 points, good", pass_1: "1 point, out of system", pass_0: "0 points, overpass or shank", error: "Error" },
  set: { in_play: "In play", assist: "Assist", error: "Error" },
  attack: { in_play: "In play", kill: "Kill", blocked: "Stuffed by the block", error: "Error, out or net" },
  block: { stuff_block: "Stuff block", block_touch: "Touch, ball stays live", error: "Error, net or line" },
  dig: { dig_success: "Kept up", in_play: "In play", error: "Error" },
  freeball: { in_play: "In play", error: "Error" },
  fault: { error: "Fault, point to the other team" },
};
const ZONE_NAMES = { 1: "right back", 2: "right front", 3: "middle front", 4: "left front", 5: "left back", 6: "middle back" };

function fillResults(selected) {
  const options = { ...(RESULTS[$("ev-action").value] || RESULTS.attack) };
  if (selected && !options[selected]) options[selected] = resultLabel(selected);
  $("ev-result").innerHTML = Object.entries(options).map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  if (selected) $("ev-result").value = selected;
}
/** The result usually decides who gets the point; the coach can still change it. */
function fillPoint() {
  const team = $("ev-team").value;
  const result = $("ev-result").value;
  $("ev-point").value = ["kill", "ace", "stuff_block"].includes(result) ? team : result === "error" ? other(team) : "";
}

function openEditor(existing = null) {
  if (state.view !== "film") showView("film");
  pause();
  const events = state.session.events || [];
  const last = contactAt(state.time);
  const ev = existing || {
    id: "",
    timestamp: formatClock(state.time),
    set_number: last?.set_number || 1,
    rally_number: last ? (last.point_winner ? last.rally_number + 1 : last.rally_number) : 1,
    team: last && !last.point_winner ? last.team : "team_a",
    player: "",
    action: "attack",
    result: "in_play",
    zone_from: null,
    zone_to: null,
    point_winner: null,
    description: "",
  };
  $("editor-title").textContent = existing ? "Edit contact" : "Tag a contact";
  $("ev-id").value = ev.id;
  $("ev-time").value = ev.timestamp;
  $("ev-set").value = ev.set_number;
  $("ev-rally").value = ev.rally_number;
  $("ev-team").value = ev.team;
  $("ev-player").value = ev.player || "";
  $("ev-action").value = ev.action;
  fillResults(ev.result);
  $("ev-from").value = ev.zone_from || "";
  $("ev-to").value = ev.zone_to || "";
  $("ev-point").value = ev.point_winner || "";
  $("ev-note").value = ev.description;
  $("players").innerHTML = [...new Set(events.map((e) => e.player).filter(Boolean))].map((p) => `<option value="${escapeHtml(p)}"></option>`).join("");
  $("editor-hint").textContent = saveHint();
  $("btn-ev-delete").hidden = !existing;
  $("btn-ev-delete").textContent = "Delete contact";
  delete $("btn-ev-delete").dataset.armed;
  setError("editor-error", "");
  $("contacts-panel").hidden = true;
  $("editor").hidden = false;
  $("editor").dataset.returnTo = ev.id;
  $("editor").querySelector(".editor-body").scrollTop = 0;
  $("ev-time").focus({ preventScroll: window.innerWidth > 900 });
}
function closeEditor() {
  if ($("editor").hidden) return;
  const back = $("editor").dataset.returnTo;
  const hadFocus = $("editor").contains(document.activeElement);
  $("editor").hidden = true;
  $("contacts-panel").hidden = false;
  if (hadFocus) {
    const row = back && $("feed").querySelector(`.contact[data-id="${CSS.escape(back)}"] .contact-main`);
    (row || $("btn-tag")).focus();
  }
}
const saveHint = () =>
  state.session.is_sample ? `Saving makes your own copy of the sample match${state.user ? "." : ". You will be asked to sign in with Google."}` : "";

function readEditor() {
  const time = $("ev-time").value.trim();
  const seconds = parseOptionalTimeInput(time);
  if (seconds === null) return { error: "Enter the time as minutes and seconds, like 01:24.", field: "ev-time" };
  const editing = (state.session.events || []).find((e) => e.id === $("ev-id").value);
  const zone = (id) => Number($(id).value) || null;
  const draft = { action: $("ev-action").value, result: $("ev-result").value };
  return {
    value: {
      ...(editing || {}),
      id: editing?.id || `ev-manual-${Date.now()}`,
      rally_number: Math.max(1, Number($("ev-rally").value) || 1),
      set_number: Math.max(1, Number($("ev-set").value) || 1),
      timestamp: time.includes(":") ? time : formatClock(seconds),
      // Keep the exact frame when the shown time was not changed.
      timestamp_seconds: editing && editing.timestamp === time ? editing.timestamp_seconds : seconds,
      team: $("ev-team").value,
      player: $("ev-player").value.trim() || null,
      ...draft,
      point_winner: $("ev-point").value || null,
      zone_from: zone("ev-from"),
      zone_to: zone("ev-to"),
      description: $("ev-note").value.trim() || describe(draft),
      confidence: 1.0,
    },
  };
}

/** Saves to the coach's library, copying the sample first. Throws an Error with a message fit to show. */
async function saveSession(updated) {
  const user = await ensureSignedIn();
  const copying = Boolean(updated.is_sample || updated.session_id === DEMO_ID);
  const id = copying ? `match-${Date.now().toString(36)}` : updated.session_id;
  const session = enrichSessionWithStats({
    ...updated,
    session_id: id,
    is_sample: false,
    title: copying && !updated.title.includes("(Edited)") ? `${updated.title} (Edited)` : updated.title,
  });
  const fields = sessionToFirestoreFields(session, user.uid, user.displayName || "Coach");
  const ref = doc(db, "matches", id);
  const isNew = copying || !state.saved.has(id);
  try {
    if (isNew) {
      state.pendingSelectSessionId = id;
      await setDoc(ref, { ...fields, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    }
  } catch (err) {
    state.pendingSelectSessionId = null;
    try {
      handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `matches/${id}`);
    } catch (_) {
      throw new Error("Your change was not saved. Check your connection and try again.");
    }
  }
}

async function withBusy(button, label, work) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}

/* ---------- Analysis jobs ---------- */

// The server reports in its own terms; say it in a coach's.
function stageText(stage = "") {
  if (/upload/i.test(stage)) return "Uploading your video.";
  if (/index/i.test(stage)) return "Getting the film ready.";
  if (/saving|complete/i.test(stage)) return "Saving tags and stats.";
  return "Watching the match and tagging contacts.";
}
function jobErrorText(raw = "") {
  if (/timed? ?out|deadline/i.test(raw)) return "It took too long. Try again with a shorter clip.";
  if (isHosted() && /quota|429|exhausted|rate limit|api.?key|401|unauthenticated/i.test(raw)) return "The service is over capacity right now. Try again later.";
  if (isHosted() && /403|permission/i.test(raw)) return "The video could not be opened. Check that it is public and plays normally.";
  if (/quota|429|exhausted|rate limit/i.test(raw)) return "The Gemini key has reached its limit. Wait a while, or use another key.";
  if (/api.?key|401|403|permission|unauthenticated/i.test(raw)) return "Google refused the Gemini key or the video. Check the key is on a paid tier and the video is public.";
  if (/private|unavailable|not found|404|unsupported|processing failed/i.test(raw)) return "The video could not be opened. Check that it is public and plays normally.";
  return "Something went wrong while watching the film. Try again, or try a shorter clip.";
}

function pollJob(jobId) {
  clearInterval(state.jobPollTimer);
  $("btn-run").disabled = true;
  let misses = 0;
  const finish = () => {
    clearInterval(state.jobPollTimer);
    state.jobPollTimer = null;
    $("btn-run").disabled = false;
    loadAccount().catch(() => {});
  };
  state.jobPollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { headers: await buildAuthHeaders() });
      if (!res.ok) throw new Error("status");
      const job = await res.json();
      if (!state.jobPollTimer) return;
      misses = 0;
      if (job.status === "completed" && job.session_id) {
        finish();
        notify("Your match is ready.", { kind: "ok", clearAfter: 6000 });
        if (state.saved.has(job.session_id)) openSession(state.saved.get(job.session_id));
        else state.pendingSelectSessionId = job.session_id;
        showView("film");
      } else if (job.status === "failed") {
        finish();
        console.error("Analysis failed:", job.error);
        notify("The match could not be analyzed.", { detail: `${jobErrorText(job.error || "")}${isHosted() ? " It did not use up a match." : ""}`, kind: "error" });
      } else {
        notify("Analyzing your match.", { detail: stageText(job.stage), time: formatClock(job.elapsed_seconds || 0) });
      }
    } catch (_) {
      // One dropped request is not a failed job.
      misses += 1;
      if (misses < 4 || !state.jobPollTimer) return;
      finish();
      notify("Lost contact with the server.", { detail: "The analysis may still finish. Reload in a few minutes to check your matches.", kind: "error" });
    }
  }, 1500);
}

const isYouTubeUrl = (raw) => {
  try {
    const host = new URL(raw).hostname.replace(/^(www|m|music)\./, "");
    return ["youtube.com", "youtu.be", "youtube-nocookie.com"].includes(host);
  } catch (_) {
    return false;
  }
};

async function submitAnalysis() {
  const source = document.querySelector('input[name="source"]:checked').value;
  const typed = $("in-url").value.trim();
  const url = typed && !/^https?:/i.test(typed) ? `https://${typed}` : typed;
  $("in-url").removeAttribute("aria-invalid");
  if (isHosted() && state.account && !state.account.left) {
    $("dlg-ingest").close();
    openPlan();
    throw new Error("No matches left on this plan.");
  }
  if (source === "youtube" && !isYouTubeUrl(url)) {
    $("in-url").setAttribute("aria-invalid", "true");
    $("in-url").focus();
    throw new Error(url ? "That is not a YouTube link. Paste one from youtube.com or youtu.be." : "Paste the match’s YouTube link.");
  }
  if (source === "upload" && !state.file) throw new Error("Choose the match video first.");

  const time = (id, name) => {
    const raw = $(id).value.trim();
    const value = parseOptionalTimeInput(raw);
    if (raw && value === null) throw new Error(`Enter the ${name} time as minutes and seconds, like 04:30.`);
    return value;
  };
  const clipStart = time("in-start", "start");
  const clipEnd = time("in-end", "stop");
  if (clipStart !== null && clipEnd !== null && clipEnd <= clipStart) throw new Error("The stop time has to come after the start time.");

  await ensureSignedIn();
  renderAccess();
  if (!hasUsableApiKey()) {
    openKeyDialog();
    throw new Error("Add a Gemini API key, then press Analyze match again.");
  }

  const options = {
    thinking_level: $("in-thinking").value,
    fps: Number($("in-fps").value) || 1,
    clip_start: clipStart,
    clip_end: clipEnd,
    team_a_hint: $("in-a").value.trim() || null,
    team_b_hint: $("in-b").value.trim() || null,
    focus_notes: $("in-focus").value.trim() || null,
  };
  let res;
  try {
    if (source === "youtube") {
      res = await fetch("/api/analyze/youtube", {
        method: "POST",
        headers: await buildAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ youtube_url: url, ...options }),
      });
    } else {
      const form = new FormData();
      form.append("video", state.file);
      for (const [k, v] of Object.entries(options)) if (v !== null) form.append(k, String(v));
      res = await fetch("/api/analyze/upload", { method: "POST", headers: await buildAuthHeaders(), body: form });
    }
  } catch (_) {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 402) {
    $("dlg-ingest").close();
    openPlan({ message: data.detail });
  }
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "The analysis could not be started. Try again.");
  loadAccount().catch(() => {});
  return data.job_id;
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
  downloadBlob(`setpoint_${s.session_id}_events.csv`, "text/csv;charset=utf-8", rows.join("\n"));
}

/* ---------- Wiring ---------- */

function openKeyDialog() {
  $("key-input").value = state.byokKey;
  renderAccess();
  $("dlg-key").showModal();
}
function setSource(source) {
  document.querySelector(`input[name="source"][value="${source}"]`).checked = true;
  $("pane-youtube").hidden = source !== "youtube";
  $("pane-upload").hidden = source !== "upload";
}
function openIngest({ url = "", source = "youtube" } = {}) {
  if (url) $("in-url").value = url;
  setSource(source);
  setError("ingest-error", "");
  renderAccess();
  $("dlg-ingest").showModal();
  $(source === "upload" ? "in-file" : url ? "in-start" : "in-url").focus();
}
function chooseFile(file) {
  if (!file) return;
  state.file = file;
  $("drop-name").textContent = `${file.name}, ${(file.size / 1048576).toFixed(1)} MB`;
  setError("ingest-error", "");
}

function bindFilm() {
  const video = $("video");
  video.addEventListener("loadedmetadata", () => setDuration(video.duration));
  video.addEventListener("timeupdate", () => onPlayhead(video.currentTime));
  video.addEventListener("play", () => setPlaying(true));
  video.addEventListener("pause", () => setPlaying(false));
  video.addEventListener("click", togglePlay);
  video.addEventListener("error", () => {
    if (video.getAttribute("src")) $("video-error").hidden = false;
    $("video-error").textContent =
      state.session.source_type === "upload"
        ? "This uploaded film is no longer on the server. Its tags and stats are still here."
        : "This film could not be loaded. Its tags and stats are still here.";
  });

  $("btn-play").addEventListener("click", togglePlay);
  $("btn-back").addEventListener("click", () => seek(state.time - 3));
  $("btn-fwd").addEventListener("click", () => seek(state.time + 3));
  $("btn-prev").addEventListener("click", () => stepRally(-1));
  $("btn-next").addEventListener("click", () => stepRally(1));
  $("speed").addEventListener("change", (e) => setSpeed(Number(e.target.value)));
  $("btn-mute").addEventListener("click", () => {
    const muted = onYouTube() ? !yt("isMuted") : !video.muted;
    if (onYouTube()) yt(muted ? "mute" : "unMute");
    video.muted = muted;
    $("mute-icon").setAttribute("href", muted ? "#i-muted" : "#i-sound");
    $("btn-mute").setAttribute("aria-label", muted ? "Turn sound on" : "Mute");
  });
  $("btn-full").addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if ($("screen").requestFullscreen) $("screen").requestFullscreen().catch(() => {});
    else video.webkitEnterFullscreen?.();
  });

  const track = $("track");
  const tip = $("track-tip");
  const timeAt = (e) => {
    const box = track.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * state.duration;
  };
  const showTip = (e) => {
    const t = timeAt(e);
    const box = track.getBoundingClientRect();
    const near = (state.session.events || []).reduce((best, ev) => {
      const d = Math.abs(ev.timestamp_seconds - t);
      return (d / state.duration) * box.width < 7 && (!best || d < Math.abs(best.timestamp_seconds - t)) ? ev : best;
    }, null);
    const rally = near ? null : (state.session.rallies || []).find((r) => t >= r.start_seconds - 0.4 && t <= r.end_seconds + 0.6);
    tip.textContent = near
      ? `${near.timestamp}  ${codeOf(near.team)} ${near.player || ""} ${describe(near).toLowerCase()}`
      : `${formatClock(t)}${rally ? `  Rally ${rally.rally_number}` : ""}`;
    tip.hidden = false;
    const host = track.parentElement.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(host.width - half, Math.max(half, e.clientX - host.left))}px`;
    return near ? near.timestamp_seconds : t;
  };
  track.addEventListener("pointerdown", (e) => {
    track.setPointerCapture(e.pointerId);
    seek(showTip(e));
  });
  track.addEventListener("pointermove", (e) => {
    const t = showTip(e);
    if (track.hasPointerCapture(e.pointerId)) seek(t);
  });
  for (const type of ["pointerleave", "pointerup"]) track.addEventListener(type, () => (tip.hidden = true));
}

function bindContacts() {
  for (const id of ["f-team", "f-action", "f-outcome"]) $(id).addEventListener("change", renderFeed);
  $("feed").addEventListener("click", (e) => {
    if (e.target.closest("[data-reset]")) {
      for (const id of ["f-team", "f-action", "f-outcome"]) $(id).value = "all";
      renderFeed();
      return;
    }
    const row = e.target.closest(".contact");
    if (!row) return;
    const ev = state.session.events.find((x) => x.id === row.dataset.id);
    if (!ev) return;
    if (e.target.closest(".edit")) {
      seek(ev.timestamp_seconds);
      openEditor(ev);
    } else if (state.focus) {
      playReel(state.focus.plays.findIndex((p) => p.id === ev.id));
    } else {
      seekToContact(ev);
    }
  });
  $("btn-reel").addEventListener("click", () => playReel(0));
  $("btn-reel-clear").addEventListener("click", clearFocus);
  $("btn-tag").addEventListener("click", () => openEditor());

  const zones = '<option value="">Not set</option>' + [4, 3, 2, 5, 6, 1].map((z) => `<option value="${z}">${z}, ${ZONE_NAMES[z]}</option>`).join("");
  $("ev-from").innerHTML = zones;
  $("ev-to").innerHTML = zones;
  $("ev-action").addEventListener("change", () => {
    fillResults();
    fillPoint();
  });
  $("ev-result").addEventListener("change", fillPoint);
  $("ev-team").addEventListener("change", fillPoint);
  $("btn-use-time").addEventListener("click", () => ($("ev-time").value = formatClock(state.time)));
  $("btn-editor-close").addEventListener("click", closeEditor);

  $("editor").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { value, error, field } = readEditor();
    if (error) {
      setError("editor-error", error);
      $(field).focus();
      return;
    }
    const events = (state.session.events || []).filter((x) => x.id !== value.id).concat(value);
    setError("editor-error", "");
    await withBusy($("btn-ev-save"), "Saving", () => saveSession({ ...state.session, events })).then(
      () => {
        closeEditor();
        notify("Contact saved. Stats are up to date.", { kind: "ok", clearAfter: 3500 });
      },
      (err) => setError("editor-error", err.message)
    );
  });
  $("btn-ev-delete").addEventListener("click", async () => {
    const button = $("btn-ev-delete");
    if (!button.dataset.armed) {
      button.dataset.armed = "1";
      button.textContent = "Press again to delete";
      return;
    }
    const id = $("ev-id").value;
    await withBusy(button, "Deleting", () => saveSession({ ...state.session, events: state.session.events.filter((x) => x.id !== id) })).then(
      () => {
        closeEditor();
        notify("Contact deleted. Stats are up to date.", { kind: "ok", clearAfter: 3500 });
      },
      (err) => setError("editor-error", err.message)
    );
  });
}

function bindAnalysis() {
  const tabs = VIEWS.map((v) => $(`tab-${v}`));
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => showView(tab.dataset.view));
    tab.addEventListener("keydown", (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      const next = tabs[(to + tabs.length) % tabs.length];
      showView(next.dataset.view);
      next.focus();
    });
  });
  window.addEventListener("hashchange", () => {
    const v = window.location.hash.slice(1) || "film";
    if (VIEWS.includes(v)) showView(v);
  });

  $("analysis").addEventListener("click", (e) => {
    const stat = e.target.closest(".stat");
    if (stat) {
      if (stat.getAttribute("aria-pressed") === "true") clearFocus();
      else focusStat(stat.dataset.team, stat.dataset.player || null, stat.dataset.stat);
      return;
    }
    const sort = e.target.closest("[data-sort]");
    if (sort) {
      state.sort = sort.dataset.sort;
      renderBoxScore();
      syncStatButtons();
      $("boxscore").querySelector(`[data-sort="${state.sort}"]`).focus();
      return;
    }
    const rally = e.target.closest(".go");
    if (rally) seek(Number(rally.dataset.sec) - 0.5, { autoplay: true });
  });

  const playShot = (target) => {
    const route = target.closest(".route");
    if (route) {
      if (state.focus?.route === route.dataset.route) {
        clearFocus();
        return true;
      }
      const pick = { skill: $("map-skill").value, team: $("map-team").value, player: $("map-player").value, set: Number($("map-set").value), outcome: $("map-result").value };
      const r = routesFor(state.session, pick).find((x) => x.key === route.dataset.route);
      if (r) focusPlays({ route: r.key, plays: r.plays, title: `${pick.player || codeOf(r.team)}, zone ${r.from} to ${r.to}: ${r.plays.length} ${r.action === "serve" ? "serves" : "attacks"}` });
      return true;
    }
    const shot = target.closest(".shot");
    const ev = shot && state.session.events.find((x) => x.id === shot.dataset.id);
    if (ev) seekToContact(ev);
    return Boolean(ev);
  };
  $("court").addEventListener("click", (e) => playShot(e.target));
  $("court").addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && playShot(e.target)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  $("map-skill").addEventListener("change", renderShotMap);
  $("map-team").addEventListener("change", renderShotMap);
  $("map-player").addEventListener("change", renderShotMap);
  $("map-set").addEventListener("change", renderShotMap);
  $("map-result").addEventListener("change", renderShotMap);

  let width = 0;
  new ResizeObserver(([entry]) => {
    if (state.view !== "flow" || Math.abs(entry.contentRect.width - width) < 2) return;
    width = entry.contentRect.width;
    renderFlow();
  }).observe($("analysis"));
}

function bindChrome() {
  $("notice-close").addEventListener("click", clearNotice);
  $("match-select").addEventListener("change", (e) => {
    const next = e.target.value === DEMO_ID ? state.demo : state.saved.get(e.target.value);
    if (next) openSession(next);
  });

  const menu = $("menu-more");
  menu.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    const box = $("btn-more").getBoundingClientRect();
    menu.style.top = `${box.bottom + 6}px`;
    menu.style.right = `${Math.max(8, document.documentElement.clientWidth - box.right)}px`;
  });
  menu.addEventListener("click", (e) => e.target.closest("button") && menu.hidePopover());

  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  document.querySelectorAll("dialog").forEach((d) =>
    d.addEventListener("pointerdown", (e) => {
      if (e.target !== d) return;
      const box = d.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) d.close();
    })
  );

  const signIn = () =>
    ensureSignedIn().then(clearNotice, (err) => notify("You are not signed in.", { detail: err.message, kind: "error" }));
  $("btn-signin").addEventListener("click", signIn);
  $("btn-signin-menu").addEventListener("click", signIn);
  $("btn-signout").addEventListener("click", () => signOut(auth));

  $("btn-delete").addEventListener("click", () => {
    $("delete-msg").textContent = `“${state.session.title}” and its ${plural(state.session.events.length, "tagged contact")} will be gone for good.`;
    $("dlg-delete").showModal();
  });
  $("form-delete").addEventListener("submit", async () => {
    const id = state.session.session_id;
    if (state.session.is_sample || !auth.currentUser) return;
    try {
      await deleteDoc(doc(db, "matches", id));
      openSession(state.demo);
      notify("Match deleted.", { kind: "ok", clearAfter: 3500 });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `matches/${id}`);
      } catch (_) {
        notify("The match was not deleted.", { detail: "Check your connection and try again.", kind: "error" });
      }
    }
  });

  $("btn-csv").addEventListener("click", exportCurrentSessionCsv);
  $("btn-json").addEventListener("click", () =>
    downloadBlob(`setpoint_${state.session.session_id}_full.json`, "application/json;charset=utf-8", JSON.stringify(state.session, null, 2))
  );

  // Match and team details
  const DETAILS = { "d-title": ["title"], "d-a-name": ["team_a", "name"], "d-a-code": ["team_a", "short_code"], "d-a-jersey": ["team_a", "jersey_color"], "d-b-name": ["team_b", "name"], "d-b-code": ["team_b", "short_code"], "d-b-jersey": ["team_b", "jersey_color"] };
  $("btn-details").addEventListener("click", () => {
    for (const [id, [k, sub]] of Object.entries(DETAILS)) $(id).value = sub ? state.session[k][sub] : state.session[k];
    $("details-hint").textContent = saveHint();
    setError("details-error", "");
    $("dlg-details").showModal();
  });
  $("form-details").addEventListener("submit", async (e) => {
    e.preventDefault();
    const empty = Object.keys(DETAILS).find((id) => !$(id).value.trim());
    if (empty) {
      setError("details-error", "Fill in every field before saving.");
      $(empty).focus();
      return;
    }
    const val = (id) => $(id).value.trim();
    const updated = {
      ...state.session,
      title: val("d-title"),
      team_a: { ...state.session.team_a, name: val("d-a-name"), short_code: val("d-a-code").toUpperCase(), jersey_color: val("d-a-jersey") },
      team_b: { ...state.session.team_b, name: val("d-b-name"), short_code: val("d-b-code").toUpperCase(), jersey_color: val("d-b-jersey") },
    };
    await withBusy($("btn-details-save"), "Saving", () => saveSession(updated)).then(
      () => $("dlg-details").close(),
      (err) => setError("details-error", err.message)
    );
  });

  // API key
  $("btn-key").addEventListener("click", openKeyDialog);
  $("needs").addEventListener("click", (e) => e.target.closest("#btn-needs-key") && openKeyDialog());
  const storeKey = (key) => {
    state.byokKey = key;
    if (key) sessionStorage.setItem(KEY_STORE, key);
    else sessionStorage.removeItem(KEY_STORE);
    renderAccess();
  };
  $("form-key").addEventListener("submit", () => {
    storeKey($("key-input").value.trim());
    setError("ingest-error", "");
  });
  $("btn-key-clear").addEventListener("click", () => {
    storeKey("");
    $("key-input").value = "";
  });

  // New analysis
  $("btn-ingest").addEventListener("click", () => openIngest());
  document.querySelectorAll('input[name="source"]').forEach((r) =>
    r.addEventListener("change", () => {
      setSource(r.value);
      setError("ingest-error", "");
    })
  );
  $("in-file").addEventListener("change", (e) => chooseFile(e.target.files?.[0]));
  const drop = $("drop");
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (e) => {
      e.preventDefault();
      drop.classList.add("over");
    });
  }
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    chooseFile(e.dataTransfer?.files?.[0]);
  });
  $("form-ingest").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("btn-run").disabled) return;
    setError("ingest-error", "");
    const uploading = document.querySelector('input[name="source"]:checked').value === "upload";
    await withBusy($("btn-run"), uploading ? "Uploading" : "Starting", submitAnalysis).then(
      (jobId) => {
        $("dlg-ingest").close();
        notify("Analyzing your match.", { detail: "You can keep using the film room while it works." });
        pollJob(jobId);
      },
      (err) => setError("ingest-error", err.message)
    );
  });

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape" && !$("editor").hidden) {
      closeEditor();
      return;
    }
    const el = e.target;
    if (el.matches?.("input:not([type=checkbox]), textarea, select")) return;
    if (e.key === " " && el.matches?.("button, a, summary, input, [role=button]")) return;
    const act = {
      " ": togglePlay,
      ArrowLeft: () => seek(state.time - 3),
      ArrowRight: () => seek(state.time + 3),
      "[": () => stepRally(-1),
      "]": () => stepRally(1),
      n: () => openEditor(),
      N: () => openEditor(),
    }[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  });
}

async function start() {
  bindFilm();
  bindContacts();
  bindAnalysis();
  bindChrome();
  bindPlan();
  renderAccess();
  openSession(state.demo);
  const wanted = window.location.hash.slice(1);
  showView(VIEWS.includes(wanted) ? wanted : "film");

  // Arriving from the front page with a link or a wish to upload.
  const params = new URLSearchParams(window.location.search);
  const starting = params.has("analyze") || params.has("upload");
  if (starting) openIngest({ url: params.get("analyze") || "", source: params.has("upload") ? "upload" : "youtube" });
  if (starting || params.has("plan") || params.has("billing")) {
    history.replaceState(null, "", window.location.pathname + window.location.hash);
  }

  try {
    const res = await fetch("/api/config");
    if (res.ok) state.config = await res.json();
  } catch (_) {
    // Without the config the page still works on the sample; the key prompt covers the rest.
  }
  renderAccess();
  state.billingReturn = params.get("billing") === "done";
  if (isHosted() && params.has("plan")) openPlan({ plan: params.get("plan") });
  listenForMatches();
}

document.addEventListener("DOMContentLoaded", start);
