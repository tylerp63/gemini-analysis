"use client";

import { useRouter } from "next/navigation";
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
import { computeMatchStats, playerKey, scoreEvents, type TeamId } from "@/lib/volleyball";
import { errorMessage } from "@/lib/api-client";
import { AdviceView } from "./advice-view";
import { api } from "./api";
import { CourtView } from "./court-view";
import { DetailsDialog } from "./details-dialog";
import { EventDialog, type EventDraft } from "./event-dialog";
import { focusIfLost } from "./focus";
import { HighlightsView, useHighlightPolling } from "./highlights-view";
import { buildClips, type PlannedClip, reelStep } from "./model/clips";
import { bodyOf, changedFields } from "./model/edits";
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
import { type Undo, useEdits } from "./use-edits";

const VIEWS = [
  { id: "advice", label: "Advice", wide: true },
  { id: "film", label: "Film", wide: false },
  { id: "stats", label: "Stats", wide: true },
  { id: "court", label: "Court", wide: false },
  { id: "momentum", label: "Momentum", wide: true },
  { id: "notes", label: "Notes", wide: true },
  { id: "highlights", label: "Highlights", wide: false },
] as const;
type View = (typeof VIEWS)[number];
type ViewId = View["id"];
/** Advice is about the owner, so a shared page has no such section. The first section opens by default. */
const SHARED_VIEWS: readonly View[] = VIEWS.filter((view) => view.id !== "advice");

export interface ReportProps {
  mode: ReportMode;
  match: ReportMatch;
  events: readonly ReportEvent[];
  video: FilmVideo;
  videoDeletedAt?: string | null;
  extras?: OwnerExtras;
}

