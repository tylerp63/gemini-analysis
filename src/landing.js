import { enrichSessionWithStats, getDemoSession } from "./volleyball";
import { actionLabel, courtSvg, escapeHtml, formatClock, formatHitting, playsFor, resultLabel, statLabel } from "./plays";

const $ = (id) => document.getElementById(id);
const sample = getDemoSession();
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
const TEAMS = ["team_a", "team_b"];
// Open on the first kill, which is also the poster frame.
const HERO_START = 4.6;

const KEY = `<div class="key">
  <span><svg viewBox="0 0 34 14" aria-hidden="true"><path d="M1 7h20" style="stroke-width:3.5"/><path class="solid" d="M32 7 21 2v10z"/></svg>Scored</span>
  <span><svg viewBox="0 0 34 14" aria-hidden="true"><path d="M1 7h21"/><circle cx="27" cy="7" r="4.5"/></svg>Stayed in play</span>
  <span><svg viewBox="0 0 34 14" aria-hidden="true"><path d="M1 7h22" stroke-dasharray="5 5"/><path d="m24 3 8 8m0-8-8 8"/></svg>Error or blocked</span>
</div>`;

/* Hero: the product, running on the sample match */
function initHero() {
  const video = $("hero-video");
  const strip = $("hero-strip");
  const toggle = $("hero-toggle");
  const stage = video.parentElement;
  let shownRally = null;
  let userPaused = false;

  const events = sample.events;
  const contactAt = (t) => events.filter((e) => e.timestamp_seconds <= t + 0.15).pop() || null;

  function drawRally(n) {
    shownRally = n;
    $("hero-rally").textContent = `Rally ${n}`;
    strip.innerHTML = events
      .filter((e) => e.rally_number === n)
      .map(
        (e) => `<li class="${e.team}" data-t="${e.timestamp_seconds}"><button type="button" aria-label="${escapeHtml(
          `Play ${actionLabel(e.action)}, ${resultLabel(e.result)}, ${e.player}`
        )}"><b><i class="dot ${e.team}"></i>${escapeHtml(actionLabel(e.action))}</b><span>${escapeHtml(e.player)}</span></button></li>`
      )
      .join("");
    strip.scrollLeft = 0;
  }

  function sync() {
    const t = video.currentTime;
    const now = contactAt(t);
    const upcoming = events.find((e) => e.timestamp_seconds > t);
    // Between rallies, show the next one as it is about to start.
    const rally = upcoming && upcoming.timestamp_seconds - t < 0.9 ? upcoming.rally_number : now?.rally_number || 1;
    if (rally !== shownRally) drawRally(rally);
    $("hero-a").textContent = now?.score_team_a ?? 0;
    $("hero-b").textContent = now?.score_team_b ?? 0;
    for (const li of strip.children) {
      const at = Number(li.dataset.t);
      const isNow = now && at === now.timestamp_seconds && now.rally_number === rally;
      if (isNow && !li.classList.contains("now") && strip.scrollWidth > strip.clientWidth) {
        strip.scrollTo({ left: li.offsetLeft - strip.offsetLeft - 40, behavior: calm.matches ? "auto" : "smooth" });
      }
      li.classList.toggle("now", Boolean(isNow));
      li.classList.toggle("past", at < t && !isNow);
    }
  }

  const setToggle = () => {
    toggle.classList.toggle("paused", video.paused);
    toggle.setAttribute("aria-label", video.paused ? "Play film" : "Pause film");
  };
  video.addEventListener("timeupdate", sync);
  video.addEventListener("seeked", sync);
  video.addEventListener("play", setToggle);
  video.addEventListener("pause", setToggle);
  toggle.addEventListener("click", () => {
    userPaused = !video.paused;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  });
  strip.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    show("film");
    video.currentTime = Number(li.dataset.t);
    userPaused = false;
    video.play().catch(() => {});
  });

  const players = (team) => sample.player_stats.filter((p) => p.team === team);
  const cells = (l, points) =>
    [points, l.kills, l.attack_errors, l.attack_attempts, formatHitting(l.hitting_pct, l.attack_attempts), l.assists, l.aces, l.receptions ? l.pass_rating.toFixed(2) : "–", l.digs, l.stuff_blocks]
      .map((v) => `<td class="num">${v}</td>`)
      .join("");
  $("pane-stats").innerHTML = `<table><thead><tr><th scope="col">Player</th>${[
    ["PTS", "Points"], ["K", "Kills"], ["E", "Attack errors"], ["TA", "Attack attempts"], ["HIT", "Hitting percentage"], ["AST", "Assists"], ["SA", "Aces"], ["PASS", "Pass rating, out of 3"], ["DIG", "Digs"], ["BLK", "Stuff blocks"],
  ].map(([s, l]) => `<th scope="col"><abbr title="${l}" style="text-decoration:none">${s}</abbr></th>`).join("")}</tr></thead><tbody>${TEAMS.map(
    (t) =>
      `<tr class="total"><th scope="row"><i class="dot ${t}"></i> ${escapeHtml(sample[t].name)}</th>${cells(sample[`stats_${t}`], sample[`stats_${t}`].earned_points)}</tr>` +
      players(t).map((p) => `<tr><th scope="row">${escapeHtml(p.player)}</th>${cells(p, p.points_contributed)}</tr>`).join("")
  ).join("")}</tbody></table><p class="num">Sideout: ${TEAMS.map((t) => `${escapeHtml(sample[t].short_code)} ${Math.round(sample[`stats_${t}`].sideout_pct)}%`).join(", ")}</p>`;
  $("pane-map").innerHTML = `<svg class="court" viewBox="0 0 840 420" role="img" aria-label="Every attack in the sample match, by zone">${courtSvg(sample, { skill: "attack", interactive: false })}</svg>${KEY}`;

  const tabs = [...document.querySelectorAll(".views [role=tab]")];
  function show(view) {
    for (const tab of tabs) {
      const on = tab.dataset.view === view;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    $("pane-stats").hidden = view !== "stats";
    $("pane-map").hidden = view !== "map";
    stage.classList.toggle("showing-pane", view !== "film");
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => show(tab.dataset.view));
    tab.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = tabs[(i + step + tabs.length) % tabs.length];
      show(next.dataset.view);
      next.focus();
    });
  });

  // The film plays only while it is on screen.
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) video.pause();
    else if (!userPaused && !calm.matches) video.play().catch(() => {});
  }, { threshold: 0.35 }).observe(video);

  video.currentTime = HERO_START;
  drawRally(1);
  setToggle();
}

