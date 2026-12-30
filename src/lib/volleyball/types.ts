export const TEAM_IDS = ["team_a", "team_b"] as const;
export type TeamId = (typeof TEAM_IDS)[number];

export const EVENT_ACTIONS = [
  "serve",
  "receive",
  "set",
  "attack",
  "block",
  "dig",
  "freeball",
  "fault",
] as const;
export type EventAction = (typeof EVENT_ACTIONS)[number];

export const EVENT_RESULTS = [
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
] as const;
export type EventResult = (typeof EVENT_RESULTS)[number];

/** Results that make sense for each action. Drives the edit form and server validation. */
export const RESULTS_BY_ACTION: Record<EventAction, readonly EventResult[]> = {
  serve: ["in_play", "ace", "error"],
  receive: ["pass_3", "pass_2", "pass_1", "pass_0", "in_play", "error"],
  set: ["in_play", "assist", "error"],
  attack: ["in_play", "kill", "blocked", "error"],
  block: ["block_touch", "stuff_block", "in_play", "error"],
  dig: ["dig_success", "in_play", "error"],
  freeball: ["in_play", "error"],
  fault: ["error"],
};

export const COURT_ZONES = [1, 2, 3, 4, 5, 6] as const;
export type CourtZone = (typeof COURT_ZONES)[number];

/** The parts of a stored contact that the stats engine reads. `match_events` rows satisfy this. */
export interface VolleyballEvent {
  id: string;
  set_number: number;
  rally_number: number;
  seq: number;
  /** Seconds on the full video timeline. */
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
  edited_at?: string | null;
  deleted_at?: string | null;
}

/**
 * An event in match order with the running set score. `point_winner` is set on at most one contact per
 * rally: the one that ended it.
 */
export type ScoredEvent<E extends VolleyballEvent = VolleyballEvent> = E & {
  score_team_a: number;
  score_team_b: number;
};

export type ZoneCounts = Record<CourtZone, number>;

/** Counts that can be added across matches. Ratios are always derived from these. */
export interface PlayerCounts {
  kills: number;
  attack_errors: number;
  attack_attempts: number;
  aces: number;
  service_errors: number;
  serve_attempts: number;
  assists: number;
  stuff_blocks: number;
  block_touches: number;
  digs: number;
  receptions: number;
  /** Receptions with a 0 to 3 grade. The pass rating averages only these. */
  rated_receptions: number;
  /** Sum of grades over `rated_receptions`. */
  pass_points: number;
  reception_errors: number;
  /** Points that ended on this player's kill, ace or stuff block. */
  points_contributed: number;
}

export interface PlayerStatLine extends PlayerCounts {
  /** Stable identity inside a team: "#12" when a jersey number is known. */
  key: string;
  player: string;
  team: TeamId;
  /** Null when there were no attempts. */
  hitting_pct: number | null;
  /** Null when no reception was graded. */
  pass_rating: number | null;
}

/** Percentages run 0 to 100 except `hitting_pct`, which is the usual -1 to 1. Null means no attempts. */
export interface TeamStatSummary {
  team_id: TeamId;
  points_won: number;
  /** Rallies won on this team's own kill, ace or stuff block. */
  earned_points: number;
  /** Rallies won without one: the opponent's error or an unexplained point. */
  points_from_opponent: number;
  unforced_errors_committed: number;
  kills: number;
  attack_errors: number;
  blocked_attacks: number;
  attack_attempts: number;
  hitting_pct: number | null;
  kill_pct: number | null;
  aces: number;
  service_errors: number;
  serve_attempts: number;
  ace_pct: number | null;
  serve_in_pct: number | null;
  receptions: number;
  rated_receptions: number;
  pass_points: number;
  pass_3_count: number;
  pass_2_count: number;
  pass_1_count: number;
  pass_0_count: number;
  pass_rating: number | null;
  assists: number;
  stuff_blocks: number;
  block_touches: number;
  digs: number;
  sideout_opportunities: number;
  sideouts_won: number;
  sideout_pct: number | null;
  first_ball_sideouts: number;
  break_point_opportunities: number;
  break_points_won: number;
  break_point_pct: number | null;
  /** Most points in a row within one set. */
  longest_run: number;
  zone_attack_distribution: ZoneCounts;
  zone_target_distribution: ZoneCounts;
}

export interface RallySummary {
  set_number: number;
  rally_number: number;
  start_t: number;
  end_t: number;
  serving_team: TeamId | null;
  point_winner: TeamId | null;
  is_sideout: boolean;
  touch_count: number;
  /** Set score after the rally. */
  score_team_a: number;
  score_team_b: number;
  /** The contact that decided the point, or the last contact when nobody scored. */
  terminal_event_id: string;
  terminal_play: string;
}

export interface SetSummary {
  set_number: number;
  team_a: number;
  team_b: number;
  /** Set only when the counted score is a legal finished set. */
  winner: TeamId | null;
}

/** What the advice looks at. Digs include free balls. The order breaks ties. */
export const SKILLS = ["serve", "receive", "attack", "dig", "block", "set", "fault"] as const;
export type Skill = (typeof SKILLS)[number];

export interface SkillCounts {
  /** Contacts of this skill, without uncertain ones that nobody checked. */
  attempts: number;
  /** How many of them went wrong. */
  trouble: number;
  /** Uncertain contacts that are not in the two counts above, and how many of those went wrong. */
  left_out: number;
  left_out_trouble: number;
}

/** What the next report needs to say whether a player's focus improved. */
export interface PlayerFocusLine {
  team: TeamId;
  /** From `playerKey`. */
  key: string;
  /** Whether there were enough plays for advice. */
  enough: boolean;
  /** The skill that cost the most, or null when nothing stood out. */
  focus: Skill | null;
  /** There may be a focus once the owner has checked the uncertain plays. */
  waiting: boolean;
  skills: Partial<Record<Skill, SkillCounts>>;
}

export interface MatchStats {
  /** Version of the calculation rules. See STATS_ENGINE_VERSION. */
  engine_version: number;
  sets: SetSummary[];
  sets_won: Record<TeamId, number>;
  teams: Record<TeamId, TeamStatSummary>;
  players: PlayerStatLine[];
  rallies: RallySummary[];
  focus: PlayerFocusLine[];
  coverage: {
    event_count: number;
    rally_count: number;
    /** Rallies where no contact says who won the point. */
    undecided_rallies: number;
    /** Uncertain contacts that nobody has checked yet. */
    low_confidence_count: number;
    average_confidence: number | null;
    corrected_count: number;
  };
}
