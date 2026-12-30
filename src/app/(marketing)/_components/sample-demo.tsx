"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { contactText, TeamSwatch } from "@/components/film/contact-label";
import {
  contactAt,
  groupByRally,
  LEAD_IN_SECONDS,
  NO_FILTER,
  rallyIndexAt,
} from "@/components/film/model/plays";
import { PlayerContext, usePlayer, usePlayerValue } from "@/components/film/player/context";
import { MatchPlayer } from "@/components/film/player/match-player";
import { ReportContext, type ReportContextValue } from "@/components/film/report-context";
import { SampleCourt } from "@/components/film/sample-court";
import { teamViews } from "@/components/film/types";
import { cn } from "@/components/ui";
import {
  computeMatchStats,
  formatTimestamp,
  SAMPLE_DURATION_SECONDS,
  sampleEvents,
  sampleMatch,
  scoreEvents,
  type TeamId,
} from "@/lib/volleyball";

const events = scoreEvents(sampleEvents);
const stats = computeMatchStats(sampleEvents);
const teams = teamViews(sampleMatch);
const rallies = groupByRally(events, stats.rallies);

const nothing = () => undefined;
const later = () => Promise.resolve();
const change = () => Promise.resolve(later);

/** The film room's own court component reads this. The front page only watches, so every action is empty. */
const report: ReportContextValue = {
  mode: "sample",
  match: {
    id: null,
    title: sampleMatch.title,
    match_date: null,
    window_start: 0,
    window_end: SAMPLE_DURATION_SECONDS,
    is_simulated: false,
    team_a: sampleMatch.team_a,
    team_b: sampleMatch.team_b,
    tactical_summary: sampleMatch.tactical_summary,
    my_team: null,
    my_player: null,
  },
  teams,
  events,
  stats,
  me: null,
  video: { type: "sample", offset: 0 },
  videoDeletedAt: null,
  canWatch: true,
  canEdit: false,
  edits: { events: sampleEvents, saving: false, create: change, update: change, remove: change, restore: later },
  skipBreaks: false,
  setSkipBreaks: nothing,
  filter: NO_FILTER,
  setFilter: nothing,
  showPlays: nothing,
  watch: nothing,
  editEvent: nothing,
  addEvent: nothing,
  confirmEvent: later,
  notMe: later,
  restoreEvent: later,
  lastFocus: null,
  choosePlayer: later,
  showContacts: nothing,
  openAdvice: nothing,
  reel: { clips: [], index: -1, start: nothing, stop: nothing },
};

/** Starts at the stuff block in rally 4, so the first picture shows a play. */
const OPENING_SECONDS = 22;

/** The sample match, running on the same parts as the real film room. */
export function SampleDemo() {
  const [player] = useState(() => new MatchPlayer({ offset: 0, start: OPENING_SECONDS }));
  return (
    <PlayerContext value={player}>
      <ReportContext value={report}>
        <figure className="overflow-hidden rounded-lg border border-line bg-surface">
          <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
            <Court />
            <RallyContacts />
          </div>
          <Scoresheet />
          <figcaption className="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
            Sample match. The rallies are invented and were tagged by hand to show the report. This is
            not real footage or an AI result.
          </figcaption>
        </figure>
      </ReportContext>
    </PlayerContext>
  );
}