/* Press a number, watch its plays */
function initNumbers() {
  const rows = [
    ["kills", "Kills", (s) => s.kills],
    ["hitting_pct", "Hitting percentage", (s) => formatHitting(s.hitting_pct, s.attack_attempts)],
    ["aces", "Aces", (s) => s.aces],
    ["pass_rating", "Pass rating, out of 3", (s) => s.pass_rating.toFixed(2)],
    ["stuff_blocks", "Stuff blocks", (s) => s.stuff_blocks],
    ["sideouts", "Sideout percentage", (s) => `${Math.round(s.sideout_pct)}%`],
  ];
  const body = $("numbers-body");
  body.innerHTML = rows
    .map(
      ([stat, label, read]) => `<tr><th scope="row">${label}</th>${TEAMS.map((team) => {
        const value = read(sample[`stats_${team}`]);
        const count = playsFor(sample, { team, stat }).length;
        return `<td>${
          count
            ? `<button type="button" class="num" aria-pressed="false" data-team="${team}" data-stat="${stat}" aria-label="${escapeHtml(`${sample[team].name}, ${label}: ${value}. Watch ${count} ${count === 1 ? "play" : "plays"}`)}">${value}</button>`
            : `<span class="zero num">${value}</span>`
        }</td>`;
      }).join("")}</tr>`
    )
    .join("");

  const video = $("clip-video");
  const list = $("clip-plays");
  let plays = [];
  let index = 0;
  let stopAt = Infinity;

  function cue(i, play) {
    index = i;
    const ev = plays[i];
    // Playing starts on the approach; at rest, show the contact itself.
    video.currentTime = Math.max(0, ev.timestamp_seconds + (play ? -1 : 0.45));
    stopAt = ev.timestamp_seconds + 1.1;
    [...list.querySelectorAll("button")].forEach((b, n) => (n === i ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
    if (play) video.play().catch(() => {});
  }
  function select(button, play) {
    body.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    const { team, stat } = button.dataset;
    plays = playsFor(sample, { team, stat });
    const name = stat === "hitting_pct" ? "attacks" : statLabel(stat);
    $("clip-title").textContent = `${sample[team].name}, ${plays.length} ${plays.length === 1 ? name.replace(/s( won)?$/, "$1") : name}`;
    list.innerHTML = plays
      .map((e) => `<li><button type="button"><span class="num">${formatClock(e.timestamp_seconds)}</span><span>${escapeHtml(e.player)} ${escapeHtml(actionLabel(e.action).toLowerCase())}, ${escapeHtml(resultLabel(e.result))}</span></button></li>`)
      .join("");
    cue(0, play);
  }
  video.addEventListener("timeupdate", () => {
    if (video.currentTime < stopAt) return;
    stopAt = Infinity;
    if (index + 1 < plays.length) cue(index + 1, true);
    else video.pause();
  });
  body.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) select(b, true);
  });
  list.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) cue([...list.querySelectorAll("button")].indexOf(b), true);
  });
  select(body.querySelector("button"), false);
}