export function Report({ mode, match: initialMatch, events: initialEvents, video, videoDeletedAt = null, extras }: ReportProps) {
  const { toast, dismiss } = useToast();
  const undoToast = useRef(0);
  const router = useRouter();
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

  const views: readonly View[] = mode === "shared" ? SHARED_VIEWS : VIEWS;
  const [view, setView] = useView(views);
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

  const undone = useCallback(
    async function run(undo: Undo): Promise<void> {
      // The button that was pressed is gone.
      focusIfLost("check-title", "advice-title");
      try {
        await undo();
        toast("Undone. The report is back as it was.");
      } catch (error) {
        toast({
          message: `Not undone. ${errorMessage(error)}`,
          tone: "danger",
          action: { label: "Try again", onClick: () => void run(undo) },
        });
      }
    },
    [toast],
  );
  const say = useCallback(
    (message: string, undo: Undo) => {
      // Only the latest change, so that a series of answers does not pile up over the page.
      dismiss(undoToast.current);
      undoToast.current = toast({ message, action: { label: "Undo", onClick: () => void undone(undo) } });
    },
    [toast, dismiss, undone],
  );

  const save = useCallback(
    async (event: ReportEvent | null, values: CreateEventBody) => {
      try {
        if (!event) {
          say("Contact added.", await edits.create(values));
          return;
        }
        const patch = changedFields(event, values);
        if (!patch) return;
        say("Saved. The totals are updated.", await edits.update(event, patch));
      } catch (error) {
        toast({
          message: `Not saved, so the report is back as it was. ${errorMessage(error)}`,
          tone: "danger",
          action: { label: "Edit again", onClick: () => setDraft({ event, values }) },
        });
      }
    },
    [edits, say, toast],
  );

  const remove = useCallback(
    async (event: ReportEvent) => {
      try {
        say("Contact deleted.", await edits.remove(event));
      } catch (error) {
        toast({ message: `Not deleted, so it is back in the list. ${errorMessage(error)}`, tone: "danger" });
      }
    },
    [edits, say, toast],
  );

  const change = useCallback(
    async (message: string, task: Promise<Undo>) => {
      try {
        say(message, await task);
      } catch (error) {
        toast({ message: `Not saved. ${errorMessage(error)}`, tone: "danger" });
      }
    },
    [say, toast],
  );
  const confirmEvent = useCallback(
    // Saving the same note marks the contact as checked without changing it.
    (event: ReportEvent) => change("Marked as checked.", edits.update(event, { description: event.description })),
    [change, edits],
  );
  const notMe = useCallback(
    (event: ReportEvent) => change("Taken off your plays.", edits.update(event, { player: null })),
    [change, edits],
  );
  const restoreEvent = useCallback((event: ReportEvent) => undone(() => edits.restore(event)), [undone, edits]);

  const choosePlayer = useCallback(
    async (team: TeamId, player: string) => {
      const choice = { my_team: team, my_player: player };
      if (mode !== "owner" || !match.id) return setMatch((current) => ({ ...current, ...choice }));
      const { match: saved } = await api.updateMatch(match.id, choice);
      setMatch((current) => ({ ...current, my_team: saved.my_team, my_player: saved.my_player }));
      // Keeps the choice right after Back, as in useEdits.
      router.refresh();
    },
    [mode, match.id, router],
  );

  const editEvent = useCallback(
    (shown: ReportEvent) => {
      // The list shows worked-out point winners. The form must start from what is stored.
      const event = edits.events.find((other) => other.id === shown.id);
      if (!event) return;
      player.pause();
      setDraft({
        event,
        values: bodyOf(event),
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
    if (target !== document.body && !target.closest("[data-film-stage], [data-film-keys]")) return;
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

  const showContacts = useCallback(
    (label: string, ids: readonly string[]) => {
      showPlays({ only: { label, ids } });
      if (!canWatch) return;
      const chosen = events.filter((event) => ids.includes(event.id));
      startReel(buildClips(chosen, stats.rallies, teams, "play", { start: match.window_start, end: match.window_end }));
    },
    [showPlays, canWatch, events, stats.rallies, teams, match.window_start, match.window_end, startReel],
  );
  const openAdvice = useCallback(() => {
    setFilter(NO_FILTER);
    openView("advice");
    window.scrollTo({ top: 0 });
    focusIfLost("advice-title");
  }, [openView]);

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
    notMe,
    restoreEvent,
    // The sample's earlier match belongs to the player it opens with.
    lastFocus:
      mode === "sample" && playerKey(match.my_player) !== playerKey(initialMatch.my_player)
        ? null
        : (extras?.lastFocus ?? null),
    choosePlayer,
    showContacts,
    openAdvice,
    reel: { clips: reelClips, index: reelIndex, start: startReel, stop: stopReel },
  };

  return (
    <PlayerContext value={player}>
      <ReportContext value={context}>
        <div className="page grid grid-cols-1 gap-5 pt-6 pb-16 sm:pt-8">
          <ReportHeader />
          <div className="flex flex-col-reverse gap-x-6 lg:flex-row lg:items-center lg:justify-between lg:border-b lg:border-line">
            <ViewTabs views={views} view={view} onChange={openView} />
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
              {view === "advice" && <AdviceView />}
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

function ViewTabs({
  views,
  view,
  onChange,
}: {
  views: readonly View[];
  view: ViewId;
  onChange: (view: ViewId) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const index = views.findIndex((item) => item.id === view);
    const next = {
      ArrowRight: (index + 1) % views.length,
      ArrowLeft: (index - 1 + views.length) % views.length,
      Home: 0,
      End: views.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(views[next]!.id);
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
      {views.map((item) => {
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
function readView(views: readonly View[]): ViewId {
  const name = new URLSearchParams(window.location.search).get("view");
  return (views.find((item) => item.id === name) ?? views[0]!).id;
}

/** The open section lives in the address, so reload, back and links to a section work. */
function useView(views: readonly View[]): [ViewId, (view: ViewId) => void] {
  const first = views[0]!.id;
  const view = useSyncExternalStore(
    subscribeView,
    () => readView(views),
    () => first,
  );
  const setView = useCallback((next: ViewId) => {
    if (next === readView(views)) return;
    const url = new URL(window.location.href);
    if (next === first) url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.pushState(null, "", url);
    // The browser fires no event for pushState.
    window.dispatchEvent(new Event(VIEW_CHANGE));
  }, [views, first]);
  return [view, setView];
}
