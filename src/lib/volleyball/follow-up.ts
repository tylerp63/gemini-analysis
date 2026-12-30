import { playerKey } from "./identity";
import { MIN_ATTEMPTS, MIN_CHANGE } from "./limits";
import type { MatchStats, Skill, SkillCounts, TeamId } from "./types";

export type Verdict = "better" | "same" | "worse" | "unclear";

type Shares = Pick<SkillCounts, "attempts" | "trouble">;

/**
 * Whether the share of trouble went down or up. The change has to be at least 10 points and larger than one standard
 * error, because small samples move on their own.
 */
function compareShares(last: Shares, now: Shares): Verdict {
  if (last.attempts < MIN_ATTEMPTS || now.attempts < MIN_ATTEMPTS) return "unclear";
  const change = now.trouble / now.attempts - last.trouble / last.attempts;
  const pooled = (now.trouble + last.trouble) / (now.attempts + last.attempts);
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / now.attempts + 1 / last.attempts));
  // The small margin keeps a change of exactly 10 points on the right side of rounding.
  if (Math.abs(change) < MIN_CHANGE - 1e-9 || Math.abs(change) < error) return "same";
  return change < 0 ? "better" : "worse";
}

/** Uncertain contacts are left out. If counting them would change the answer, there is no clear answer. */
export function compareCounts(last: SkillCounts, now: SkillCounts): Verdict {
  const all = (counts: SkillCounts): Shares => ({
    attempts: counts.attempts + counts.left_out,
    trouble: counts.trouble + counts.left_out_trouble,
  });
  const verdict = compareShares(last, now);
  return verdict === compareShares(all(last), all(now)) ? verdict : "unclear";
}

/** The focus of an earlier match, as the next report needs it. */
export interface LastFocus {
  match_id: string | null;
  title: string | null;
  date: string;
  skill: Skill;
  counts: SkillCounts;
}

export interface FollowUp {
  last: LastFocus;
  now: SkillCounts;
  verdict: Verdict;
}

const NO_ATTEMPTS: SkillCounts = { attempts: 0, trouble: 0, left_out: 0, left_out_trouble: 0 };

export function followUp(last: LastFocus, skills: Partial<Record<Skill, SkillCounts>>): FollowUp {
  const now = skills[last.skill] ?? NO_ATTEMPTS;
  return { last, now, verdict: compareCounts(last.counts, now) };
}

/** A finished match, with only the part of its stats that this needs. `matches` rows satisfy this. */
export interface FocusMatch {
  id: string;
  title: string | null;
  match_date: string | null;
  created_at: string;
  is_simulated: boolean;
  my_team: TeamId | null;
  my_player: string | null;
  focus: MatchStats["focus"] | null;
}

export interface FocusEntry {
  match_id: string;
  title: string | null;
  date: string;
  /** Why there is no focus, or `ready` when the match had enough plays. `waiting`: uncertain plays need a check first. */
  state: "ready" | "waiting" | "too_few" | "no_player" | "not_found";
  skill: Skill | null;
  counts: SkillCounts | null;
  /** How the focus before this match went in it. */
  followUp: FollowUp | null;
}

const dateOf = (match: Pick<FocusMatch, "match_date" | "created_at">) => match.match_date ?? match.created_at.slice(0, 10);

/** Oldest first: by match date, then by when it was added. */
export function byDate(a: FocusMatch, b: FocusMatch): number {
  return (
    dateOf(a).localeCompare(dateOf(b)) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  );
}

function focusLine(match: FocusMatch) {
  const key = playerKey(match.my_player);
  if (!match.my_team || !key) return null;
  return match.focus?.find((line) => line.team === match.my_team && line.key === key);
}

/** The focus this match set, or null when it set none. */
export function focusOf(match: FocusMatch): LastFocus | null {
  const line = focusLine(match);
  if (!line?.focus) return null;
  return {
    match_id: match.id,
    title: match.title,
    date: dateOf(match),
    skill: line.focus,
    counts: line.skills[line.focus] ?? NO_ATTEMPTS,
  };
}

/** Every match with its focus and how the one before it went. Oldest first. */
export function focusHistory(matches: readonly FocusMatch[]): FocusEntry[] {
  const last = new Map<boolean, LastFocus>();
  return [...matches].sort(byDate).map((match) => {
    const line = focusLine(match);
    const focus = focusOf(match);
    const before = last.get(match.is_simulated);
    if (focus) last.set(match.is_simulated, focus);
    return {
      match_id: match.id,
      title: match.title,
      date: dateOf(match),
      state: line === null ? "no_player" : !line ? "not_found" : !line.enough ? "too_few" : line.waiting ? "waiting" : "ready",
      skill: focus?.skill ?? null,
      counts: focus?.counts ?? null,
      followUp: before && line ? followUp(before, line.skills) : null,
    };
  });
}
