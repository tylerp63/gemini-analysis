import { needsReview, playerKey } from "./identity";
import { otherTeam } from "./format";
import { MIN_EVIDENCE, MIN_PLAYS } from "./limits";
import {
  COURT_ZONES,
  type CourtZone,
  type EventAction,
  type PlayerFocusLine,
  type RallySummary,
  type Skill,
  SKILLS,
  type SkillCounts,
  type TeamId,
  type VolleyballEvent,
} from "./types";

/**
 * What one player should work on, worked out from the tagged contacts. All counting for the advice happens here.
 * The rules and the reasons for the limits are in docs/SPEC.md, "Player advice".
 */

const UNSURE_WEIGHT = 0.5;
/** A rally that went on after the contact says less about it than one that ended on it. */
const PLAYED_ON_WEIGHT = 0.5;

/** Share of good contacts below which a skill is not called something that worked. */
const MIN_GOOD_SHARE: Record<Skill, number> = {
  serve: 0.25,
  receive: 0.5,
  attack: 0.3,
  dig: 0.5,
  block: 0.5,
  set: 0.25,
  fault: 1,
};

const SKILL_OF: Record<EventAction, Skill> = {
  serve: "serve",
  receive: "receive",
  attack: "attack",
  dig: "dig",
  freeball: "dig",
  block: "block",
  set: "set",
  fault: "fault",
};

export interface Pattern {
  skill: Skill;
  /** Rallies with at least one of these contacts: lost ones for a cost, won ones for a strength. */
  points: number;
  /** How many of those rallies ended on the contact. */
  ended: number;
  /** The exact contacts behind it, in match order. */
  contacts: string[];
  /** Those of them that the AI was unsure about and nobody has checked. */
  unsure: string[];
  /** Every contact of this skill in the match, and how many had the same outcome, whoever won the rally. */
  attempts: number;
  total: number;
  /** The zone most of them share, when they do. */
  zone: { zone: CourtZone; count: number } | null;
  /** Among `contacts`: attacks that were blocked, serves that were aces. */
  special: number;
}

/** Another skill that came up in as many lost points. */
export interface Rival {
  skill: Skill;
  points: number;
  /** Its plays have to be checked before anyone can say. */
  unsure: boolean;
}

export type CostFinding = Pattern & {
  /** `check`: there may be a pattern, but only if the uncertain plays are right. */
  kind: "found" | "check";
  rivals: Rival[];
};

export interface PracticeFocus {
  skill: Skill;
  /** `build`: nothing stood out as a problem, so this keeps a strength going. */
  reason: "cost" | "build";
  zone: CourtZone | null;
  /** Most of the attacks that did not work were blocked. */
  blocked: boolean;
}

export interface PlayerAdvice {
  status: "not_found" | "too_few" | "ready";
  /** Tagged plays of this player. */
  plays: number;
  cost: CostFinding | null;
  worked: Pattern | null;
  focus: PracticeFocus | null;
  /** Plays to check before relying on this, the most useful first. None of them has been checked. */
  toCheck: string[];
}

type Contact = VolleyballEvent;

interface Judged {
  event: Contact;
  skill: Skill;
  trouble: boolean;
  good: boolean;
  unsure: boolean;
  /** The rally was over with this contact. */
  ended: boolean;
  /** Null when nobody knows who won the rally. */
  won: boolean | null;
}

const rallyId = (item: { set_number: number; rally_number: number }) => `${item.set_number}:${item.rally_number}`;

const BAD_PASS: ReadonlySet<string> = new Set(["error", "pass_0", "pass_1"]);

/** Whether a contact alone counts as trouble. Good serves also need the pass that followed. */
function isTrouble({ action, result }: Contact): boolean {
  if (action === "receive") return BAD_PASS.has(result);
  if (action === "attack") return result === "error" || result === "blocked";
  return result === "error";
}

/** The other team's pass of this serve, when it was tagged. */
function passAfter(serve: Contact, rally: readonly Contact[]): Contact | null {
  return rally.find((other) => other.action === "receive" && other.team !== serve.team) ?? null;
}

function isGood(event: Contact, rally: readonly Contact[]): boolean {
  switch (event.action) {
    case "serve": {
      if (event.result === "ace") return true;
      const pass = event.result === "error" ? null : passAfter(event, rally);
      return pass !== null && BAD_PASS.has(pass.result);
    }
    case "receive":
      return event.result === "pass_2" || event.result === "pass_3";
    case "attack":
      return event.result === "kill";
    case "dig":
      return event.result === "dig_success" || event.result === "in_play";
    case "block":
      return event.result === "stuff_block" || event.result === "block_touch";
    case "set":
      return event.result === "assist";
    default:
      return false;
  }
}

/** The rally ended on this contact: it decided the point, nothing came after it, or it was stuffed for the point. */
function endedOn(event: Contact, rally: readonly Contact[], terminalId: string): boolean {
  if (event.id === terminalId) return true;
  const rest = rally.slice(rally.indexOf(event) + 1);
  if (rest.length === 0) return true;
  return (
    event.action === "attack" &&
    event.result === "blocked" &&
    rest.length === 1 &&
    rest[0]!.team !== event.team &&
    rest[0]!.result === "stuff_block"
  );
}

