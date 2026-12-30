import type { AnalysisResult } from "@/lib/contracts";
import type { VolleyballEvent } from "./types";

/**
 * The sample match: a short illustrated rally reel, not real footage or a real AI result. Screens that show
 * it must label it as a sample. The sample page draws these contacts on a court instead of playing a video.
 */

/** An illustrated clip with the same contacts. Only the simulated worker uses it, in place of an upload. */
export const SAMPLE_VIDEO_URL = "/sample/sample-match.mp4";
export const SAMPLE_DURATION_SECONDS = 48;

type SampleRow = Omit<VolleyballEvent, "seq" | "set_number" | "confidence" | "point_winner"> &
  Partial<Pick<VolleyballEvent, "point_winner">>;

// The sample was written by hand, so it carries no confidence values.
const rows: SampleRow[] = [
  { id: "sample-01", rally_number: 1, t: 1, team: "team_a", player: "#9 S", action: "serve", result: "in_play", zone_from: 1, zone_to: 5, description: "Jump float serve from Zone 1 targets left-back seam" },
  { id: "sample-02", rally_number: 1, t: 2.2, team: "team_b", player: "#3 L", action: "receive", result: "pass_3", zone_from: 5, zone_to: 3, description: "3-point dime pass by libero #3 right to target" },
  { id: "sample-03", rally_number: 1, t: 3.3, team: "team_b", player: "#11 S", action: "set", result: "assist", zone_from: 3, zone_to: 3, description: "Quick 31-tempo set to middle blocker in front of setter" },
  { id: "sample-04", rally_number: 1, t: 4.3, team: "team_b", player: "#15 MB", action: "attack", result: "kill", point_winner: "team_b", zone_from: 3, zone_to: 1, description: "Sharp 31 quick kill into deep Zone 1 corner before block closes" },
  { id: "sample-05", rally_number: 2, t: 6.2, team: "team_b", player: "#8 OH", action: "serve", result: "in_play", zone_from: 1, zone_to: 6, description: "Topspin jump serve driven heavy into middle back" },
  { id: "sample-06", rally_number: 2, t: 7.4, team: "team_a", player: "#2 L", action: "receive", result: "pass_2", zone_from: 6, zone_to: 2, description: "Controlled 2-point platform pass slightly right of center" },
  { id: "sample-07", rally_number: 2, t: 8.5, team: "team_a", player: "#9 S", action: "set", result: "in_play", zone_from: 2, zone_to: 4, description: "High tempo outside set to left pin Zone 4" },
  { id: "sample-08", rally_number: 2, t: 9.5, team: "team_a", player: "#12 OH", action: "attack", result: "in_play", zone_from: 4, zone_to: 5, description: "Cross-court swing slowed by SRV back-row defense" },
  { id: "sample-09", rally_number: 2, t: 10.2, team: "team_b", player: "#3 L", action: "dig", result: "dig_success", zone_from: 5, zone_to: 6, description: "Reaction dig pops ball high; SRV forced to send freeball over" },
  { id: "sample-10", rally_number: 2, t: 11.1, team: "team_a", player: "#9 S", action: "set", result: "assist", zone_from: 3, zone_to: 2, description: "Transition back-set against single blocker on right pin" },
  { id: "sample-11", rally_number: 2, t: 12, team: "team_a", player: "#7 OPP", action: "attack", result: "kill", point_winner: "team_a", zone_from: 2, zone_to: 2, description: "Down-the-line opposite kill beats late block rotation" },
  { id: "sample-12", rally_number: 3, t: 14.2, team: "team_a", player: "#12 OH", action: "serve", result: "ace", point_winner: "team_a", zone_from: 1, zone_to: 5, description: "Short-drop tactical float clips tape and falls untouched in Zone 4/5 seam" },
  { id: "sample-13", rally_number: 4, t: 18, team: "team_a", player: "#12 OH", action: "serve", result: "in_play", zone_from: 1, zone_to: 1, description: "Deep line float forces SRV opposite to pass on the move" },
  { id: "sample-14", rally_number: 4, t: 19.3, team: "team_b", player: "#10 OPP", action: "receive", result: "pass_1", zone_from: 1, zone_to: 6, description: "1-point out-of-system pass 12 feet off the net" },
  { id: "sample-15", rally_number: 4, t: 20.6, team: "team_b", player: "#3 L", action: "set", result: "in_play", zone_from: 6, zone_to: 4, description: "Libero bump-sets predictable high ball to left pin" },
  { id: "sample-16", rally_number: 4, t: 21.9, team: "team_b", player: "#8 OH", action: "attack", result: "blocked", zone_from: 4, zone_to: 2, description: "Heavy angle swing into formed double block" },
  { id: "sample-17", rally_number: 4, t: 22.2, team: "team_a", player: "#14 MB", action: "block", result: "stuff_block", point_winner: "team_a", zone_from: 2, zone_to: 4, description: "#14 MB seals seam and roofs #8 straight down inside 3m line" },
  { id: "sample-18", rally_number: 5, t: 25, team: "team_a", player: "#12 OH", action: "serve", result: "error", point_winner: "team_b", zone_from: 1, zone_to: 5, description: "Aggressive jump float drifts 30cm long past endline" },
  { id: "sample-19", rally_number: 6, t: 28, team: "team_b", player: "#15 MB", action: "serve", result: "in_play", zone_from: 6, zone_to: 5, description: "Flat float serve into left-back pocket" },
  { id: "sample-20", rally_number: 6, t: 29.3, team: "team_a", player: "#12 OH", action: "receive", result: "pass_3", zone_from: 5, zone_to: 3, description: "3-point pass freezes middle blocker in system" },
  { id: "sample-21", rally_number: 6, t: 30.5, team: "team_a", player: "#9 S", action: "set", result: "assist", zone_from: 3, zone_to: 6, description: "Deceptive pipe tempo set to back-row attacker in Zone 6" },
  { id: "sample-22", rally_number: 6, t: 31.6, team: "team_a", player: "#6 OH", action: "attack", result: "kill", point_winner: "team_a", zone_from: 6, zone_to: 6, description: "Explosive back-row pipe kill splits split-block into deep Zone 6" },
  { id: "sample-23", rally_number: 7, t: 34, team: "team_a", player: "#14 MB", action: "serve", result: "in_play", zone_from: 1, zone_to: 6, description: "Deep float pushes SRV passer back near baseline" },
  { id: "sample-24", rally_number: 7, t: 35.3, team: "team_b", player: "#8 OH", action: "receive", result: "pass_2", zone_from: 6, zone_to: 2, description: "2-point pass to right front" },
  { id: "sample-25", rally_number: 7, t: 36.5, team: "team_b", player: "#11 S", action: "set", result: "in_play", zone_from: 2, zone_to: 2, description: "Back-set to opposite on right pin" },
  { id: "sample-26", rally_number: 7, t: 37.8, team: "team_b", player: "#10 OPP", action: "attack", result: "error", point_winner: "team_a", zone_from: 2, zone_to: 1, description: "Sharp line attempt misses wide of antenna without block touch" },
  { id: "sample-27", rally_number: 8, t: 40, team: "team_a", player: "#14 MB", action: "serve", result: "in_play", zone_from: 1, zone_to: 5, description: "Float serve to Zone 5" },
  { id: "sample-28", rally_number: 8, t: 41.2, team: "team_b", player: "#3 L", action: "receive", result: "pass_3", zone_from: 5, zone_to: 3, description: "3-point pass on the money" },
  { id: "sample-29", rally_number: 8, t: 42.2, team: "team_b", player: "#11 S", action: "set", result: "in_play", zone_from: 3, zone_to: 4, description: "Shoot set to left pin" },
  { id: "sample-30", rally_number: 8, t: 43.1, team: "team_a", player: "#7 OPP", action: "block", result: "block_touch", zone_from: 2, zone_to: 6, description: "Soft block touch slows attack speed for backcourt transition" },
  { id: "sample-31", rally_number: 8, t: 44, team: "team_a", player: "#2 L", action: "dig", result: "dig_success", zone_from: 6, zone_to: 4, description: "Dig kept alive, PCV sends high emergency ball over" },
  { id: "sample-32", rally_number: 8, t: 44.9, team: "team_b", player: "#11 S", action: "set", result: "assist", zone_from: 3, zone_to: 4, description: "Fast second-chance set back to #8 OH before block resets" },
  { id: "sample-33", rally_number: 8, t: 45.9, team: "team_b", player: "#8 OH", action: "attack", result: "kill", point_winner: "team_b", zone_from: 4, zone_to: 4, description: "High-hands tool off outside blocker into deep left corner" },
];

