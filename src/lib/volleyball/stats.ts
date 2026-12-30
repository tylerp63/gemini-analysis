import { endsRally, isOverruled, SCORING_RESULTS } from "./corrections";
import { otherTeam } from "./format";
import {
  COURT_ZONES,
  TEAM_IDS,
  type CourtZone,
  type EventResult,
  type MatchStats,
  type PlayerCounts,
  type PlayerStatLine,
  type RallySummary,
  type ScoredEvent,
  type SetSummary,
  type TeamId,
  type TeamStatSummary,
  type VolleyballEvent,
  type ZoneCounts,
} from "./types";

/** Raise this when a rule below changes, so stored stats can be told apart and recomputed. */
export const STATS_ENGINE_VERSION = 2;

/** Contacts below this confidence are flagged for review. */
export const LOW_CONFIDENCE = 0.6;

/** A contact the AI was unsure about that nobody has checked yet. */
export function needsReview(event: Pick<VolleyballEvent, "confidence" | "edited_at">): boolean {
  return event.confidence !== null && event.confidence < LOW_CONFIDENCE && !event.edited_at;
}

const PASS_POINTS: Partial<Record<EventResult, number>> = {
  pass_3: 3,
  pass_2: 2,
  pass_1: 1,
  pass_0: 0,
  error: 0,
};

const UNNAMED_PLAYERS = new Set(["", "unknown", "n/a", "na", "team", "null", "none"]);

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  // `+ 0` turns -0 into 0.
  return Math.round(value * factor) / factor + 0;
};
const ratio = (part: number, whole: number, places = 3) =>
  whole > 0 ? round(part / whole, places) : null;
const percent = (part: number, whole: number) => (whole > 0 ? round((part / whole) * 100, 1) : null);

interface Rally<E extends VolleyballEvent> {
  set_number: number;
  rally_number: number;
  events: E[];
  winner: TeamId | null;
  terminal: E;
}

const byTime = (a: VolleyballEvent, b: VolleyballEvent) => a.t - b.t || a.seq - b.seq;

/**
 * Decides who won a rally. A rally awards at most one point.
 *
 * 1. The last contact with an explicit `point_winner` wins, unless the owner's corrections overrule it.
 * 2. Otherwise the last kill, ace, stuff block or error decides it. An ace and the matching reception
 *    error describe the same point, so only one of them counts.
 * 3. Otherwise, a rally that ends on a blocked attack goes to the blocking team.
 */
function decideRally<E extends VolleyballEvent>(events: E[]): { winner: TeamId | null; terminal: E } {
  const last = events[events.length - 1]!;
  const explicit = events.findLast((event) => event.point_winner !== null && !isOverruled(event, events));
  if (explicit) return { winner: explicit.point_winner, terminal: explicit };

  const terminal = events.findLast(endsRally);
  if (terminal) {
    const winner = terminal.result === "error" ? otherTeam(terminal.team) : terminal.team;
    return { winner, terminal };
  }
  if (last.action === "attack" && last.result === "blocked") {
    return { winner: otherTeam(last.team), terminal: last };
  }
  return { winner: null, terminal: last };
}

function groupRallies<E extends VolleyballEvent>(events: readonly E[]): Rally<E>[] {
  const groups = new Map<string, E[]>();
  for (const event of events) {
    if (event.deleted_at) continue;
    const key = `${event.set_number}:${event.rally_number}`;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.values()]
    .map((group) => {
      const sorted = group.sort(byTime);
      const first = sorted[0]!;
      return {
        set_number: first.set_number,
        rally_number: first.rally_number,
        events: sorted,
        ...decideRally(sorted),
      };
    })
    .sort(
      (a, b) =>
        a.set_number - b.set_number ||
        a.events[0]!.t - b.events[0]!.t ||
        a.rally_number - b.rally_number,
    );
}

/**
 * Player identity inside a team. The same athlete can be tagged "#12", "#12 OH" or "12", so the jersey
 * number is the identity when there is one. Returns null when nobody is named.
 */
