"use client";

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cn, useToast } from "@/components/ui";
import type { CreateEventBody, HighlightRow, ShareLinkUserRow } from "@/lib/contracts";
import { computeMatchStats, playerKey, scoreEvents } from "@/lib/volleyball";
import { errorMessage } from "@/lib/api-client";
import { CourtView } from "./court-view";
import { DetailsDialog } from "./details-dialog";
import { EventDialog, type EventDraft } from "./event-dialog";
import { HighlightsView, useHighlightPolling } from "./highlights-view";
import { type PlannedClip, reelStep } from "./model/clips";
import { changedFields } from "./model/edits";
import { contactAt, LEAD_IN_SECONDS, nextRallyNumber, NO_FILTER, type PlayFilter, skipDeadTime } from "./model/plays";
import { MomentumView } from "./momentum-view";
import { NotesView } from "./notes-view";
import { PlaysView } from "./plays-view";
import { PlayerContext } from "./player/context";
import { MatchPlayer } from "./player/match-player";
import { ReportContext, type ReportContextValue } from "./report-context";
import { ReportActions, ReportHeader } from "./report-header";
import { ShareDialog } from "./share-dialog";
import { Stage, type StageLayout } from "./stage";
import { StatsView } from "./stats-view";
import { type FilmVideo, type OwnerExtras, type ReportEvent, type ReportMatch, type ReportMode, teamViews } from "./types";
import { useEdits } from "./use-edits";

