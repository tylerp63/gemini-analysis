import type { RallySummary, TeamId } from "@/lib/volleyball";

export interface SetFlow {
  set_number: number;
  rallies: RallySummary[];
  /** Team A's lead before the first rally and after each one. */
  lead: number[];
  /** The largest lead either way, and at least 3. */
  extent: number;
  final: { team_a: number; team_b: number };
}

export function setFlows(rallies: readonly RallySummary[]): SetFlow[] {
  const flows: SetFlow[] = [];
  for (const rally of rallies) {
    let flow = flows.at(-1);
    if (!flow || flow.set_number !== rally.set_number) {
      flow = {
        set_number: rally.set_number,
        rallies: [],
        lead: [0],
        extent: 3,
        final: { team_a: 0, team_b: 0 },
      };
      flows.push(flow);
    }
    const lead = rally.score_team_a - rally.score_team_b;
    flow.rallies.push(rally);
    flow.lead.push(lead);
    flow.extent = Math.max(flow.extent, Math.abs(lead));
    flow.final = { team_a: rally.score_team_a, team_b: rally.score_team_b };
  }
  return flows;
}

export interface Run {
  team: TeamId;
  points: number;
  set_number: number;
  start_t: number;
  from: { team_a: number; team_b: number };
  to: { team_a: number; team_b: number };
}

/** Runs of `minimum` points or more, longest first. A rally nobody won does not break a run. */
export function longestRuns(rallies: readonly RallySummary[], minimum = 3, count = 6): Run[] {
  const runs: Run[] = [];
  let current: Run | undefined;
  let score = { team_a: 0, team_b: 0 };
  let set: number | null = null;
  for (const rally of rallies) {
    if (rally.set_number !== set) {
      set = rally.set_number;
      score = { team_a: 0, team_b: 0 };
      current = undefined;
    }
    const after = { team_a: rally.score_team_a, team_b: rally.score_team_b };
    if (rally.point_winner) {
      if (current?.team === rally.point_winner) {
        current.points += 1;
        current.to = after;
      } else {
        current = {
          team: rally.point_winner,
          points: 1,
          set_number: rally.set_number,
          start_t: rally.start_t,
          from: score,
          to: after,
        };
        runs.push(current);
      }
    }
    score = after;
  }
  return runs
    .filter((run) => run.points >= minimum)
    .sort((a, b) => b.points - a.points || a.start_t - b.start_t)
    .slice(0, count);
}
