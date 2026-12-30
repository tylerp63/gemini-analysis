// Connects statistics to the contacts behind them, and draws the court.
// The rules here must match computeMatchStatistics in ./volleyball.js; tests/plays.test.js holds them together.

const isKill = (e) => e.action === "attack" && e.result === "kill";
const isAce = (e) => e.action === "serve" && e.result === "ace";
const isStuff = (e) => e.action === "block" && e.result === "stuff_block";
const isAttackError = (e) => e.action === "attack" && (e.result === "error" || e.result === "blocked");

const STATS = {
  points: { label: "points", test: (e) => isKill(e) || isAce(e) || isStuff(e) },
  kills: { label: "kills", test: isKill },
  attack_errors: { label: "attack errors", test: isAttackError },
  attack_attempts: { label: "attacks", test: (e) => e.action === "attack" },
  hitting_pct: { label: "attacks", test: (e) => e.action === "attack" },
  assists: { label: "assists", test: (e) => e.action === "set" && e.result === "assist" },
  aces: { label: "aces", test: isAce },
  service_errors: { label: "service errors", test: (e) => e.action === "serve" && e.result === "error" },
  serve_attempts: { label: "serves", test: (e) => e.action === "serve" },
  receptions: { label: "serve receptions", test: (e) => e.action === "receive" },
  pass_rating: { label: "serve receptions", test: (e) => e.action === "receive" },
  digs: { label: "digs", test: (e) => e.action === "dig" && (e.result === "dig_success" || e.result === "in_play") },
  stuff_blocks: { label: "stuff blocks", test: isStuff },
  block_touches: { label: "block touches", test: (e) => e.action === "block" && e.result === "block_touch" },
  unforced_errors: {
    label: "unforced errors",
    test: (e) => e.result === "error" && ["attack", "serve", "set", "block", "fault", "freeball"].includes(e.action),
  },
};

const lastContactOf = (session, rally) => {
  const own = session.events.filter((e) => e.set_number === rally.set_number && e.rally_number === rally.rally_number);
  return [...own].reverse().find((e) => e.point_winner) || own[own.length - 1];
};

/** Every contact that counts toward a team's or player's stat, in film order. */
function playsFor(session, { team, player = null, stat }) {
  const events = session.events || [];
  if (stat === "points_won") return events.filter((e) => e.point_winner === team);
  if (stat === "sideouts" || stat === "break_points") {
    return (session.rallies || [])
      .filter((r) => r.serving_team && r.point_winner === team)
      .filter((r) => (stat === "sideouts" ? r.serving_team !== team : r.serving_team === team))
      .map((r) => lastContactOf(session, r))
      .filter(Boolean);
  }
  const def = STATS[stat];
  if (!def) return [];
  return events.filter((e) => e.team === team && (!player || String(e.player || "").trim() === player) && def.test(e));
}

function statLabel(stat) {
  if (stat === "points_won") return "points won";
  if (stat === "sideouts") return "sideouts won";
  if (stat === "break_points") return "break points won";
  return STATS[stat]?.label || "plays";
}

const ACTION_LABEL = {
  serve: "Serve",
  receive: "Pass",
  set: "Set",
  attack: "Attack",
  block: "Block",
  dig: "Dig",
  freeball: "Free ball",
  fault: "Fault",
};

const RESULT_LABEL = {
  kill: "kill",
  ace: "ace",
  assist: "assist",
  stuff_block: "stuff",
  block_touch: "touch",
  dig_success: "kept up",
  pass_3: "3 points",
  pass_2: "2 points",
  pass_1: "1 point",
  pass_0: "0 points",
  in_play: "in play",
  blocked: "blocked",
  error: "error",
};

const actionLabel = (a) => ACTION_LABEL[a] || String(a || "Contact");
const resultLabel = (r) => RESULT_LABEL[r] || String(r || "").replace(/_/g, " ");

/** "scores", "error" or "play": what the contact did, independent of which team made it. */
function outcomeOf(ev) {
  if (["kill", "ace", "stuff_block"].includes(ev.result)) return "scores";
  if (["error", "blocked", "pass_0"].includes(ev.result)) return "error";
  return "play";
}

function formatHitting(value, attempts) {
  if (!attempts) return "–";
  const n = Number(value) || 0;
  const fixed = Math.abs(n).toFixed(3);
  return (n < 0 ? "−" : "") + (fixed.startsWith("0.") ? fixed.slice(1) : fixed);
}

function formatClock(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const pad = (n) => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600);
  const tail = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return h > 0 ? `${pad(h)}:${tail}` : tail;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Court, seen from above with team A on the left and the net in the middle.