export function playerKey(player: string | null | undefined): string | null {
  const text = (player ?? "").trim();
  if (UNNAMED_PLAYERS.has(text.toLowerCase())) return null;
  const jersey = /^(?:#|no\.?\s*)?(\d{1,3})(?!\d)/i.exec(text) ?? /#\s*(\d{1,3})(?!\d)/.exec(text);
  return jersey ? `#${Number(jersey[1])}` : text.toLowerCase();
}

const emptyZones = (): ZoneCounts => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 });

function isZone(zone: number | null): zone is CourtZone {
  return zone !== null && (COURT_ZONES as readonly number[]).includes(zone);
}

function emptyTeam(team: TeamId): TeamStatSummary {
  return {
    team_id: team,
    points_won: 0,
    earned_points: 0,
    points_from_opponent: 0,
    unforced_errors_committed: 0,
    kills: 0,
    attack_errors: 0,
    blocked_attacks: 0,
    attack_attempts: 0,
    hitting_pct: null,
    kill_pct: null,
    aces: 0,
    service_errors: 0,
    serve_attempts: 0,
    ace_pct: null,
    serve_in_pct: null,
    receptions: 0,
    rated_receptions: 0,
    pass_points: 0,
    pass_3_count: 0,
    pass_2_count: 0,
    pass_1_count: 0,
    pass_0_count: 0,
    pass_rating: null,
    assists: 0,
    stuff_blocks: 0,
    block_touches: 0,
    digs: 0,
    sideout_opportunities: 0,
    sideouts_won: 0,
    sideout_pct: null,
    first_ball_sideouts: 0,
    break_point_opportunities: 0,
    break_points_won: 0,
    break_point_pct: null,
    longest_run: 0,
    zone_attack_distribution: emptyZones(),
    zone_target_distribution: emptyZones(),
  };
}

export function emptyPlayerCounts(): PlayerCounts {
  return {
    kills: 0,
    attack_errors: 0,
    attack_attempts: 0,
    aces: 0,
    service_errors: 0,
    serve_attempts: 0,
    assists: 0,
    stuff_blocks: 0,
    block_touches: 0,
    digs: 0,
    receptions: 0,
    rated_receptions: 0,
    pass_points: 0,
    reception_errors: 0,
    points_contributed: 0,
  };
}

/** Ratios derived from counts. Shared by single matches and season totals. */
export function playerRatios(counts: PlayerCounts): {
  hitting_pct: number | null;
  pass_rating: number | null;
} {
  return {
    hitting_pct: ratio(counts.kills - counts.attack_errors, counts.attack_attempts),
    pass_rating: ratio(counts.pass_points, counts.rated_receptions, 2),
  };
}

function countContact(event: VolleyballEvent, team: TeamStatSummary, player: PlayerCounts | null) {
  const { action, result, zone_from: from, zone_to: to } = event;
  // Team and player lines share these fields, so one call keeps them in step.
  const add = (field: keyof PlayerCounts & keyof TeamStatSummary, amount = 1) => {
    (team[field] as number) += amount;
    if (player) player[field] += amount;
  };
  const unforced = () => (team.unforced_errors_committed += 1);

  switch (action) {
    case "attack":
      add("attack_attempts");
      if (isZone(from)) team.zone_attack_distribution[from] += 1;
      if (isZone(to)) team.zone_target_distribution[to] += 1;
      if (result === "kill") add("kills");
      if (result === "blocked") {
        team.blocked_attacks += 1;
        add("attack_errors");
      }
      if (result === "error") {
        add("attack_errors");
        unforced();
      }
      break;
    case "serve":
      add("serve_attempts");
      if (isZone(to)) team.zone_target_distribution[to] += 1;
      if (result === "ace") add("aces");
      if (result === "error") {
        add("service_errors");
        unforced();
      }
      break;
    case "receive": {
      add("receptions");
      const points = PASS_POINTS[result];
      if (points !== undefined) {
        add("rated_receptions");
        add("pass_points", points);
      }
      if (result === "pass_3") team.pass_3_count += 1;
      if (result === "pass_2") team.pass_2_count += 1;
      if (result === "pass_1") team.pass_1_count += 1;
      if (result === "pass_0" || result === "error") team.pass_0_count += 1;
      if (result === "error" && player) player.reception_errors += 1;
      break;
    }
    case "set":
      if (result === "assist") add("assists");
      if (result === "error") unforced();
      break;
    case "block":
      if (result === "stuff_block") add("stuff_blocks");
      if (result === "block_touch") add("block_touches");
      if (result === "error") unforced();
      break;
    case "dig":
      if (result === "dig_success" || result === "in_play") add("digs");
      break;
    case "freeball":
    case "fault":
      if (result === "error") unforced();
      break;
  }
}

