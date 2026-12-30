"use client";

import { Download, Play, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, cn, Field, Input, Select, useToast } from "@/components/ui";
import { limits } from "@/config/plans";
import type { HighlightRow } from "@/lib/contracts";
import { formatTimestamp } from "@/lib/volleyball";
import { errorMessage } from "@/lib/api-client";
import { api } from "./api";
import { formatDuration, plural } from "@/lib/format";
import {
  buildClips,
  type ClipLength,
  clipLimitError,
  type PlannedClip,
  type Preset,
  presets as buildPresets,
  totalSeconds,
} from "./model/clips";
import { matchesFilter, MENU_KINDS, NO_FILTER, PLAY_KINDS, type PlayFilter, type PlayKind } from "./model/plays";
import { PlayerSelect } from "./plays-view";
import { useReport } from "./report-context";

const CUSTOM = "custom";

export function HighlightsView({
  highlights,
  onHighlights,
}: {
  highlights: HighlightRow[];
  onHighlights: (update: (current: HighlightRow[]) => HighlightRow[]) => void;
}) {
  const { mode, video, match, events, stats, teams, reel, canWatch } = useReport();
  const { toast } = useToast();
  const router = useRouter();
  const suggestions = useMemo(
    () => buildPresets(events, stats, teams, { team: match.my_team, player: match.my_player }),
    [events, stats, teams, match.my_team, match.my_player],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const activeId = chosen ?? suggestions[0]?.id ?? CUSTOM;
  const preset: Preset | undefined = suggestions.find((item) => item.id === activeId);
  const [custom, setCustom] = useState<PlayFilter>({ ...NO_FILTER, kind: "earned" });
  const [lengthChoice, setLength] = useState<ClipLength | null>(null);
  const length = lengthChoice ?? preset?.length ?? "play";
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const source = useMemo(
    () => preset?.events ?? events.filter((event) => matchesFilter(event, custom)),
    [preset, events, custom],
  );
  const clips = useMemo(
    () =>
      buildClips(source, stats.rallies, teams, length, { start: match.window_start, end: match.window_end }),
    [source, stats.rallies, teams, length, match.window_start, match.window_end],
  );
  const selected = clips.filter((clip) => !excluded.has(clip.id));
  const canExport = mode === "owner" && video.type === "upload";
  const limitError = canExport ? clipLimitError(selected) : null;
  const playing = reel.clips.length > 0;
  const name = title ?? preset?.title ?? "Highlights";

  const pick = (id: string) => {
    setChosen(id);
    setExcluded(new Set());
    setLength(null);
    setTitle(null);
    setError(null);
    reel.stop();
  };

  const create = async () => {
    if (!match.id) return;
    setCreating(true);
    setError(null);
    try {
      const { highlight } = await api.createHighlight(match.id, {
        title: name.trim() || "Highlights",
        clips: selected.map(({ start, end, label }) => ({ start, end, label })),
      });
      onHighlights((current) => [highlight, ...current]);
      // Keeps the list right after Back, as in useEdits.
      router.refresh();
      toast("Your clips are being cut. This takes a few minutes.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  };

  if (events.length === 0) {
    return <p className="py-10 text-center text-sm text-muted">There are no plays to choose from yet.</p>;
  }

  if (!canWatch) {
    return (
      <div className="grid grid-cols-1 gap-6">
        {highlights.length > 0 && <SavedHighlights highlights={highlights} />}
        <p className="text-sm text-muted">Clips need the video, so they cannot be played or made here.</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      {highlights.length > 0 && <SavedHighlights highlights={highlights} />}

      <section aria-labelledby="reels" className="grid grid-cols-1 gap-4">
        <h2 id="reels" className="text-lg font-semibold">
          {canExport ? "Make a highlight video" : "Play the best moments"}
        </h2>
        <fieldset>
          <legend className="sr-only">Which plays</legend>
          <ul className="border-t border-line">
            {[...suggestions, { id: CUSTOM, title: "Choose your own", count: null }].map((item) => (
              <li key={item.id} className="border-b border-line">
                <label
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-3 px-2 text-sm hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent",
                    item.id === activeId && "font-medium",
                  )}
                >
                  <input
                    type="radio"
                    name="reel"
                    checked={item.id === activeId}
                    onChange={() => pick(item.id)}
                    className="size-4 shrink-0 accent-accent"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  {item.count !== null && <span className="tnum font-normal text-muted">{item.count}</span>}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        {activeId === CUSTOM && (
          <div className="flex gap-2 *:min-w-0 *:flex-1">
            <PlayerSelect value={custom} onChange={(value) => setCustom((current) => ({ ...current, ...value }))} />
            <Select
              aria-label="Kind of play"
              value={custom.kind}
              onChange={(event) => setCustom((current) => ({ ...current, kind: event.target.value as PlayKind }))}
            >
              {MENU_KINDS.flatMap((group) => group.kinds).map((kind) => (
                <option key={kind} value={kind}>
                  {PLAY_KINDS[kind]}
                </option>
              ))}
            </Select>
          </div>
        )}

        <Field label="Each clip shows">
          <Select value={length} onChange={(event) => setLength(event.target.value as ClipLength)}>
            <option value="play">The play and the build-up</option>
            <option value="rally">The whole rally</option>
          </Select>
        </Field>

        {clips.length === 0 ? (
          <p className="text-sm text-muted">No plays match.</p>
        ) : (
          <ClipList clips={clips} excluded={excluded} onChange={setExcluded} />
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            <span className="font-semibold text-ink">{plural(selected.length, "clip")}</span>,{" "}
            {formatDuration(totalSeconds(selected))}
          </p>
          <Button
            variant="secondary"
            size="sm"
            disabled={!playing && selected.length === 0}
            onClick={() => (playing ? reel.stop() : reel.start(selected))}
          >
            {playing ? (
              <>
                <Square aria-hidden="true" className="size-3.5" fill="currentColor" /> Stop, clip{" "}
                {reel.index + 1} of {reel.clips.length}
              </>
            ) : (
              <>
                <Play aria-hidden="true" className="size-3.5" fill="currentColor" />{" "}
                {canExport ? "Preview" : "Play these"}
              </>
            )}
          </Button>
        </div>

        {canExport ? (
          <div className="grid gap-3 border-t border-line pt-4">
            <Field label="Title">
              <Input value={name} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
            </Field>
            {(error ?? limitError) && (
              <p role="alert" className="text-sm font-medium text-danger">
                {error ?? limitError}
              </p>
            )}
            <Button onClick={create} loading={creating} disabled={limitError !== null}>
              Create video
            </Button>
          </div>
        ) : (
          <ExportNote />
        )}
      </section>
    </div>
  );
}

function ExportNote() {
  const { video, mode } = useReport();
  if (mode === "shared") return null;
  const text = {
    youtube: "Clips from YouTube can be played here but not downloaded. Upload the file to make a highlight video.",
    sample: "With your own uploaded match, you can download these as one video.",
    none: null,
    upload: null,
  }[video.type];
  return text && <p className="border-t border-line pt-4 text-sm text-muted">{text}</p>;
}

function ClipList({
  clips,
  excluded,
  onChange,
}: {
  clips: PlannedClip[];
  excluded: ReadonlySet<string>;
  onChange: (excluded: ReadonlySet<string>) => void;
}) {
  const { reel, watch } = useReport();
  const current = reel.clips[reel.index]?.id;
  const toggle = (id: string) => {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    onChange(next);
    reel.stop();
  };
  const { maxClips } = limits.highlights;
  return (
    <div>
      {clips.length - excluded.size > maxClips && (
        <button
          type="button"
          onClick={() => onChange(new Set(clips.slice(maxClips).map((clip) => clip.id)))}
          className="min-h-11 cursor-pointer text-sm font-medium text-accent underline underline-offset-4"
        >
          Keep the first {maxClips}
        </button>
      )}
      <ul aria-label="Clips" className="max-h-72 overflow-y-auto rounded-lg border border-line bg-surface">
        {clips.map((clip) => (
          <li
            key={clip.id}
            className={cn(
              "flex items-center gap-1 border-b border-line pl-3 last:border-b-0",
              clip.id === current && "bg-accent-soft",
            )}
          >
            <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={!excluded.has(clip.id)}
                onChange={() => toggle(clip.id)}
                className="size-4 shrink-0 accent-accent"
              />
              <span className="min-w-0 flex-1 truncate">{clip.label}</span>
            </label>
            <button
              type="button"
              aria-label={`Watch ${clip.label} at ${formatTimestamp(clip.start)}`}
              onClick={() => {
                reel.stop();
                watch(clip.start + 1);
              }}
              className="tnum min-h-11 cursor-pointer px-3 text-sm text-muted underline decoration-line underline-offset-4 hover:text-ink focus-visible:-outline-offset-2"
            >
              {formatTimestamp(clip.start)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STATUS_TEXT = { queued: "Waiting", processing: "Cutting clips", ready: null, failed: "Failed" } as const;

function SavedHighlights({ highlights }: { highlights: HighlightRow[] }) {
  const { video } = useReport();
  const { toast } = useToast();
  const [loading, setLoading] = useState<string | null>(null);
  const download = async (highlight: HighlightRow) => {
    setLoading(highlight.id);
    try {
      const { url } = await api.highlightDownload(highlight.id);
      // The storage server marks it as an attachment, so this downloads without leaving the page.
      window.location.assign(url);
    } catch (error) {
      toast({ message: errorMessage(error), tone: "danger" });
    } finally {
      setLoading(null);
    }
  };
  return (
    <section aria-labelledby="saved-highlights">
      <h2 id="saved-highlights" className="mb-2 text-lg font-semibold">
        Your videos
      </h2>
      <ul className="border-t border-line">
        {highlights.map((highlight) => (
          <li key={highlight.id} className="flex min-h-14 items-center gap-3 border-b border-line py-1.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{highlight.title}</p>
              <p className="text-muted">
                {plural(highlight.clips.length, "clip")}, {formatDuration(totalSeconds(highlight.clips))}
              </p>
              {highlight.status === "failed" && (
                <p className="text-danger">This video could not be made. Try creating it again.</p>
              )}
            </div>
            {highlight.status === "ready" ? (
              <Button
                variant="secondary"
                size="sm"
                loading={loading === highlight.id}
                disabled={video.type === "none"}
                onClick={() => download(highlight)}
              >
                <Download aria-hidden="true" className="size-4" /> Download
                <span className="sr-only">{highlight.title}</span>
              </Button>
            ) : (
              <Badge tone={highlight.status === "failed" ? "danger" : "neutral"}>{STATUS_TEXT[highlight.status]}</Badge>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Asks for news while a highlight video is being made. */
export function useHighlightPolling(
  matchId: string | null,
  highlights: HighlightRow[],
  onHighlights: (update: (current: HighlightRow[]) => HighlightRow[]) => void,
) {
  const waiting = matchId !== null && highlights.some((item) => item.status === "queued" || item.status === "processing");
  useEffect(() => {
    if (!waiting || !matchId) return;
    const abort = new AbortController();
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const status = await api.status(matchId, abort.signal);
        const byId = new Map(status.highlights.map((item) => [item.id, item.status]));
        onHighlights((current) =>
          current.map((item) => ({ ...item, status: byId.get(item.id) ?? item.status })),
        );
      } catch {
        // The next round tries again.
      }
    }, 5000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [waiting, matchId, onHighlights]);
}
