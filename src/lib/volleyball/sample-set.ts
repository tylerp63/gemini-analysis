import type { LastFocus } from "./follow-up";
import { sampleEvents, sampleMatch } from "./sample-match";
import type { EventAction, EventResult, TeamId, VolleyballEvent } from "./types";

/**
 * The first set of the sample match in full. It starts with the eight rallies of `sample-match.ts` and goes on to 25
 * points, so that there are enough plays for advice. Written by hand, like the start: no real footage or AI result.
 */

const PLAYERS: Record<string, [TeamId, string]> = {
  a2: ["team_a", "#2 L"],
  a6: ["team_a", "#6 OH"],
  a7: ["team_a", "#7 OPP"],
  a9: ["team_a", "#9 S"],
  a12: ["team_a", "#12 OH"],
  a14: ["team_a", "#14 MB"],
  b3: ["team_b", "#3 L"],
  b5: ["team_b", "#5 MB"],
  b8: ["team_b", "#8 OH"],
  b10: ["team_b", "#10 OPP"],
  b11: ["team_b", "#11 S"],
  b15: ["team_b", "#15 MB"],
};

const PLAYS: Record<string, [EventAction, EventResult]> = {
  serve: ["serve", "in_play"],
  miss: ["serve", "error"],
  pass3: ["receive", "pass_3"],
  pass2: ["receive", "pass_2"],
  pass1: ["receive", "pass_1"],
  pass0: ["receive", "pass_0"],
  shank: ["receive", "error"],
  set: ["set", "in_play"],
  assist: ["set", "assist"],
  hit: ["attack", "in_play"],
  kill: ["attack", "kill"],
  out: ["attack", "error"],
  stuffed: ["attack", "blocked"],
  stuff: ["block", "stuff_block"],
  dig: ["dig", "dig_success"],
};

/** Who wins, then "player play from-to" for each contact. */
const RALLIES: [TeamId, string][] = [
  ["team_b", "b10 serve 1-5, a12 pass1 5-4, a9 set 4-4, a6 out 4-5"],
  ["team_b", "b10 serve 1-5, a12 shank 5-1"],
  ["team_a", "b10 serve 1-6, a2 pass3 6-3, a9 assist 3-3, a14 kill 3-5"],
  ["team_b", "a7 serve 1-5, b3 pass3 5-3, b11 assist 3-3, b15 kill 3-6"],
  ["team_a", "b3 serve 1-6, a6 pass2 6-2, a9 set 2-2, a7 hit 2-5, b3 dig 5-3, b11 set 3-4, b8 hit 4-5, a12 dig 5-3, a9 assist 3-2, a7 kill 2-1"],
  ["team_a", "a6 serve 1-6, b8 pass2 6-3, b11 set 3-2, b10 stuffed 2-4, a14 stuff 3-2"],
  ["team_b", "a6 serve 1-5, b3 pass3 5-3, b11 assist 3-4, b8 kill 4-1"],
  ["team_b", "b11 serve 1-6, a12 pass0 6-3, b15 kill 3-6"],
  ["team_a", "b11 serve 1-5, a12 pass3 5-3, a9 assist 3-4, a12 kill 4-5"],
  ["team_a", "a2 serve 1-1, b10 pass1 1-6, b3 set 6-4, b8 out 4-1"],
  ["team_a", "a2 serve 1-5, b3 pass2 5-3, b11 set 3-4, b8 hit 4-6, a2 dig 6-3, a9 assist 3-4, a12 kill 4-1"],
  ["team_b", "a2 miss 1-6"],
  ["team_a", "b5 serve 1-6, a2 pass2 6-3, a9 assist 3-4, a12 kill 4-6"],
  ["team_b", "a9 serve 1-6, b8 pass2 6-3, b11 assist 3-3, b15 kill 3-1"],
  ["team_b", "b8 serve 1-5, a12 pass1 5-6, a9 set 6-2, a7 hit 2-5, b3 dig 5-3, b11 assist 3-4, b8 kill 4-5"],
  ["team_a", "b8 miss 1-5"],
  ["team_a", "a12 serve 1-5, b3 pass1 5-6, b11 set 6-2, b10 out 2-1"],
  ["team_a", "a12 serve 1-6, b8 pass2 6-3, b11 set 3-4, b8 stuffed 4-2, a14 stuff 3-4"],
  ["team_a", "a12 serve 1-1, b10 pass1 1-6, b3 set 6-4, b8 hit 4-5, a12 dig 5-3, a9 assist 3-4, a6 kill 4-1"],
  ["team_b", "a12 serve 1-5, b3 pass3 5-3, b11 assist 3-3, b15 kill 3-5"],
  ["team_b", "b15 serve 1-5, a12 shank 5-5"],
  ["team_a", "b15 serve 1-6, a6 pass2 6-3, a9 set 3-4, a12 hit 4-5, b3 dig 5-3, b11 set 3-2, b10 out 2-6"],
  ["team_b", "a14 serve 1-5, b3 pass3 5-3, b11 assist 3-4, b8 kill 4-6"],
  ["team_a", "b10 serve 1-6, a2 pass3 6-3, a9 assist 3-3, a14 kill 3-1"],
  ["team_a", "a7 serve 1-1, b10 pass1 1-6, b3 set 6-4, b8 hit 4-5, a6 dig 5-3, a9 assist 3-2, a7 kill 2-5"],
  ["team_b", "a7 miss 1-5"],
  ["team_a", "b3 serve 1-5, a12 pass3 5-3, a9 assist 3-4, a12 kill 4-1"],
  ["team_b", "a6 serve 1-6, b8 pass2 6-3, b11 assist 3-2, b10 kill 2-5"],
  ["team_b", "b11 serve 1-5, a12 pass1 5-6, a2 set 6-4, a12 stuffed 4-2, b15 stuff 3-4"],
  ["team_a", "b11 serve 1-6, a2 pass2 6-3, a9 assist 3-4, a6 kill 4-6"],
  ["team_a", "a2 serve 1-5, b3 pass2 5-3, b11 set 3-3, b15 hit 3-5, a12 dig 5-3, a9 assist 3-4, a12 kill 4-5"],
  ["team_b", "a2 serve 1-5, b3 pass3 5-3, b11 assist 3-4, b8 kill 4-1"],
  ["team_a", "b5 serve 1-5, a12 pass3 5-3, a9 assist 3-2, a7 kill 2-6"],
  ["team_b", "a9 serve 1-5, b3 pass3 5-3, b11 assist 3-3, b15 kill 3-5"],
  ["team_b", "b8 serve 1-6, a6 pass2 6-3, a9 set 3-4, a12 out 4-1"],
  ["team_a", "b8 serve 1-6, a2 pass2 6-3, a9 assist 3-4, a12 kill 4-6"],
  ["team_b", "a12 miss 1-6"],
  ["team_a", "b15 serve 1-5, a12 pass2 5-3, a9 assist 3-3, a14 kill 3-5"],
];