/** The receiving team killed the ball on its first attack, before the servers played it again. */
function isFirstBallSideout(events: readonly VolleyballEvent[], receiver: TeamId): boolean {
  const attackIndex = events.findIndex((e) => e.team === receiver && e.action === "attack");
  if (attackIndex < 0 || events[attackIndex]!.result !== "kill") return false;
  return !events
    .slice(0, attackIndex)
    .some((e) => e.team !== receiver && e.action !== "serve" && e.action !== "block");
}

/** A finished set: 25 points (15 in the fifth) with a two point lead. */
function setWinner(setNumber: number, a: number, b: number): TeamId | null {
  const target = setNumber >= 5 ? 15 : 25;
  if (Math.max(a, b) < target || Math.abs(a - b) < 2) return null;
  return a > b ? "team_a" : "team_b";
}

/**
 * The deciding third set of a best-of-3 match goes to 15. The format is not stored, so this accepts only a score
 * that ends such a set. An unfinished third set of a best-of-5 match rarely stops on one.
 */
function decidingThirdSetWinner(sets: readonly SetSummary[]): TeamId | null {
  const [first, second, third] = sets;
  if (sets.length !== 3 || third!.set_number !== 3) return null;
  if (!first!.winner || !second!.winner || first!.winner === second!.winner) return null;
  const lead = Math.abs(third!.team_a - third!.team_b);
  const high = Math.max(third!.team_a, third!.team_b);
  if (!((high === 15 && lead >= 2) || (high > 15 && lead === 2))) return null;
  return third!.team_a > third!.team_b ? "team_a" : "team_b";
}

/** Puts contacts in match order, keeps one point per rally, and adds the running set score. */
export function scoreEvents<E extends VolleyballEvent>(events: readonly E[]): ScoredEvent<E>[] {
  return scoreRallies(groupRallies(events));
}

function scoreRallies<E extends VolleyballEvent>(rallies: readonly Rally<E>[]): ScoredEvent<E>[] {
  let currentSet: number | null = null;
  const score = { team_a: 0, team_b: 0 };
  const scored: ScoredEvent<E>[] = [];
  for (const rally of rallies) {
    if (rally.set_number !== currentSet) {
      currentSet = rally.set_number;
      score.team_a = 0;
      score.team_b = 0;
    }
    for (const event of rally.events) {
      const winner = event === rally.terminal ? rally.winner : null;
      if (winner) score[winner] += 1;
      scored.push({
        ...event,
        point_winner: winner,
        score_team_a: score.team_a,
        score_team_b: score.team_b,
      });
    }
  }
  return scored;
}