const VIEWS = [
  { id: "film", label: "Film", wide: false },
  { id: "stats", label: "Stats", wide: true },
  { id: "court", label: "Court", wide: false },
  { id: "momentum", label: "Momentum", wide: true },
  { id: "notes", label: "Notes", wide: true },
  { id: "highlights", label: "Highlights", wide: false },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

export interface ReportProps {
  mode: ReportMode;
  match: ReportMatch;
  events: readonly ReportEvent[];
  video: FilmVideo;
  videoDeletedAt?: string | null;
  extras?: OwnerExtras;
}

export function Report({ mode, match: initialMatch, events: initialEvents, video, videoDeletedAt = null, extras }: ReportProps) {
  const { toast } = useToast();
  const [match, setMatch] = useState(initialMatch);
  const [player] = useState(
    () => new MatchPlayer({ offset: "offset" in video ? video.offset : 0, start: match.window_start }),
  );
  const edits = useEdits(initialEvents, mode === "owner" ? match.id : null);
  const events = useMemo(() => scoreEvents(edits.events), [edits.events]);
  const stats = useMemo(() => computeMatchStats(edits.events), [edits.events]);
  const teams = useMemo(() => teamViews(match), [match]);
  const canWatch = video.type !== "none";
  const canEdit = mode !== "shared";

  const [view, setView] = useView();
  const [filter, setFilter] = useState<PlayFilter>(NO_FILTER);
  const [skipBreaks, setSkipBreaks] = useState(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [sharing, setSharing] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [highlights, setHighlights] = useState<HighlightRow[]>(extras?.highlights ?? []);
  const [shareLinks, setShareLinks] = useState<ShareLinkUserRow[]>(extras?.shareLinks ?? []);
  const [docked, setDocked] = useState(false);
  const [reelClips, setReelClips] = useState<readonly PlannedClip[]>([]);
  const [reelIndex, setReelIndex] = useState(0);
  useHighlightPolling(mode === "owner" ? match.id : null, highlights, setHighlights);

  const me = useMemo(() => {
    const key = playerKey(match.my_player);
    if (!match.my_team || !key) return null;
    const line = stats.players.find((other) => other.team === match.my_team && other.key === key);
    return { team: match.my_team, key, label: line?.player ?? match.my_player! };
  }, [match.my_team, match.my_player, stats.players]);

  const stopReel = useCallback(() => {
    setReelClips([]);
    setReelIndex(0);
  }, []);

  const watch = useCallback(
    (time: number) => {
      stopReel();
      setDocked(true);
      player.seek(Math.max(match.window_start, time - LEAD_IN_SECONDS), { play: true });
    },
    [player, match.window_start, stopReel],
  );

  // --- Corrections -----------------------------------------------------------------------------------------

  const save = useCallback(
    async (event: ReportEvent | null, values: CreateEventBody) => {
      try {
        if (!event) {
          await edits.create(values);
          toast("Contact added.");
          return;
        }
        const patch = changedFields(event, values);
        if (!patch) return;
        await edits.update(event, patch);
        toast("Saved. The totals are updated.");
      } catch (error) {
        toast({
          message: `Not saved, so the report is back as it was. ${errorMessage(error)}`,
          tone: "danger",
          action: { label: "Edit again", onClick: () => setDraft({ event, values }) },
        });
      }
    },
    [edits, toast],
  );

  const remove = useCallback(
    async (event: ReportEvent) => {
      try {
        await edits.remove(event);
        toast("Contact deleted.");
      } catch (error) {
        toast({ message: `Not deleted, so it is back in the list. ${errorMessage(error)}`, tone: "danger" });
      }
    },
    [edits, toast],
  );

  const confirmEvent = useCallback(
    async (event: ReportEvent) => {
      try {
        // Saving the same note marks the contact as checked without changing it.
        await edits.update(event, { description: event.description });
      } catch (error) {
        toast({ message: `Not saved. ${errorMessage(error)}`, tone: "danger" });
      }
    },
    [edits, toast],
  );

  const editEvent = useCallback(
    (shown: ReportEvent) => {
      // The list shows worked-out point winners. The form must start from what is stored.
      const event = edits.events.find((other) => other.id === shown.id);
      if (!event) return;
      player.pause();
      setDraft({
        event,
        values: {
          set_number: event.set_number,
          rally_number: event.rally_number,
          t: event.t,
          team: event.team,
          player: event.player,
          action: event.action,
          result: event.result,
          point_winner: event.point_winner,
          zone_from: event.zone_from,
          zone_to: event.zone_to,
          description: event.description,
        },
      });
    },
    [edits.events, player],
  );

  const addEvent = useCallback(() => {
    player.pause();
    const { time } = player.getSnapshot();
    const last = contactAt(events, time);
    const rally = last && stats.rallies.find((item) => item.set_number === last.set_number && item.rally_number === last.rally_number);
    // Long after a finished rally, the new contact most likely starts the next one.
    const startsNext = Boolean(rally?.point_winner && time > rally.end_t + 4);
    // Before the first contact, it is a rally that was missed at the start.
    const first = last ? undefined : stats.rallies[0];
    setDraft({
      event: null,
      values: {
        set_number: last?.set_number ?? first?.set_number ?? 1,
        rally_number:
          last && startsNext
            ? nextRallyNumber(stats.rallies, last.set_number, last.rally_number)
            : first
              ? nextRallyNumber(stats.rallies, first.set_number, 0)
              : (last?.rally_number ?? 1),
        t: Math.min(match.window_end, Math.max(match.window_start, Math.round(time * 10) / 10)),
        team: me?.team ?? "team_a",
        player: me?.label ?? null,
        action: startsNext || first ? "serve" : "attack",
        result: "in_play",
        point_winner: null,
        zone_from: null,
        zone_to: null,
        description: "",
      },
    });
  }, [player, events, stats.rallies, match.window_start, match.window_end, me]);

  // --- Playback helpers ------------------------------------------------------------------------------------

  const onTime = useEffectEvent(() => {
    const { time, playing } = player.getSnapshot();
    if (reelClips.length > 0) {
      const step = reelStep(reelClips, reelIndex, time);
      if (step.action === "next") {
        setReelIndex(step.index);
        player.seek(reelClips[step.index]!.start);
      } else if (step.action === "end") {
        // Finished the last clip: stop there. Moved away by hand: keep playing.
        if (time < reelClips[reelIndex]!.end + 2 && time >= reelClips[reelIndex]!.end) player.pause();
        stopReel();
      }
      return;
    }
    if (!playing || !skipBreaks) return;
    const target = skipDeadTime(stats.rallies, time);
    if (target !== null) player.seek(target);
  });
  useEffect(() => player.subscribe(onTime), [player]);

  const onShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (!canWatch || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // Keys belong to the control that has focus. Only the page itself and the video area give them to us.
    if (target !== document.body && !target.closest("[data-film-stage]")) return;
    const isButton = target.closest("button, select, input, a") !== null;
    if (event.key === " " && !isButton) player.toggle();
    else if (event.key === "ArrowLeft") player.skip(-3);
    else if (event.key === "ArrowRight") player.skip(3);
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onShortcut(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // --- Views -----------------------------------------------------------------------------------------------

  const wide = VIEWS.find((item) => item.id === view)!.wide;
  const openView = useCallback(
    (next: ViewId) => {
      // A video that is playing follows along in a corner. A paused one stays behind.
      setDocked(player.getSnapshot().playing);
      setView(next);
    },
    [player, setView],
  );
  const layout: StageLayout = !wide ? "inline" : docked && canWatch ? "docked" : "hidden";

  const showPlays = useCallback(
    (patch: Partial<PlayFilter>) => {
      setFilter({ ...NO_FILTER, ...patch });
      openView("film");
      window.scrollTo({ top: 0 });
    },
    [openView],
  );

  const startReel = useCallback(
    (clips: readonly PlannedClip[]) => {
      const first = clips[0];
      if (!first) return;
      player.seek(first.start, { play: true });
      setReelIndex(0);
      setReelClips(clips);
    },
    [player],
  );

  const context: ReportContextValue = {
    mode,
    match,
    teams,
    events,
    stats,
    me,
    video,
    videoDeletedAt,
    canWatch,
    canEdit,
    edits,
    skipBreaks,
    setSkipBreaks,
    filter,
    setFilter,
    showPlays,
    watch,
    editEvent,
    addEvent,
    confirmEvent,
    reel: { clips: reelClips, index: reelIndex, start: startReel, stop: stopReel },
  };

  return (
    <PlayerContext value={player}>
      <ReportContext value={context}>
        <div className="page grid grid-cols-1 gap-5 pt-6 pb-16 sm:pt-8">
          <ReportHeader />
          <div className="flex flex-col-reverse gap-x-6 lg:flex-row lg:items-center lg:justify-between lg:border-b lg:border-line">
            <ViewTabs view={view} onChange={openView} />
            {mode === "owner" && (
              <div className="-ml-3 lg:-mr-3 lg:ml-0">
                <ReportActions onShare={() => setSharing(true)} onDetails={() => setEditingDetails(true)} />
              </div>
            )}
          </div>
          <div
            id="report-panel"
            role="tabpanel"
            aria-labelledby={`report-tab-${view}`}
            className={cn(
              "min-w-0",
              !wide && "grid grid-cols-1 gap-x-8 gap-y-4",
              !wide && (canWatch ? "lg:grid-cols-[minmax(0,1fr)_23rem]" : "max-w-3xl"),
            )}
          >
            <Stage
              layout={layout}
              onCloseDock={() => {
                player.pause();
                setDocked(false);
              }}
            />
            <div className={cn("min-w-0", layout === "docked" && "lg:pb-64")}>
              {view === "film" && <PlaysView />}
              {view === "stats" && <StatsView />}
              {view === "court" && <CourtView />}
              {view === "momentum" && <MomentumView />}
              {view === "notes" && <NotesView />}
              {view === "highlights" && <HighlightsView highlights={highlights} onHighlights={setHighlights} />}
            </div>
          </div>
        </div>
        {canEdit && <EventDialog draft={draft} onClose={() => setDraft(null)} onSave={save} onDelete={remove} />}
        {mode === "owner" && (
          <>
            <ShareDialog open={sharing} onClose={() => setSharing(false)} links={shareLinks} onLinks={setShareLinks} />
            <DetailsDialog
              open={editingDetails}
              onClose={() => setEditingDetails(false)}
              onSaved={(patch) => setMatch((current) => ({ ...current, ...patch }))}
            />
          </>
        )}
      </ReportContext>
    </PlayerContext>
  );
}

function ViewTabs({ view, onChange }: { view: ViewId; onChange: (view: ViewId) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const index = VIEWS.findIndex((item) => item.id === view);
    const next = {
      ArrowRight: (index + 1) % VIEWS.length,
      ArrowLeft: (index - 1 + VIEWS.length) % VIEWS.length,
      Home: 0,
      End: VIEWS.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(VIEWS[next]!.id);
    list.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  };
  // On phones the row scrolls sideways. Keep the chosen tab in sight.
  useEffect(() => {
    const box = list.current;
    const tab = box?.querySelector<HTMLElement>("[aria-selected=true]");
    if (!box || !tab) return;
    box.scrollLeft = tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2;
  }, [view]);

  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Report sections"
      onKeyDown={onKeyDown}
      className="relative -mx-4 flex gap-1 overflow-x-auto border-line px-4 [scrollbar-width:none] max-lg:border-b sm:mx-0 sm:px-0 lg:-mb-px"
    >
      {VIEWS.map((item) => {
        const selected = item.id === view;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`report-tab-${item.id}`}
            aria-selected={selected}
            aria-controls="report-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            className={cn(
              "min-h-11 shrink-0 cursor-pointer border-b-2 px-3 text-sm font-medium transition-colors focus-visible:-outline-offset-2",
              selected ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

const VIEW_CHANGE = "film:view";
const subscribeView = (listener: () => void) => {
  window.addEventListener("popstate", listener);
  window.addEventListener(VIEW_CHANGE, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(VIEW_CHANGE, listener);
  };
};
function readView(): ViewId {
  const name = new URLSearchParams(window.location.search).get("view");
  return VIEWS.find((item) => item.id === name)?.id ?? "film";
}

/** The open section lives in the address, so reload, back and links to a section work. */
function useView(): [ViewId, (view: ViewId) => void] {
  const view = useSyncExternalStore(subscribeView, readView, () => "film" as const);
  const setView = useCallback((next: ViewId) => {
    if (next === readView()) return;
    const url = new URL(window.location.href);
    if (next === "film") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.pushState(null, "", url);
    // The browser fires no event for pushState.
    window.dispatchEvent(new Event(VIEW_CHANGE));
  }, []);
  return [view, setView];
}