// Each zone is numbered from its own team's view of the net, so the two sides mirror.
const COURT = { x: 60, y: 30, w: 720, h: 360 };
const COL = { back: 90, front: 300 };
const ROW = { top: 60, mid: 180, bottom: 300 };
const ZONES = {
  team_a: {
    4: [COL.front, ROW.top], 3: [COL.front, ROW.mid], 2: [COL.front, ROW.bottom],
    5: [COL.back, ROW.top], 6: [COL.back, ROW.mid], 1: [COL.back, ROW.bottom],
  },
  team_b: {
    2: [COURT.w - COL.front, ROW.top], 3: [COURT.w - COL.front, ROW.mid], 4: [COURT.w - COL.front, ROW.bottom],
    1: [COURT.w - COL.back, ROW.top], 6: [COURT.w - COL.back, ROW.mid], 5: [COURT.w - COL.back, ROW.bottom],
  },
};

/** Attacks and serves that have both zones, ready to draw. skill: "attack" | "serve" | "all". */
function shotsFor(session, { team = "all", skill = "attack", player = "", set = 0, outcome = "" } = {}) {
  const seen = new Map();
  return (session.events || [])
    .filter((e) => (skill === "all" ? ["attack", "serve"].includes(e.action) : e.action === skill))
    .filter((e) => (team === "all" || e.team === team) && e.zone_from && e.zone_to)
    .filter((e) => (!player || e.player === player) && (!set || e.set_number === set) && (!outcome || outcomeOf(e) === outcome))
    .map((e) => {
      const other = e.team === "team_a" ? "team_b" : "team_a";
      const [fx, fy] = ZONES[e.team][e.zone_from];
      const [tx, ty] = ZONES[other][e.zone_to];
      const dir = e.team === "team_a" ? 1 : -1;
      // Fan out shots that share a path so none of them hides another.
      const key = `${e.team}${e.action}${e.zone_from}${e.zone_to}`;
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      const off = (n % 2 ? -1 : 1) * Math.ceil(n / 2) * 9;
      const nudge = e.team === "team_a" ? -12 : 12;
      const x1 = e.action === "serve" ? (dir === 1 ? -26 : COURT.w + 26) : fx;
      return { ev: e, outcome: outcomeOf(e), x1: COURT.x + x1, y1: COURT.y + fy + nudge + off, x2: COURT.x + tx, y2: COURT.y + ty + nudge + off * 0.8 };
    });
}

// Past this many shots, single lines stop being readable.
const ROUTE_THRESHOLD = 30;

/** Shots grouped by team, start zone and end zone, busiest first. */
function routesFor(session, opts) {
  const routes = new Map();
  for (const s of shotsFor(session, opts)) {
    const { team, action, zone_from: from, zone_to: to } = s.ev;
    const key = `${team}-${action}-${from}-${to}`;
    const r = routes.get(key) || { key, team, action, from, to, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, plays: [], scores: 0, play: 0, error: 0 };
    r.plays.push(s.ev);
    r[s.outcome] += 1;
    routes.set(key, r);
  }
  return [...routes.values()].sort((a, b) => b.plays.length - a.plays.length);
}

function routesSvg(session, opts, code) {
  const routes = routesFor(session, opts);
  const most = routes[0]?.plays.length || 1;
  const words = (r) =>
    `${code[r.team]} ${r.action === "serve" ? "serves" : "attacks"} from zone ${r.from} to zone ${r.to}: ${r.plays.length}, ${r.scores} scored, ${r.error} ${r.error === 1 ? "error" : "errors"}`;
  const lines = routes
    .map((r) => {
      const share = r.plays.length / most;
      let end = "";
      if (opts.outcome === "scores") {
        const len = Math.hypot(r.x2 - r.x1, r.y2 - r.y1) || 1;
        const ux = (r.x2 - r.x1) / len;
        const uy = (r.y2 - r.y1) / len;
        end = `<path class="tip" d="M${r.x2 + ux * 9} ${r.y2 + uy * 9}L${r.x2 - ux * 9 - uy * 10} ${r.y2 - uy * 9 + ux * 10}L${r.x2 - ux * 9 + uy * 10} ${r.y2 - uy * 9 - ux * 10}Z"/>`;
      } else if (opts.outcome === "play") {
        end = `<circle class="ring" cx="${r.x2}" cy="${r.y2}" r="6"/>`;
      } else if (opts.outcome === "error") {
        end = `<path class="cross" d="M${r.x2 - 7} ${r.y2 - 7}l14 14m0 -14l-14 14"/>`;
      }
      return `<g class="route ${r.team} ${opts.outcome || ""}" data-route="${r.key}" tabindex="0" role="button" aria-label="${escapeHtml(`Watch ${words(r)}`)}"><title>${escapeHtml(words(r))}</title>
        <line class="hit" x1="${r.x1}" y1="${r.y1}" x2="${r.x2}" y2="${r.y2}"/>
        <line class="path" x1="${r.x1}" y1="${r.y1}" x2="${r.x2}" y2="${r.y2}" stroke-width="${(1.5 + 12 * share).toFixed(1)}" opacity="${(0.18 + 0.62 * share * share).toFixed(2)}"/>${end}</g>`;
    })
    .reverse()
    .join("");
  const placed = [];
  const badges = routes
    .slice(0, 5)
    .map((r) => {
      // Slide along the line to the first spot no other count has taken.
      const spots = [0.8, 0.66, 0.9, 0.72, 0.58, 0.3].map((k) => [r.x1 + (r.x2 - r.x1) * k, r.y1 + (r.y2 - r.y1) * k]);
      const [bx, by] = spots.find(([px, py]) => placed.every(([qx, qy]) => Math.hypot(px - qx, py - qy) > 40)) || spots[0];
      placed.push([bx, by]);
      return `<g class="count"><circle cx="${bx}" cy="${by}" r="13"/><text x="${bx}" y="${by + 5}">${r.plays.length}</text></g>`;
    })
    .join("");
  return lines + badges;
}

