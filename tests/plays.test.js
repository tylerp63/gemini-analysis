const test = require("node:test");
const assert = require("node:assert/strict");
const { getDemoSession, enrichSessionWithStats } = require("../src/volleyball");
const { playsFor, formatHitting, shotsFor, routesFor, ROUTE_THRESHOLD, courtSvg, outcomeOf } = require("../src/plays");

const FIELD = { points: ["earned_points", "points_contributed"] };
const COUNTS = [
  "points", "kills", "attack_errors", "attack_attempts", "assists", "aces", "service_errors",
  "serve_attempts", "receptions", "digs", "stuff_blocks", "block_touches",
];

// A deterministic match with every action and result combination, not only the tidy sample.
function mixedSession() {
  const base = getDemoSession();
  const actions = ["serve", "receive", "set", "attack", "block", "dig", "freeball", "fault"];
  const results = ["kill", "ace", "assist", "stuff_block", "block_touch", "dig_success", "pass_3", "pass_2", "pass_1", "pass_0", "in_play", "blocked", "error"];
  const events = [];
  let i = 0;
  for (const action of actions) for (const result of results) for (const team of ["team_a", "team_b"]) {
    i += 1;
    events.push({ id: `x${i}`, set_number: 1 + (i % 3), rally_number: 1 + (i % 40), timestamp_seconds: i, team, player: i % 5 ? ` #${i % 4} ` : null, action, result, zone_from: 1 + (i % 6), zone_to: 1 + ((i * 5) % 6), description: "x" });
  }
  return enrichSessionWithStats({ ...base, events });
}

for (const [name, session] of [["sample", getDemoSession()], ["mixed", mixedSession()]]) {
  test(`${name}: plays behind each team stat match the stat`, () => {
    for (const team of ["team_a", "team_b"]) {
      const line = session[`stats_${team}`];
      for (const stat of COUNTS) {
        assert.equal(playsFor(session, { team, stat }).length, line[FIELD[stat]?.[0] || stat], `${team} ${stat}`);
      }
      assert.equal(playsFor(session, { team, stat: "points_won" }).length, line.points_won);
      assert.equal(playsFor(session, { team, stat: "unforced_errors" }).length, line.unforced_errors_committed);
      assert.equal(playsFor(session, { team, stat: "sideouts" }).length, line.sideouts_won);
      assert.equal(playsFor(session, { team, stat: "break_points" }).length, line.break_points_won);
    }
  });

  test(`${name}: plays behind each player stat match the stat`, () => {
    for (const p of session.player_stats) {
      for (const stat of COUNTS) {
        assert.equal(playsFor(session, { team: p.team, player: p.player, stat }).length, p[FIELD[stat]?.[1] || stat], `${p.player} ${stat}`);
      }
    }
  });
}

test("hitting percentage reads the way coaches write it", () => {
  assert.equal(formatHitting(0.667, 3), ".667");
  assert.equal(formatHitting(-0.25, 4), "−.250");
  assert.equal(formatHitting(1, 1), "1.000");
  assert.equal(formatHitting(0, 0), "–");
});

test("court draws one shot per zoned attack and escapes names", () => {
  const s = getDemoSession();
  assert.equal(shotsFor(s, { skill: "attack" }).length, 7);
  s.events[3].player = '"><script>';
  assert.ok(!courtSvg(s).includes("<script>"));
  assert.equal(outcomeOf({ result: "blocked" }), "error");
});

test("a busy court groups shots into routes without losing any", () => {
  const demo = getDemoSession();
  const events = Array.from({ length: 6 }, (_, i) =>
    demo.events.map((e) => ({ ...e, id: `${e.id}-${i}`, set_number: 1 + (i % 2), timestamp_seconds: e.timestamp_seconds + i * 60 }))
  ).flat();
  const s = { ...demo, events };
  const shots = shotsFor(s, { skill: "attack" });
  assert.ok(shots.length > ROUTE_THRESHOLD);
  const routes = routesFor(s, { skill: "attack" });
  assert.equal(routes.reduce((n, r) => n + r.plays.length, 0), shots.length);
  for (const r of routes) assert.equal(r.scores + r.play + r.error, r.plays.length);
  assert.equal(shotsFor(s, { skill: "attack", set: 1 }).length, shots.length / 2);
  assert.ok(shotsFor(s, { skill: "attack", team: "team_a", player: "#7 OPP" }).every((x) => x.ev.player === "#7 OPP"));
  assert.match(courtSvg(s, { skill: "attack" }), /class="route /);
  assert.doesNotMatch(courtSvg(demo, { skill: "attack" }), /class="route /);
});