const BREAK_SECONDS = 3;
const CONTACT_SECONDS = 1.1;
const FIRST_RALLY = Math.max(...sampleEvents.map((event) => event.rally_number)) + 1;

function writeRallies(): VolleyballEvent[] {
  const events: VolleyballEvent[] = [];
  let seq = sampleEvents.length;
  let t = sampleEvents.at(-1)!.t;
  for (const [index, [winner, text]] of RALLIES.entries()) {
    const contacts = text.split(", ").map((part) => part.split(" "));
    t += BREAK_SECONDS;
    for (const [position, [who, play, zones]] of contacts.entries()) {
      const [team, player] = PLAYERS[who!]!;
      const [action, result] = PLAYS[play!]!;
      const [from, to] = zones!.split("-").map(Number);
      seq += 1;
      if (position > 0) t += CONTACT_SECONDS;
      events.push({
        id: `sample-${seq}`,
        set_number: 1,
        rally_number: FIRST_RALLY + index,
        seq,
        t: Math.round(t * 10) / 10,
        team,
        player,
        action,
        result,
        point_winner: position === contacts.length - 1 ? winner : null,
        zone_from: from!,
        zone_to: to!,
        description: "",
        confidence: null,
      });
    }
  }
  return events;
}

export const sampleSetEvents: VolleyballEvent[] = [...sampleEvents, ...writeRallies()];
export const SAMPLE_SET_SECONDS = Math.ceil(sampleSetEvents.at(-1)!.t + 3);

export const sampleSet = {
  ...sampleMatch,
  tactical_summary: {
    headline: "Pacific Coast leads from the first rallies and takes the set 25-21.",
    team_a_strengths: [
      "Outside hitter #12 scores from the left side when the pass reaches setter #9.",
      "#14 closes the block in the middle and turns it into points.",
    ],
    team_b_strengths: [
      "The quick middle set from #11 to #15 scores when the pass is good.",
      "Serves to zone 5 pull Pacific Coast out of its offense.",
    ],
    key_adjustments: [
      "Pacific Coast: help #12 in serve receive in zone 5.",
      "Sierra Ridge: get #10 more help when the serve goes deep to zone 1.",
    ],
    match_notes: "Sample report for an invented set.",
  },
  duration_seconds: SAMPLE_SET_SECONDS,
};

/** An invented earlier match, so that the sample can show a follow-up. */
export const sampleLastFocus: LastFocus = {
  match_id: null,
  title: "An earlier sample match",
  date: "2026-12-05",
  skill: "serve",
  counts: { attempts: 12, trouble: 6, left_out: 0, left_out_trouble: 0 },
};
