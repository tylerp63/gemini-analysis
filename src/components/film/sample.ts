import {
  SAMPLE_DURATION_SECONDS,
  sampleEvents,
  sampleMatch,
} from "@/lib/volleyball";
import type { ReportProps } from "./report";

/** The sample report. It is shown the way player #12 would see it. */
export const sampleReport: ReportProps = {
  mode: "sample",
  video: { type: "sample", offset: 0 },
  events: sampleEvents,
  match: {
    id: null,
    title: sampleMatch.title,
    match_date: null,
    window_start: 0,
    window_end: SAMPLE_DURATION_SECONDS,
    is_simulated: false,
    // The animated court is drawn in the report's own team colors.
    team_a: { ...sampleMatch.team_a, jersey_color: "Blue" },
    team_b: { ...sampleMatch.team_b, jersey_color: "Orange" },
    tactical_summary: sampleMatch.tactical_summary,
    my_team: "team_a",
    my_player: "#12",
  },
};