export const sampleEvents: VolleyballEvent[] = rows.map((row, index) => ({
  point_winner: null,
  confidence: null,
  ...row,
  seq: index + 1,
  set_number: 1,
}));

export const sampleMatch = {
  title: "Pacific Coast VC vs. Sierra Ridge VC",
  team_a: {"name":"Pacific Coast VC","short_code":"PCV","jersey_color":"Teal","initial_court_side":"near"},
  team_b: {"name":"Sierra Ridge VC","short_code":"SRV","jersey_color":"Red","initial_court_side":"far"},
  tactical_summary: {
    headline: "Pacific Coast serves at the seams and blocks well on the pins to take an early 5-3 lead.",
    team_a_strengths: [
      "A 2.50 pass rating keeps setter #9 in system, with options on the right pin and out of the back row.",
      "Float serves at the zone 4/5 seam bring one ace. A deep line serve sets up a stuff block.",
      "Both receiving rallies end in a sideout, with no attack errors.",
    ],
    team_b_strengths: [
      "Libero #3 passes two perfect balls when served in zone 5.",
      "The quick middle set from #11 to #15 scores when the pass reaches the target.",
    ],
    key_adjustments: [
      "Sierra Ridge: move #3 half a step toward the zone 4/5 seam when #12 serves.",
      "Sierra Ridge: #10 can swing higher and cross-court when out of system instead of pressing the line.",
      "Pacific Coast: keep serving deep zone 1 at the Sierra Ridge opposite.",
    ],
    match_notes: "Sample report for a short illustrated rally reel.",
  },
  duration_seconds: SAMPLE_DURATION_SECONDS,
} satisfies Omit<AnalysisResult, "events" | "playback_key">;
