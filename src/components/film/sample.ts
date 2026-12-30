import {
  SAMPLE_DURATION_SECONDS,
  SAMPLE_SET_SECONDS,
  sampleEvents,
  sampleLastFocus,
  sampleMatch,
  sampleSet,
  sampleSetEvents,
} from "@/lib/volleyball";
import type { ReportProps } from "./report";

/** The first rallies of the sample as a report. It is shown the way player #12 would see it. */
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

/** The whole first set, which is enough for advice, with an invented earlier match to follow up on. */
export const sampleSetReport: ReportProps = {
  ...sampleReport,
  events: sampleSetEvents,
  match: {
    ...sampleReport.match,
    title: sampleSet.title,
    window_end: SAMPLE_SET_SECONDS,
    tactical_summary: sampleSet.tactical_summary,
  },
  extras: { highlights: [], shareLinks: [], lastFocus: sampleLastFocus },
};