function judge(
  event: Contact,
  rally: readonly Contact[],
  summary: Pick<RallySummary, "point_winner" | "terminal_event_id">,
): Judged {
  const good = isGood(event, rally);
  const pass = good && event.action === "serve" && event.result !== "ace" ? passAfter(event, rally) : null;
  return {
    event,
    skill: SKILL_OF[event.action],
    trouble: isTrouble(event),
    good,
    unsure: needsReview(event) || (pass !== null && needsReview(pass)),
    ended: endedOn(event, rally, summary.terminal_event_id),
    won: summary.point_winner === null ? null : summary.point_winner === event.team,
  };
}

interface Candidate {
  pattern: Pattern;
  evidence: number;
  rank: number;
}

function isZone(zone: number | null): zone is CourtZone {
  return zone !== null && (COURT_ZONES as readonly number[]).includes(zone);
}

function sharedZone(contacts: readonly Contact[], side: "zone_from" | "zone_to"): Pattern["zone"] {
  const counts = new Map<CourtZone, number>();
  for (const contact of contacts) {
    const zone = contact[side];
    if (isZone(zone)) counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  for (const [zone, count] of counts) {
    if (count >= 3 && count > contacts.length / 2) return { zone, count };
  }
  return null;
}

/** Collects one outcome of one skill. `side` is which rallies count as its evidence. */
function candidate(plays: readonly Judged[], skill: Skill, outcome: "trouble" | "good"): Candidate {
  const ofSkill = plays.filter((play) => play.skill === skill);
  const matching = ofSkill.filter((play) => play[outcome]);
  const behind = matching.filter((play) => play.won === (outcome === "good"));
  const rallies = new Map<string, { sure: boolean; ended: boolean }>();
  let evidence = 0;
  let rank = 0;
  for (const play of behind) {
    const key = rallyId(play.event);
    const known = rallies.get(key);
    rallies.set(key, { sure: known?.sure || !play.unsure, ended: known?.ended || play.ended });
  }
  for (const { sure, ended } of rallies.values()) {
    const weight = sure ? 1 : UNSURE_WEIGHT;
    evidence += weight;
    rank += weight * (ended ? 1 : PLAYED_ON_WEIGHT);
  }
  const events = behind.map((play) => play.event);
  return {
    evidence,
    rank,
    pattern: {
      skill,
      points: rallies.size,
      ended: [...rallies.values()].filter((rally) => rally.ended).length,
      contacts: events.map((event) => event.id),
      unsure: behind.filter((play) => play.unsure).map((play) => play.event.id),
      // Any play can turn into a fault, so faults are counted against all of them.
      attempts: skill === "fault" ? plays.length : ofSkill.length,
      total: matching.length,
      zone:
        skill === "serve"
          ? outcome === "good"
            ? sharedZone(events, "zone_to")
            : null
          : skill === "set" || skill === "fault"
            ? null
            : sharedZone(events, "zone_from"),
      special: events.filter((event) => event.result === (skill === "serve" ? "ace" : "blocked")).length,
    },
  };
}

const share = ({ pattern }: Candidate) => (pattern.attempts > 0 ? pattern.total / pattern.attempts : 0);

/** Strongest first. Never depends on the order of the input. */
function byStrength(a: Candidate, b: Candidate): number {
  return (
    b.rank - a.rank ||
    b.pattern.points - a.pattern.points ||
    b.pattern.ended - a.pattern.ended ||
    share(b) - share(a) ||
    SKILLS.indexOf(a.pattern.skill) - SKILLS.indexOf(b.pattern.skill)
  );
}

function findCost(candidates: readonly Candidate[]): CostFinding | null {
  const ranked = candidates.filter((item) => item.pattern.points >= MIN_EVIDENCE).sort(byStrength);
  const found = ranked.find((item) => item.evidence >= MIN_EVIDENCE);
  const chosen = found ?? ranked[0];
  if (!chosen) return null;
  return {
    ...chosen.pattern,
    kind: found ? "found" : "check",
    rivals: ranked
      .filter((item) => item !== chosen && item.pattern.points >= chosen.pattern.points)
      .map(({ pattern, evidence }) => ({
        skill: pattern.skill,
        points: pattern.points,
        unsure: evidence < MIN_EVIDENCE,
      })),
  };
}

function findWorked(candidates: readonly Candidate[], avoid: Skill | null): Pattern | null {
  const strong = candidates
    .filter((item) => item.evidence >= MIN_EVIDENCE && share(item) >= MIN_GOOD_SHARE[item.pattern.skill])
    .sort(byStrength);
  return (strong.find((item) => item.pattern.skill !== avoid) ?? strong[0])?.pattern ?? null;
}

function adviseFrom(plays: readonly Judged[]): PlayerAdvice {
  const none = { cost: null, worked: null, focus: null, toCheck: [] };
  if (plays.length === 0) return { status: "not_found", plays: 0, ...none };
  if (plays.length < MIN_PLAYS) return { status: "too_few", plays: plays.length, ...none };

  const troubles = SKILLS.map((skill) => candidate(plays, skill, "trouble"));
  const cost = findCost(troubles);
  const worked = findWorked(
    SKILLS.map((skill) => candidate(plays, skill, "good")),
    cost?.skill ?? null,
  );
  let focus: PracticeFocus | null = null;
  if (cost?.kind === "found") {
    const { skill, zone, special, contacts } = cost;
    focus = {
      skill,
      reason: "cost",
      zone: zone?.zone ?? null,
      blocked: skill === "attack" && special > contacts.length / 2,
    };
  } else if (!cost && worked) {
    focus = { skill: worked.skill, reason: "build", zone: worked.skill === "serve" ? null : (worked.zone?.zone ?? null), blocked: false };
  }

  // Uncertain plays that could change the answer come first, then the rest of the evidence against the player.
  const unchecked = new Set(plays.filter((play) => !play.event.edited_at).map((play) => play.event.id));
  const close = troubles
    .map((item) => item.pattern)
    .filter((pattern) => pattern.points >= MIN_EVIDENCE && pattern.skill !== cost?.skill);
  const toCheck = [
    ...(cost?.unsure ?? []),
    ...close.flatMap((pattern) => pattern.unsure),
    ...(worked?.unsure ?? []),
    ...(cost?.contacts ?? []),
  ].filter((id) => unchecked.has(id));
  return { status: "ready", plays: plays.length, cost, worked, focus, toCheck: [...new Set(toCheck)] };
}

/** Trouble against attempts for every skill the player used, without uncertain contacts. */
function countSkills(plays: readonly Judged[]): Partial<Record<Skill, SkillCounts>> {
  const counts: Partial<Record<Skill, SkillCounts>> = {};
  const sure = plays.filter((play) => !needsReview(play.event));
  for (const skill of SKILLS) {
    const all = skill === "fault" ? plays : plays.filter((play) => play.skill === skill);
    if (all.length === 0) continue;
    const used = skill === "fault" ? sure : sure.filter((play) => play.skill === skill);
    counts[skill] = {
      attempts: used.length,
      trouble: used.filter((play) => play.skill === skill && play.trouble).length,
      left_out: all.length - used.length,
    };
  }
  return counts;
}

type RallyResult = Pick<RallySummary, "set_number" | "rally_number" | "point_winner" | "terminal_event_id">;

/** `events` in match order, without deleted ones, and the rallies computed from them. */
function playsByPlayer(events: readonly Contact[], rallies: readonly RallyResult[]): Map<string, Judged[]> {
  const contacts = new Map<string, Contact[]>();
  for (const event of events) {
    if (event.deleted_at) continue;
    const list = contacts.get(rallyId(event));
    if (list) list.push(event);
    else contacts.set(rallyId(event), [event]);
  }
  const players = new Map<string, Judged[]>();
  for (const summary of rallies) {
    const rally = contacts.get(rallyId(summary)) ?? [];
    for (const event of rally) {
      const key = playerKey(event.player);
      if (!key) continue;
      const id = `${event.team}:${key}`;
      const list = players.get(id) ?? [];
      list.push(judge(event, rally, summary));
      players.set(id, list);
    }
  }
  return players;
}

/** The advice for one player. `events` and `rallies` come from `scoreEvents` and `computeMatchStats`. */
export function advisePlayer(
  events: readonly Contact[],
  rallies: readonly RallyResult[],
  me: { team: TeamId; key: string },
): PlayerAdvice {
  return adviseFrom(playsByPlayer(events, rallies).get(`${me.team}:${me.key}`) ?? []);
}

/** One line per player for the stored stats. Later matches compare against it. */
export function focusLines(events: readonly Contact[], rallies: readonly RallyResult[]): PlayerFocusLine[] {
  return [...playsByPlayer(events, rallies)].map(([id, plays]) => {
    const [team, ...key] = id.split(":");
    const { status, focus } = adviseFrom(plays);
    return {
      team: team as TeamId,
      key: key.join(":"),
      enough: status === "ready",
      focus: focus?.reason === "cost" ? focus.skill : null,
      skills: countSkills(plays),
    };
  });
}

/**
 * Contacts by this team without a readable number that count as trouble in lost rallies. Some may be the player's.
 * Ones the owner has looked at are left out: they took their own number off some of them.
 */
export function unnamedTrouble(events: readonly Contact[], rallies: readonly RallyResult[], team: TeamId): string[] {
  const lost = new Set(rallies.filter((rally) => rally.point_winner === otherTeam(team)).map(rallyId));
  return events
    .filter((event) => event.team === team && !playerKey(event.player) && !event.edited_at)
    .filter((event) => isTrouble(event) && lost.has(rallyId(event)))
    .map((event) => event.id);
}