/** Computes the whole report from contacts. Deleted contacts are ignored. Input is not changed. */
export function computeMatchStats(input: readonly VolleyballEvent[]): MatchStats {
  const rallies = groupRallies(input);
  const events = rallies.flatMap((rally) => rally.events);
  const teams = { team_a: emptyTeam("team_a"), team_b: emptyTeam("team_b") };
  const players = new Map<string, { team: TeamId; key: string; labels: Map<string, number>; counts: PlayerCounts }>();

  const playerFor = (event: VolleyballEvent) => {
    const key = playerKey(event.player);
    if (!key) return null;
    const id = `${event.team}:${key}`;
    let entry = players.get(id);
    if (!entry) {
      entry = { team: event.team, key, labels: new Map(), counts: emptyPlayerCounts() };
      players.set(id, entry);
    }
    return entry;
  };

  for (const event of events) {
    const player = playerFor(event);
    if (player) {
      const label = event.player!.trim();
      player.labels.set(label, (player.labels.get(label) ?? 0) + 1);
    }
    countContact(event, teams[event.team], player?.counts ?? null);
  }

  const summaries: RallySummary[] = [];
  const sets = new Map<number, SetSummary>();
  let runTeam: TeamId | null = null;
  let runLength = 0;
  let runSet: number | null = null;

  for (const rally of rallies) {
    const { winner, terminal } = rally;
    const set = sets.get(rally.set_number) ?? {
      set_number: rally.set_number,
      team_a: 0,
      team_b: 0,
      winner: null,
    };
    sets.set(rally.set_number, set);

    if (rally.set_number !== runSet) {
      runSet = rally.set_number;
      runTeam = null;
      runLength = 0;
    }

    const serving = rally.events.find((event) => event.action === "serve")?.team ?? null;

    if (winner) {
      const team = teams[winner];
      set[winner] += 1;
      team.points_won += 1;

      const earnedBy = rally.events.findLast(
        (event) => event.team === winner && SCORING_RESULTS.has(event.result),
      );
      if (earnedBy) {
        team.earned_points += 1;
        const player = playerFor(earnedBy);
        if (player) player.counts.points_contributed += 1;
      } else {
        team.points_from_opponent += 1;
      }

      runLength = winner === runTeam ? runLength + 1 : 1;
      runTeam = winner;
      team.longest_run = Math.max(team.longest_run, runLength);

      if (serving) {
        const receiver = otherTeam(serving);
        teams[receiver].sideout_opportunities += 1;
        teams[serving].break_point_opportunities += 1;
        if (winner === receiver) {
          teams[receiver].sideouts_won += 1;
          if (isFirstBallSideout(rally.events, receiver)) teams[receiver].first_ball_sideouts += 1;
        } else {
          teams[serving].break_points_won += 1;
        }
      }
    }

    summaries.push({
      set_number: rally.set_number,
      rally_number: rally.rally_number,
      start_t: rally.events[0]!.t,
      end_t: rally.events[rally.events.length - 1]!.t,
      serving_team: serving,
      point_winner: winner,
      is_sideout: Boolean(serving && winner && serving !== winner),
      touch_count: rally.events.length,
      score_team_a: set.team_a,
      score_team_b: set.team_b,
      terminal_event_id: terminal.id,
      terminal_play: terminal.description,
    });
  }

  for (const id of TEAM_IDS) {
    const team = teams[id];
    team.hitting_pct = ratio(team.kills - team.attack_errors, team.attack_attempts);
    team.kill_pct = percent(team.kills, team.attack_attempts);
    team.ace_pct = percent(team.aces, team.serve_attempts);
    team.serve_in_pct = percent(team.serve_attempts - team.service_errors, team.serve_attempts);
    team.pass_rating = ratio(team.pass_points, team.rated_receptions, 2);
    team.sideout_pct = percent(team.sideouts_won, team.sideout_opportunities);
    team.break_point_pct = percent(team.break_points_won, team.break_point_opportunities);
  }

  const setList = [...sets.values()];
  const setsWon = { team_a: 0, team_b: 0 };
  for (const set of setList) set.winner = setWinner(set.set_number, set.team_a, set.team_b);
  const last = setList.at(-1);
  if (last && !last.winner) last.winner = decidingThirdSetWinner(setList);
  for (const set of setList) {
    if (set.winner) setsWon[set.winner] += 1;
  }

  const lines: PlayerStatLine[] = [...players.values()].map(({ team, key, labels, counts }) => ({
    key,
    // The most used label; ties go to the more detailed one ("#12 OH" over "#12").
    player: [...labels].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]![0],
    team,
    ...counts,
    ...playerRatios(counts),
  }));
  lines.sort(
    (a, b) =>
      a.team.localeCompare(b.team) ||
      b.points_contributed - a.points_contributed ||
      b.digs - a.digs ||
      b.assists - a.assists ||
      a.player.localeCompare(b.player, "en", { numeric: true }),
  );

  const confidences = events.flatMap((event) => (event.confidence === null ? [] : [event.confidence]));
  return {
    engine_version: STATS_ENGINE_VERSION,
    sets: setList,
    sets_won: setsWon,
    teams,
    players: lines,
    rallies: summaries,
    coverage: {
      event_count: events.length,
      rally_count: rallies.length,
      undecided_rallies: rallies.filter((rally) => rally.winner === null).length,
      low_confidence_count: events.filter(needsReview).length,
      average_confidence: ratio(
        confidences.reduce((sum, value) => sum + value, 0),
        confidences.length,
        2,
      ),
      corrected_count: events.filter((event) => event.edited_at).length,
    },
  };
}