function Court() {
  const player = usePlayer();
  const playing = usePlayerValue((state) => state.playing);
  const root = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  // Runs while it is in view, until the visitor takes over. It never starts when motion is turned off.
  useEffect(() => {
    if (!root.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (touched.current || !entry) return;
        if (entry.isIntersecting) player.play();
        else player.pause();
      },
      { threshold: 0.4 },
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [player]);

  const Icon = playing ? Pause : Play;
  return (
    <div ref={root} className="relative aspect-video overflow-hidden lg:aspect-auto lg:min-h-[27rem]">
      <div className="absolute inset-0">
        <SampleCourt />
      </div>
      <button
        type="button"
        aria-label={playing ? "Pause the sample" : "Play the sample"}
        onClick={() => {
          touched.current = true;
          player.toggle();
        }}
        className="absolute bottom-3 left-3 grid size-11 cursor-pointer place-items-center rounded-md bg-ink text-white hover:bg-accent"
      >
        <Icon aria-hidden="true" className="size-5" fill="currentColor" />
      </button>
    </div>
  );
}

function useRally() {
  const index = usePlayerValue((state) => Math.max(0, rallyIndexAt(stats.rallies, state.time)));
  return { index, rally: rallies[index]! };
}

function RallyContacts() {
  const player = usePlayer();
  const { rally } = useRally();
  const currentId = usePlayerValue((state) => contactAt(events, state.time)?.id ?? null);
  return (
    <div className="border-line max-lg:border-t lg:border-l">
      <h2 className="flex items-baseline justify-between px-4 pt-4 pb-2 sm:px-5">
        <span className="font-semibold">Rally {rally.rally.rally_number}</span>
        <span className="text-sm text-muted">
          {rally.rally.point_winner && `Point ${teams[rally.rally.point_winner].name}`}
        </span>
      </h2>
      {/* As tall as the longest rally, so the page does not move while it plays. */}
      <ol className="h-[19.75rem] sm:h-[21.5rem]">
        {rally.events.map((event) => (
          <li key={event.id}>
            <button
              type="button"
              aria-current={event.id === currentId || undefined}
              onClick={() => player.seek(event.t)}
              className={cn(
                "grid h-11 w-full cursor-pointer grid-cols-[3rem_1fr_auto] items-center gap-2 border-l-2 px-4 text-left text-sm focus-visible:-outline-offset-2 sm:h-12 sm:px-5",
                event.id === currentId
                  ? "border-ink bg-sunken font-medium"
                  : "border-transparent hover:bg-sunken",
              )}
            >
              <span className="tnum text-muted">{formatTimestamp(event.t)}</span>
              <span>{contactText(event)}</span>
              <span className="tnum flex items-center gap-1.5">
                <TeamSwatch team={event.team} />
                <span className="sr-only">{teams[event.team].name}</span>
                {event.player}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The running score, laid out like the sheet a scorekeeper fills in: one column for each rally. */
function Scoresheet() {
  const player = usePlayer();
  const { index } = useRally();
  const last = stats.rallies[stats.rallies.length - 1]!;
  const row = (team: TeamId) => (
    <div className="flex h-9 items-center gap-1.5 pr-2 text-sm font-medium sm:pr-4">
      <TeamSwatch team={team} />
      <abbr title={teams[team].name} className="no-underline">
        {teams[team].code}
      </abbr>
    </div>
  );
  return (
    <div className="flex items-stretch border-t border-line px-4 py-3 sm:px-5">
      <div className="shrink-0 pt-6">
        {row("team_a")}
        {row("team_b")}
      </div>
      <ol className="grid flex-1 grid-cols-8">
        {stats.rallies.map((rally, position) => {
          const winner = rally.point_winner;
          const score = winner === "team_b" ? rally.score_team_b : rally.score_team_a;
          const cell = (team: TeamId) => (
            <span className="grid h-9 place-items-center border-t border-l border-line">
              {winner === team && (
                <span
                  className={cn(
                    "tnum grid size-6 place-items-center text-xs font-semibold text-white sm:size-7 sm:text-sm",
                    team === "team_a" ? "rounded-sm bg-team-a" : "rounded-full bg-team-b",
                  )}
                >
                  {score}
                </span>
              )}
            </span>
          );
          return (
            <li key={rally.rally_number}>
              <button
                type="button"
                aria-current={position === index || undefined}
                onClick={() => {
                  player.seek(Math.max(0, rally.start_t - LEAD_IN_SECONDS));
                  player.play();
                }}
                className={cn(
                  "block w-full cursor-pointer hover:bg-sunken",
                  position === index && "bg-sunken",
                )}
              >
                <span className="sr-only">
                  {`Rally ${rally.rally_number}, ${teams.team_a.code} ${rally.score_team_a}, ${teams.team_b.code} ${rally.score_team_b}. Play it.`}
                </span>
                <span aria-hidden="true" className="block">
                  <span className="tnum block h-6 text-xs text-muted">{rally.rally_number}</span>
                  {cell("team_a")}
                  {cell("team_b")}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="grid shrink-0 grid-rows-2 border-l border-line pt-6 pl-3 text-2xl leading-9 font-semibold sm:pl-6 sm:text-3xl sm:leading-9">
        <span>
          <span className="sr-only">{teams.team_a.name} </span>
          {last.score_team_a}
        </span>
        <span>
          <span className="sr-only">{teams.team_b.name} </span>
          {last.score_team_b}
        </span>
      </div>
    </div>
  );
}