/* Change a call, see the stats follow. Uses the same engine as the film room. */
function initCorrection() {
  const target = sample.events.find((e) => e.rally_number === 7 && e.action === "attack");
  const versions = {
    error: sample,
    kill: enrichSessionWithStats({
      ...sample,
      events: sample.events.map((e) => (e === target ? { ...e, result: "kill", point_winner: "team_b" } : e)),
    }),
  };
  const host = $("effect");
  let last = {};
  function render(which) {
    const s = versions[which];
    const b = s.stats_team_b;
    const p = s.player_stats.find((x) => x.team === "team_b" && x.player === target.player);
    const rows = [
      ["Score after 8 rallies", `${s.stats_team_a.points_won}–${b.points_won}`],
      ["Sierra Ridge kills", b.kills],
      ["Sierra Ridge hitting", formatHitting(b.hitting_pct, b.attack_attempts)],
      [`${target.player} hitting`, formatHitting(p.hitting_pct, p.attack_attempts)],
      ["Sierra Ridge sideout", `${Math.round(b.sideout_pct)}%`],
    ];
    host.innerHTML = rows
      .map(([k, v]) => `<div class="${k in last && last[k] !== v ? "changed" : ""}"><dt>${escapeHtml(k)}</dt><dd class="num">${v}</dd></div>`)
      .join("");
    last = Object.fromEntries(rows);
  }
  document.querySelectorAll('input[name="call"]').forEach((r) => {
    r.checked = r.value === "error";
    r.addEventListener("change", () => render(r.value));
  });
  render("error");
}

/* Link fields: say what is missing next to the field */
function initLinkForms() {
  for (const form of document.querySelectorAll(".link-form")) {
    const input = form.querySelector("input");
    const error = $(input.getAttribute("aria-describedby"));
    const say = (message) => {
      error.textContent = message;
      error.hidden = !message;
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    };
    form.addEventListener("submit", (e) => {
      const url = input.value.trim();
      const ok = /^(https?:\/\/)?([\w-]+\.)*(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(url);
      if (ok) {
        if (!/^https?:/i.test(url)) input.value = `https://${url}`;
        return;
      }
      e.preventDefault();
      say(url ? "That is not a YouTube link. Paste one from youtube.com or youtu.be." : "Paste your match’s YouTube link first.");
      input.focus();
    });
    input.addEventListener("input", () => say(""));
  }
}

initLinkForms();
initHero();
initNumbers();
initCorrection();
