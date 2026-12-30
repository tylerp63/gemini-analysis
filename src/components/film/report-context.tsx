"use client";

import { createContext, useContext } from "react";
import type { LastFocus, MatchStats, ScoredEvent, TeamId } from "@/lib/volleyball";
import type { PlayFilter } from "./model/plays";
import type { PlannedClip } from "./model/clips";
import type { FilmVideo, ReportEvent, ReportMatch, ReportMode, TeamViews } from "./types";
import type { Edits } from "./use-edits";

export interface ReportContextValue {
  mode: ReportMode;
  match: ReportMatch;
  teams: TeamViews;
  /** Match order, with the running score. */
  events: readonly ScoredEvent[];
  stats: MatchStats;
  /** The owner's own player on this match, when they said who they are. */
  me: { team: TeamId; key: string; label: string } | null;
  video: FilmVideo;
  /** When an uploaded file was deleted, or null. */
  videoDeletedAt: string | null;
  canWatch: boolean;
  canEdit: boolean;
  edits: Edits;
  /** Jump over the time between rallies while playing. */
  skipBreaks: boolean;
  setSkipBreaks(value: boolean): void;
  filter: PlayFilter;
  setFilter(filter: PlayFilter): void;
  /** Opens the film view narrowed to these plays. */
  showPlays(filter: Partial<PlayFilter>): void;
  /** Plays from just before this moment on the match timeline. */
  watch(time: number): void;
  editEvent(event: ReportEvent): void;
  addEvent(): void;
  confirmEvent(event: ReportEvent): Promise<void>;
  /** Takes the owner's number off a contact. */
  notMe(event: ReportEvent): Promise<void>;
  /** Back to the AI's version. */
  restoreEvent(event: ReportEvent): Promise<void>;
  /** The focus set by the owner's last match, for the follow-up. */
  lastFocus: LastFocus | null;
  /** Says who the owner is in this match. Rejects when it could not be saved. */
  choosePlayer(team: TeamId, player: string): Promise<void>;
  /** Opens the film view with exactly these contacts and plays them. */
  showContacts(label: string, ids: readonly string[]): void;
  openAdvice(): void;
  reel: {
    clips: readonly PlannedClip[];
    index: number;
    start(clips: readonly PlannedClip[]): void;
    stop(): void;
  };
}

export const ReportContext = createContext<ReportContextValue | null>(null);

export function useReport(): ReportContextValue {
  const value = useContext(ReportContext);
  if (!value) throw new Error("This component needs a ReportContext above it.");
  return value;
}