function courtSvg(session, opts = {}) {
  const { interactive = true, activeId = null } = opts;
  const { x, y, w, h } = COURT;
  const code = { team_a: session.team_a.short_code, team_b: session.team_b.short_code };
  const labels = Object.entries(ZONES)
    .flatMap(([, zones]) => Object.entries(zones))
    .map(([z, [zx, zy]]) => {
      // Tucked into each zone's outer corner, clear of where shots start and land.
      const left = zx < w / 2;
      const edge = left ? (zx === COL.back ? 0 : 240) : zx === w - COL.back ? w : w - 240;
      return `<text class="zone" x="${x + edge + (left ? 18 : -18)}" y="${y + zy - 34}">${z}</text>`;
    })
    .join("");

  const drawn = shotsFor(session, opts);
  const shots = drawn.length > ROUTE_THRESHOLD ? routesSvg(session, opts, code) : drawn
    .map((s) => {
      const { ev, outcome } = s;
      const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1;
      const ux = (s.x2 - s.x1) / len;
      const uy = (s.y2 - s.y1) / len;
      const stop = outcome === "play" ? 6 : outcome === "scores" ? 9 : 0;
      const ex = s.x2 - ux * stop;
      const ey = s.y2 - uy * stop;
      let end = "";
      if (outcome === "scores") {
        const bx = s.x2 - ux * 15;
        const by = s.y2 - uy * 15;
        end = `<path class="tip" d="M${s.x2} ${s.y2}L${bx - uy * 7.5} ${by + ux * 7.5}L${bx + uy * 7.5} ${by - ux * 7.5}Z"/>`;
      } else if (outcome === "play") {
        end = `<circle class="ring" cx="${s.x2}" cy="${s.y2}" r="5.5"/>`;
      } else {
        end = `<path class="cross" d="M${s.x2 - 6} ${s.y2 - 6}l12 12m0 -12l-12 12"/>`;
      }
      const name = `${ev.timestamp}, ${code[ev.team]}${ev.player ? ` ${ev.player}` : ""}, ${actionLabel(ev.action).toLowerCase()} from zone ${ev.zone_from} to zone ${ev.zone_to}, ${resultLabel(ev.result)}`;
      const attrs = interactive ? `tabindex="0" role="button" aria-label="Play ${escapeHtml(name)}"` : "";
      return `<g class="shot ${ev.team} ${outcome}${ev.id === activeId ? " is-active" : ""}" data-id="${escapeHtml(ev.id)}" ${attrs}>
        <title>${escapeHtml(name)}</title>
        <line class="hit" x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}"/>
        <line class="path" x1="${s.x1}" y1="${s.y1}" x2="${ex}" y2="${ey}"/>
        <circle class="start" cx="${s.x1}" cy="${s.y1}" r="4.5"/>${end}
      </g>`;
    })
    .join("");

  return `
    <rect class="free" x="0" y="0" width="840" height="420" rx="8"/>
    <rect class="floor" x="${x}" y="${y}" width="${w}" height="${h}"/>
    <rect class="front" x="${x + 240}" y="${y}" width="240" height="${h}"/>
    <path class="lines" d="M${x} ${y}h${w}v${h}h${-w}zM${x + 240} ${y}v${h}M${x + 480} ${y}v${h}"/>
    <path class="net" d="M${x + w / 2} ${y - 14}v${h + 28}"/>
    <text class="side" x="${x + 6}" y="${y - 10}">${escapeHtml(code.team_a)}</text>
    <text class="side end" x="${x + w - 6}" y="${y - 10}">${escapeHtml(code.team_b)}</text>
    ${shots}${labels}`;
}

module.exports = {
  STATS,
  playsFor,
  statLabel,
  actionLabel,
  resultLabel,
  outcomeOf,
  formatHitting,
  formatClock,
  escapeHtml,
  shotsFor,
  routesFor,
  ROUTE_THRESHOLD,
  courtSvg,
};
