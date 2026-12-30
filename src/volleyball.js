// Shared NCAA / FIVB Deterministic Volleyball Statistics Engine & Match Serializer

const PASS_WEIGHTS = {
  pass_3: 3.0,
  pass_2: 2.0,
  pass_1: 1.0,
  pass_0: 0.0,
  error: 0.0,
};

function parseTimestampToSeconds(ts) {
  if (typeof ts === "number" && Number.isFinite(ts)) {
    return Math.max(0, ts);
  }
  const cleaned = String(ts ?? "").trim();
  if (!cleaned) return 0;
  if (/^\d+(\.\d+)?s?$/.test(cleaned)) {
    return Math.max(0, parseFloat(cleaned.replace(/s$/, "")));
  }
  const parts = cleaned.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) {
    return Math.max(0, parts[0] * 60 + parts[1]);
  }
  if (parts.length === 3) {
    return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  return 0;
}

function formatSecondsToTimestamp(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function normalizeAndScoreEvents(rawEvents) {
  const ordered = [...(rawEvents || [])].sort((a, b) => {
    const setDiff = (Number(a.set_number) || 1) - (Number(b.set_number) || 1);
    if (setDiff !== 0) return setDiff;
    const secA = a.timestamp_seconds > 0 ? a.timestamp_seconds : parseTimestampToSeconds(a.timestamp);
    const secB = b.timestamp_seconds > 0 ? b.timestamp_seconds : parseTimestampToSeconds(b.timestamp);
    if (secA !== secB) return secA - secB;
    return (Number(a.rally_number) || 1) - (Number(b.rally_number) || 1);
  });

  let currentSet = null;
  let scoreA = 0;
  let scoreB = 0;

  return ordered.map((ev, idx) => {
    const setNum = Math.max(1, Number(ev.set_number) || 1);
    const rallyNum = Math.max(1, Number(ev.rally_number) || 1);
    if (currentSet !== setNum) {
      currentSet = setNum;
      scoreA = 0;
      scoreB = 0;
    }

    const sec =
      typeof ev.timestamp_seconds === "number" && ev.timestamp_seconds > 0
        ? ev.timestamp_seconds
        : parseTimestampToSeconds(ev.timestamp);
    const tsStr =
      ev.timestamp && String(ev.timestamp).includes(":")
        ? String(ev.timestamp).trim()
        : formatSecondsToTimestamp(sec);

    const team = ev.team === "team_b" ? "team_b" : "team_a";
    let pointWinner = ev.point_winner === "team_a" || ev.point_winner === "team_b" ? ev.point_winner : null;

    if (!pointWinner) {
      const opp = team === "team_a" ? "team_b" : "team_a";
      if (["kill", "ace", "stuff_block"].includes(ev.result)) {
        pointWinner = team;
      } else if (ev.result === "error") {
        pointWinner = opp;
      }
    }

    if (pointWinner === "team_a") scoreA += 1;
    if (pointWinner === "team_b") scoreB += 1;

    const zFrom = Number(ev.zone_from);
    const zTo = Number(ev.zone_to);

    return {
      id: ev.id || `ev-${String(idx + 1).padStart(4, "0")}`,
      rally_number: rallyNum,
      set_number: setNum,
      timestamp: tsStr,
      timestamp_seconds: Math.round(sec * 100) / 100,
      team,
      player: ev.player ? String(ev.player).trim() : null,
      action: ev.action || "attack",
      result: ev.result || "in_play",
      point_winner: pointWinner,
      score_team_a: scoreA,
      score_team_b: scoreB,
      zone_from: zFrom >= 1 && zFrom <= 6 ? zFrom : null,
      zone_to: zTo >= 1 && zTo <= 6 ? zTo : null,
      description: String(ev.description || "Volleyball contact").trim(),
      confidence: typeof ev.confidence === "number" ? Math.min(1, Math.max(0, ev.confidence)) : 0.9,
    };
  });
}

function createEmptyTeamStats(teamId) {
  return {
    team_id: teamId,
    points_won: 0,
    earned_points: 0,
    unforced_errors_committed: 0,
    kills: 0,
    attack_errors: 0,
    blocked_attacks: 0,
    attack_attempts: 0,
    hitting_pct: 0,
    kill_pct: 0,
    aces: 0,
    service_errors: 0,
    serve_attempts: 0,
    ace_pct: 0,
    serve_in_pct: 0,
    receptions: 0,
    pass_3_count: 0,
    pass_2_count: 0,
    pass_1_count: 0,
    pass_0_count: 0,
    pass_rating: 0,
    assists: 0,
    stuff_blocks: 0,
    block_touches: 0,
    digs: 0,
    sideout_opportunities: 0,
    sideouts_won: 0,
    sideout_pct: 0,
    first_ball_sideouts: 0,
    break_points_won: 0,
    break_point_pct: 0,
    longest_run: 0,
    zone_attack_distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    zone_target_distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
  };
}

function buildRallySummaries(events) {
  const groups = new Map();
  for (const ev of events) {
    const key = `${ev.set_number}:${ev.rally_number}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ev);
  }

  const rallies = [];
  const sortedKeys = [...groups.keys()].sort((a, b) => {
    const [sa, ra] = a.split(":").map(Number);
    const [sb, rb] = b.split(":").map(Number);
    return sa !== sb ? sa - sb : ra - rb;
  });

  for (const key of sortedKeys) {
    const group = groups.get(key);
    const first = group[0];
    const last = group[group.length - 1];
    const serveEv = group.find((e) => e.action === "serve");
    const terminalEv = [...group].reverse().find((e) => e.point_winner !== null) || last;
    const servingTeam = serveEv ? serveEv.team : null;
    const pointWinner = terminalEv.point_winner || null;

    rallies.push({
      rally_number: first.rally_number,
      set_number: first.set_number,
      start_timestamp: first.timestamp,
      start_seconds: first.timestamp_seconds,
      end_seconds: last.timestamp_seconds,
      serving_team: servingTeam,
      point_winner: pointWinner,
      is_sideout: Boolean(servingTeam && pointWinner && servingTeam !== pointWinner),
      touch_count: group.length,
      score_team_a: last.score_team_a,
      score_team_b: last.score_team_b,
      terminal_play: terminalEv.description,
    });
  }
  return rallies;
}

function computeMatchStatistics(rawEvents) {
  const events = normalizeAndScoreEvents(rawEvents);
  const rallies = buildRallySummaries(events);

  const teamStats = {
    team_a: createEmptyTeamStats("team_a"),
    team_b: createEmptyTeamStats("team_b"),
  };
  const passWeightedSum = { team_a: 0, team_b: 0 };

  const playerMap = new Map();
  const playerPassSum = new Map();

  function getPlayerLine(team, rawPlayer) {
    if (!rawPlayer) return null;
    const clean = String(rawPlayer).trim();
    if (!clean || ["unknown", "n/a", "team", "null"].includes(clean.toLowerCase())) {
      return null;
    }
    const key = `${team}::${clean}`;
    if (!playerMap.has(key)) {
      playerMap.set(key, {
        player: clean,
        team,
        kills: 0,
        attack_errors: 0,
        attack_attempts: 0,
        hitting_pct: 0,
        aces: 0,
        service_errors: 0,
        serve_attempts: 0,
        assists: 0,
        stuff_blocks: 0,
        block_touches: 0,
        digs: 0,
        receptions: 0,
        pass_rating: 0,
        points_contributed: 0,
      });
      playerPassSum.set(key, 0);
    }
    return { key, line: playerMap.get(key) };
  }

  for (const ev of events) {
    const ts = teamStats[ev.team];
    const pEntry = getPlayerLine(ev.team, ev.player);

    if (ev.point_winner === "team_a" || ev.point_winner === "team_b") {
      teamStats[ev.point_winner].points_won += 1;
    }

    if (ev.action === "attack") {
      ts.attack_attempts += 1;
      if (ev.zone_from) ts.zone_attack_distribution[ev.zone_from] += 1;
      if (ev.zone_to) ts.zone_target_distribution[ev.zone_to] += 1;
      if (pEntry) pEntry.line.attack_attempts += 1;

      if (ev.result === "kill") {
        ts.kills += 1;
        ts.earned_points += 1;
        if (pEntry) {
          pEntry.line.kills += 1;
          pEntry.line.points_contributed += 1;
        }
      } else if (ev.result === "blocked") {
        ts.blocked_attacks += 1;
        ts.attack_errors += 1;
        if (pEntry) pEntry.line.attack_errors += 1;
      } else if (ev.result === "error") {
        ts.attack_errors += 1;
        ts.unforced_errors_committed += 1;
        if (pEntry) pEntry.line.attack_errors += 1;
      }
    } else if (ev.action === "serve") {
      ts.serve_attempts += 1;
      if (ev.zone_to) ts.zone_target_distribution[ev.zone_to] += 1;
      if (pEntry) pEntry.line.serve_attempts += 1;

      if (ev.result === "ace") {
        ts.aces += 1;
        ts.earned_points += 1;
        if (pEntry) {
          pEntry.line.aces += 1;
          pEntry.line.points_contributed += 1;
        }
      } else if (ev.result === "error") {
        ts.service_errors += 1;
        ts.unforced_errors_committed += 1;
        if (pEntry) pEntry.line.service_errors += 1;
      }
    } else if (ev.action === "receive") {
      ts.receptions += 1;
      const weight = ev.result in PASS_WEIGHTS ? PASS_WEIGHTS[ev.result] : 1.0;
      passWeightedSum[ev.team] += weight;
      if (ev.result === "pass_3") ts.pass_3_count += 1;
      else if (ev.result === "pass_2") ts.pass_2_count += 1;
      else if (ev.result === "pass_1") ts.pass_1_count += 1;
      else ts.pass_0_count += 1;

      if (pEntry) {
        pEntry.line.receptions += 1;
        playerPassSum.set(pEntry.key, playerPassSum.get(pEntry.key) + weight);
      }
    } else if (ev.action === "set") {
      if (ev.result === "assist") {
        ts.assists += 1;
        if (pEntry) pEntry.line.assists += 1;
      } else if (ev.result === "error") {
        ts.unforced_errors_committed += 1;
      }
    } else if (ev.action === "block") {
      if (ev.result === "stuff_block") {
        ts.stuff_blocks += 1;
        ts.earned_points += 1;
        if (pEntry) {
          pEntry.line.stuff_blocks += 1;
          pEntry.line.points_contributed += 1;
        }
      } else if (ev.result === "block_touch") {
        ts.block_touches += 1;
        if (pEntry) pEntry.line.block_touches += 1;
      } else if (ev.result === "error") {
        ts.unforced_errors_committed += 1;
      }
    } else if (ev.action === "dig") {
      if (ev.result === "dig_success" || ev.result === "in_play") {
        ts.digs += 1;
        if (pEntry) pEntry.line.digs += 1;
      }
    } else if ((ev.action === "fault" || ev.action === "freeball") && ev.result === "error") {
      ts.unforced_errors_committed += 1;
    }
  }

  // Sideout %, First-ball sideout, Break point %, Longest run
  const rallyEventsMap = new Map();
  for (const ev of events) {
    const key = `${ev.set_number}:${ev.rally_number}`;
    if (!rallyEventsMap.has(key)) rallyEventsMap.set(key, []);
    rallyEventsMap.get(key).push(ev);
  }

  let streakTeam = null;
  let streakLen = 0;
  const longestRun = { team_a: 0, team_b: 0 };

  for (const rally of rallies) {
    const winner = rally.point_winner;
    const server = rally.serving_team;
    if (winner === "team_a" || winner === "team_b") {
      if (winner === streakTeam) {
        streakLen += 1;
      } else {
        streakTeam = winner;
        streakLen = 1;
      }
      longestRun[winner] = Math.max(longestRun[winner], streakLen);
    }

    if ((server === "team_a" || server === "team_b") && (winner === "team_a" || winner === "team_b")) {
      const receiver = server === "team_a" ? "team_b" : "team_a";
      teamStats[receiver].sideout_opportunities += 1;
      if (winner === receiver) {
        teamStats[receiver].sideouts_won += 1;
        const rEvents = rallyEventsMap.get(`${rally.set_number}:${rally.rally_number}`) || [];
        const recAttacks = rEvents.filter((e) => e.team === receiver && e.action === "attack");
        if (recAttacks.length === 1 && recAttacks[0].result === "kill") {
          teamStats[receiver].first_ball_sideouts += 1;
        }
      } else if (winner === server) {
        teamStats[server].break_points_won += 1;
      }
    }
  }

  for (const tid of ["team_a", "team_b"]) {
    const ts = teamStats[tid];
    ts.longest_run = longestRun[tid];
    if (ts.attack_attempts > 0) {
      ts.hitting_pct = Math.round(((ts.kills - ts.attack_errors) / ts.attack_attempts) * 1000) / 1000;
      ts.kill_pct = Math.round((ts.kills / ts.attack_attempts) * 1000) / 10;
    }
    if (ts.serve_attempts > 0) {
      ts.ace_pct = Math.round((ts.aces / ts.serve_attempts) * 1000) / 10;
      ts.serve_in_pct = Math.round(((ts.serve_attempts - ts.service_errors) / ts.serve_attempts) * 1000) / 10;
      ts.break_point_pct = Math.round((ts.break_points_won / ts.serve_attempts) * 1000) / 10;
    }
    if (ts.receptions > 0) {
      ts.pass_rating = Math.round((passWeightedSum[tid] / ts.receptions) * 100) / 100;
    }
    if (ts.sideout_opportunities > 0) {
      ts.sideout_pct = Math.round((ts.sideouts_won / ts.sideout_opportunities) * 1000) / 10;
    }
  }

  const playerStats = [];
  for (const [key, line] of playerMap.entries()) {
    if (line.attack_attempts > 0) {
      line.hitting_pct = Math.round(((line.kills - line.attack_errors) / line.attack_attempts) * 1000) / 1000;
    }
    if (line.receptions > 0) {
      line.pass_rating = Math.round((playerPassSum.get(key) / line.receptions) * 100) / 100;
    }
    playerStats.push(line);
  }

  playerStats.sort((a, b) => {
    if (a.team !== b.team) return a.team === "team_a" ? -1 : 1;
    if (b.points_contributed !== a.points_contributed) return b.points_contributed - a.points_contributed;
    if (b.digs !== a.digs) return b.digs - a.digs;
    if (b.assists !== a.assists) return b.assists - a.assists;
    return a.player.localeCompare(b.player);
  });

  return {
    events,
    rallies,
    stats_team_a: teamStats.team_a,
    stats_team_b: teamStats.team_b,
    player_stats: playerStats,
  };
}

function enrichSessionWithStats(session) {
  const computed = computeMatchStatistics(session.events || []);
  return {
    ...session,
    ...computed,
  };
}

function sessionToFirestoreFields(session, ownerId, ownerName) {
  const enriched = enrichSessionWithStats(session);
  const payloadObj = {
    events: enriched.events,
    rallies: enriched.rallies,
    stats_team_a: enriched.stats_team_a,
    stats_team_b: enriched.stats_team_b,
    player_stats: enriched.player_stats,
    tactical_summary: enriched.tactical_summary,
    thought_summary: enriched.thought_summary || null,
    token_usage: enriched.token_usage || {},
    clip_start_seconds: enriched.clip_start_seconds ?? null,
    clip_end_seconds: enriched.clip_end_seconds ?? null,
  };

  let matchPayloadJson = JSON.stringify(payloadObj);
  if (matchPayloadJson.length > 440000) {
    // Trim thought_summary if massive so document stays well below 450KB limit
    payloadObj.thought_summary = (payloadObj.thought_summary || "").slice(0, 4000);
    matchPayloadJson = JSON.stringify(payloadObj);
  }

  return {
    ownerId: String(ownerId).slice(0, 128),
    ownerName: String(ownerName || "Coach").slice(0, 120),
    title: String(enriched.title || "Volleyball Match").slice(0, 200),
    sourceType: ["youtube", "upload", "demo"].includes(enriched.source_type) ? enriched.source_type : "youtube",
    sourceUrl: String(enriched.source_url || "/static/demo_match.mp4").slice(0, 2048),
    youtubeVideoId: String(enriched.youtube_video_id || "").slice(0, 32),
    modelUsed: String(enriched.model_used || "gemini-4-neon").slice(0, 64),
    thinkingLevel: ["low", "medium", "high", "xhigh"].includes(enriched.thinking_level)
      ? enriched.thinking_level
      : "high",
    fpsSampled: Math.min(10, Math.max(0.2, Number(enriched.fps_sampled) || 1)),
    teamAName: String(enriched.team_a?.name || "Team A").slice(0, 100),
    teamACode: String(enriched.team_a?.short_code || "TMA").slice(0, 8).toUpperCase(),
    teamAJersey: String(enriched.team_a?.jersey_color || "Home").slice(0, 80),
    teamASide: String(enriched.team_a?.initial_court_side || "near").slice(0, 24),
    teamBName: String(enriched.team_b?.name || "Team B").slice(0, 100),
    teamBCode: String(enriched.team_b?.short_code || "TMB").slice(0, 8).toUpperCase(),
    teamBJersey: String(enriched.team_b?.jersey_color || "Away").slice(0, 80),
    teamBSide: String(enriched.team_b?.initial_court_side || "far").slice(0, 24),
    tacticalHeadline: String(enriched.tactical_summary?.headline || "Match Film Breakdown").slice(0, 600),
    matchPayloadJson,
    eventCount: Math.min(5000, Math.max(0, enriched.events.length)),
    rallyCount: Math.min(1000, Math.max(0, enriched.rallies.length)),
    scoreTeamA: Math.min(200, Math.max(0, enriched.stats_team_a?.points_won || 0)),
    scoreTeamB: Math.min(200, Math.max(0, enriched.stats_team_b?.points_won || 0)),
  };
}

function firestoreDocToSession(docId, data) {
  let parsed = {};
  try {
    parsed = JSON.parse(data.matchPayloadJson || "{}");
  } catch (_) {
    parsed = {};
  }
  const session = {
    session_id: docId,
    owner_id: data.ownerId,
    title: data.title,
    source_type: data.sourceType,
    source_url: data.sourceUrl,
    youtube_video_id: data.youtubeVideoId || null,
    model_used: data.modelUsed || "gemini-4-neon",
    thinking_level: data.thinkingLevel || "high",
    fps_sampled: data.fpsSampled || 1,
    clip_start_seconds: parsed.clip_start_seconds ?? null,
    clip_end_seconds: parsed.clip_end_seconds ?? null,
    thought_summary: parsed.thought_summary || null,
    token_usage: parsed.token_usage || {},
    team_a: {
      id: "team_a",
      name: data.teamAName || "Team A",
      short_code: data.teamACode || "TMA",
      jersey_color: data.teamAJersey || "Home",
      initial_court_side: data.teamASide || "near",
    },
    team_b: {
      id: "team_b",
      name: data.teamBName || "Team B",
      short_code: data.teamBCode || "TMB",
      jersey_color: data.teamBJersey || "Away",
      initial_court_side: data.teamBSide || "far",
    },
    tactical_summary: parsed.tactical_summary || {
      headline: data.tacticalHeadline || "",
      team_a_strengths: [],
      team_b_strengths: [],
      key_adjustments: [],
      match_notes: "",
    },
    events: parsed.events || [],
  };
  return enrichSessionWithStats(session);
}

function getDemoSession() {
  const rawEvents = [
    { id: "demo-01", rally_number: 1, set_number: 1, timestamp: "00:01", timestamp_seconds: 1.0, team: "team_a", player: "#9 S", action: "serve", result: "in_play", zone_from: 1, zone_to: 5, description: "Jump float serve from Zone 1 targets left-back seam" },
    { id: "demo-02", rally_number: 1, set_number: 1, timestamp: "00:02", timestamp_seconds: 2.2, team: "team_b", player: "#3 L", action: "receive", result: "pass_3", zone_from: 5, zone_to: 3, description: "3-point dime pass by libero #3 right to target" },
    { id: "demo-03", rally_number: 1, set_number: 1, timestamp: "00:03", timestamp_seconds: 3.3, team: "team_b", player: "#11 S", action: "set", result: "assist", zone_from: 3, zone_to: 3, description: "Quick 31-tempo set to middle blocker in front of setter" },
    { id: "demo-04", rally_number: 1, set_number: 1, timestamp: "00:04", timestamp_seconds: 4.3, team: "team_b", player: "#15 MB", action: "attack", result: "kill", point_winner: "team_b", zone_from: 3, zone_to: 1, description: "Sharp 31 quick kill into deep Zone 1 corner before block closes" },

    { id: "demo-05", rally_number: 2, set_number: 1, timestamp: "00:06", timestamp_seconds: 6.2, team: "team_b", player: "#8 OH", action: "serve", result: "in_play", zone_from: 1, zone_to: 6, description: "Topspin jump serve driven heavy into middle back" },
    { id: "demo-06", rally_number: 2, set_number: 1, timestamp: "00:07", timestamp_seconds: 7.4, team: "team_a", player: "#2 L", action: "receive", result: "pass_2", zone_from: 6, zone_to: 2, description: "Controlled 2-point platform pass slightly right of center" },
    { id: "demo-07", rally_number: 2, set_number: 1, timestamp: "00:08", timestamp_seconds: 8.5, team: "team_a", player: "#9 S", action: "set", result: "in_play", zone_from: 2, zone_to: 4, description: "High tempo outside set to left pin Zone 4" },
    { id: "demo-08", rally_number: 2, set_number: 1, timestamp: "00:09", timestamp_seconds: 9.5, team: "team_a", player: "#12 OH", action: "attack", result: "in_play", zone_from: 4, zone_to: 5, description: "Cross-court swing slowed by SRV back-row defense" },
    { id: "demo-09", rally_number: 2, set_number: 1, timestamp: "00:10", timestamp_seconds: 10.2, team: "team_b", player: "#3 L", action: "dig", result: "dig_success", zone_from: 5, zone_to: 6, description: "Reaction dig pops ball high; SRV forced to send freeball over" },
    { id: "demo-10", rally_number: 2, set_number: 1, timestamp: "00:11", timestamp_seconds: 11.1, team: "team_a", player: "#9 S", action: "set", result: "assist", zone_from: 3, zone_to: 2, description: "Transition back-set against single blocker on right pin" },
    { id: "demo-11", rally_number: 2, set_number: 1, timestamp: "00:12", timestamp_seconds: 12.0, team: "team_a", player: "#7 OPP", action: "attack", result: "kill", point_winner: "team_a", zone_from: 2, zone_to: 2, description: "Down-the-line opposite kill beats late block rotation" },

    { id: "demo-12", rally_number: 3, set_number: 1, timestamp: "00:14", timestamp_seconds: 14.2, team: "team_a", player: "#12 OH", action: "serve", result: "ace", point_winner: "team_a", zone_from: 1, zone_to: 5, description: "Short-drop tactical float clips tape and falls untouched in Zone 4/5 seam" },

    { id: "demo-13", rally_number: 4, set_number: 1, timestamp: "00:18", timestamp_seconds: 18.0, team: "team_a", player: "#12 OH", action: "serve", result: "in_play", zone_from: 1, zone_to: 1, description: "Deep line float forces SRV opposite to pass on the move" },
    { id: "demo-14", rally_number: 4, set_number: 1, timestamp: "00:19", timestamp_seconds: 19.3, team: "team_b", player: "#10 OPP", action: "receive", result: "pass_1", zone_from: 1, zone_to: 6, description: "1-point out-of-system pass 12 feet off the net" },
    { id: "demo-15", rally_number: 4, set_number: 1, timestamp: "00:20", timestamp_seconds: 20.6, team: "team_b", player: "#3 L", action: "set", result: "in_play", zone_from: 6, zone_to: 4, description: "Libero bump-sets predictable high ball to left pin" },
    { id: "demo-16", rally_number: 4, set_number: 1, timestamp: "00:22", timestamp_seconds: 21.9, team: "team_b", player: "#8 OH", action: "attack", result: "blocked", zone_from: 4, zone_to: 2, description: "Heavy angle swing into formed double block" },
    { id: "demo-17", rally_number: 4, set_number: 1, timestamp: "00:22", timestamp_seconds: 22.2, team: "team_a", player: "#14 MB", action: "block", result: "stuff_block", point_winner: "team_a", zone_from: 2, zone_to: 4, description: "#14 MB seals seam and roofs #8 straight down inside 3m line" },

    { id: "demo-18", rally_number: 5, set_number: 1, timestamp: "00:25", timestamp_seconds: 25.0, team: "team_a", player: "#12 OH", action: "serve", result: "error", point_winner: "team_b", zone_from: 1, zone_to: 5, description: "Aggressive jump float drifts 30cm long past endline" },

    { id: "demo-19", rally_number: 6, set_number: 1, timestamp: "00:28", timestamp_seconds: 28.0, team: "team_b", player: "#15 MB", action: "serve", result: "in_play", zone_from: 6, zone_to: 5, description: "Flat float serve into left-back pocket" },
    { id: "demo-20", rally_number: 6, set_number: 1, timestamp: "00:29", timestamp_seconds: 29.3, team: "team_a", player: "#12 OH", action: "receive", result: "pass_3", zone_from: 5, zone_to: 3, description: "3-point pass freezes middle blocker in system" },
    { id: "demo-21", rally_number: 6, set_number: 1, timestamp: "00:30", timestamp_seconds: 30.5, team: "team_a", player: "#9 S", action: "set", result: "assist", zone_from: 3, zone_to: 6, description: "Deceptive pipe tempo set to back-row attacker in Zone 6" },
    { id: "demo-22", rally_number: 6, set_number: 1, timestamp: "00:31", timestamp_seconds: 31.6, team: "team_a", player: "#6 OH", action: "attack", result: "kill", point_winner: "team_a", zone_from: 6, zone_to: 6, description: "Explosive back-row pipe kill splits split-block into deep Zone 6" },

    { id: "demo-23", rally_number: 7, set_number: 1, timestamp: "00:34", timestamp_seconds: 34.0, team: "team_a", player: "#14 MB", action: "serve", result: "in_play", zone_from: 1, zone_to: 6, description: "Deep float pushes SRV passer back near baseline" },
    { id: "demo-24", rally_number: 7, set_number: 1, timestamp: "00:35", timestamp_seconds: 35.3, team: "team_b", player: "#8 OH", action: "receive", result: "pass_2", zone_from: 6, zone_to: 2, description: "2-point pass to right front" },
    { id: "demo-25", rally_number: 7, set_number: 1, timestamp: "00:36", timestamp_seconds: 36.5, team: "team_b", player: "#11 S", action: "set", result: "in_play", zone_from: 2, zone_to: 2, description: "Back-set to opposite on right pin" },
    { id: "demo-26", rally_number: 7, set_number: 1, timestamp: "00:38", timestamp_seconds: 37.8, team: "team_b", player: "#10 OPP", action: "attack", result: "error", point_winner: "team_a", zone_from: 2, zone_to: 1, description: "Sharp line attempt misses wide of antenna without block touch" },

    { id: "demo-27", rally_number: 8, set_number: 1, timestamp: "00:40", timestamp_seconds: 40.0, team: "team_a", player: "#14 MB", action: "serve", result: "in_play", zone_from: 1, zone_to: 5, description: "Float serve to Zone 5" },
    { id: "demo-28", rally_number: 8, set_number: 1, timestamp: "00:41", timestamp_seconds: 41.2, team: "team_b", player: "#3 L", action: "receive", result: "pass_3", zone_from: 5, zone_to: 3, description: "3-point pass on the money" },
    { id: "demo-29", rally_number: 8, set_number: 1, timestamp: "00:42", timestamp_seconds: 42.2, team: "team_b", player: "#11 S", action: "set", result: "in_play", zone_from: 3, zone_to: 4, description: "Shoot set to left pin" },
    { id: "demo-30", rally_number: 8, set_number: 1, timestamp: "00:43", timestamp_seconds: 43.1, team: "team_a", player: "#7 OPP", action: "block", result: "block_touch", zone_from: 2, zone_to: 6, description: "Soft block touch slows attack speed for backcourt transition" },
    { id: "demo-31", rally_number: 8, set_number: 1, timestamp: "00:44", timestamp_seconds: 44.0, team: "team_a", player: "#2 L", action: "dig", result: "dig_success", zone_from: 6, zone_to: 4, description: "Dig kept alive, PCV sends high emergency ball over" },
    { id: "demo-32", rally_number: 8, set_number: 1, timestamp: "00:45", timestamp_seconds: 44.9, team: "team_b", player: "#11 S", action: "set", result: "assist", zone_from: 3, zone_to: 4, description: "Fast second-chance set back to #8 OH before block resets" },
    { id: "demo-33", rally_number: 8, set_number: 1, timestamp: "00:46", timestamp_seconds: 45.9, team: "team_b", player: "#8 OH", action: "attack", result: "kill", point_winner: "team_b", zone_from: 4, zone_to: 4, description: "High-hands tool off outside blocker into deep left corner" },
  ];

  return enrichSessionWithStats({
    session_id: "demo-match-01",
    is_sample: true,
    title: "Pacific Coast VC vs. Sierra Ridge VC — Set 1 Scouting Reel",
    source_type: "demo",
    source_url: "/static/demo_match.mp4",
    youtube_video_id: null,
    model_used: "gemini-4-neon",
    thinking_level: "high",
    fps_sampled: 2.0,
    thought_summary:
      "Identified two distinct teams by jersey color and court orientation: Pacific Coast VC (Deep Teal, near court) and Sierra Ridge VC (Terracotta Red, far court), with contrasting liberos (#2 L near, #3 L far). Tracked 8 complete rallies (33 discrete contacts), verifying one terminal point_winner per rally and cross-checking running scoreboard progression to 5–3 Pacific Coast VC.",
    token_usage: {
      input_tokens: 14820,
      thinking_tokens: 2340,
      output_tokens: 1910,
      total_tokens: 19070,
    },
    team_a: {
      id: "team_a",
      name: "Pacific Coast VC",
      short_code: "PCV",
      jersey_color: "Deep Teal",
      initial_court_side: "near",
    },
    team_b: {
      id: "team_b",
      name: "Sierra Ridge VC",
      short_code: "SRV",
      jersey_color: "Terracotta Red",
      initial_court_side: "far",
    },
    tactical_summary: {
      headline:
        "Pacific Coast VC leverages aggressive seam serving and middle-pin block discipline to build an early 5–3 lead.",
      team_a_strengths: [
        "2.50 pass rating keeps setter #9 in-system for diversified right-pin and back-row pipe tempo.",
        "Aggressive Zone 4/5 seam float serving generated 1 direct Ace and forced an out-of-system roof block.",
        "100% sideout efficiency (2/2) with zero attack errors across multi-option offense.",
      ],
      team_b_strengths: [
        "Libero #3 anchors serve-receive at a 3.00 individual pass rating when targeted cleanly in Zone 5.",
        "Effective 31-tempo middle connection (#11 -> #15 MB) scores immediately when pass is inside the 3m target box.",
      ],
      key_adjustments: [
        "Sierra Ridge VC should shift #3 L half a step toward the Zone 4/5 seam on #12 OH's short-float rotation.",
        "Sierra Ridge right-side (#10 OPP) needs higher wrist contact cross-court rather than pressing low line when out-of-system.",
        "Pacific Coast VC should continue overloading Zone 1 deep serve against SRV's opposite in Rotation 1.",
      ],
      match_notes: "Sample tactical rally reel synchronized to court playback.",
    },
    events: rawEvents,
  });
}

module.exports = {
  parseTimestampToSeconds,
  formatSecondsToTimestamp,
  normalizeAndScoreEvents,
  buildRallySummaries,
  computeMatchStatistics,
  enrichSessionWithStats,
  sessionToFirestoreFields,
  firestoreDocToSession,
  getDemoSession,
};
