"use client";

import {
  ChevronFirst,
  ChevronLast,
  FastForward,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { type ComponentProps, type RefObject, useCallback, useSyncExternalStore } from "react";
import { cn } from "@/components/ui";
import { formatTimestamp } from "@/lib/volleyball";
import { LEAD_IN_SECONDS, previousRallyIndex, rallyIndexAt } from "./model/plays";
import { usePlayer, usePlayerValue } from "./player/context";
import { PLAYBACK_RATES } from "./player/match-player";
import { useReport } from "./report-context";

function IconButton({ label, className, ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={cn(
        "grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-ink hover:bg-sunken disabled:cursor-default disabled:opacity-40 lg:size-9 [&>svg]:size-5",
        className,
      )}
    />
  );
}

/** Goes to the rally before or after the one on screen. Also used by the keyboard shortcuts. */
export function useRallyJump() {
  const player = usePlayer();
  const { stats } = useReport();
  return useCallback(
    (direction: 1 | -1) => {
      const { time } = player.getSnapshot();
      const { rallies } = stats;
      const index = direction === 1 ? rallyIndexAt(rallies, time) + 1 : previousRallyIndex(rallies, time);
      const rally = rallies[index];
      if (rally) player.seek(rally.start_t - LEAD_IN_SECONDS);
    },
    [player, stats],
  );
}

export function Transport({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const player = usePlayer();
  const { match, stats, video, skipBreaks, setSkipBreaks } = useReport();
  const jump = useRallyJump();
  const playing = usePlayerValue((state) => state.playing);
  const rate = usePlayerValue((state) => state.rate);
  const muted = usePlayerValue((state) => state.muted);
  const second = usePlayerValue((state) => Math.floor(state.time));
  const noRallies = stats.rallies.length === 0;

  return (
    <div className="flex items-center justify-between gap-1">
      <div className="-ml-2.5 flex items-center lg:-ml-2">
        <IconButton label="Previous rally" onClick={() => jump(-1)} disabled={noRallies}>
          <ChevronFirst aria-hidden="true" />
        </IconButton>
        <IconButton label="Back 3 seconds" onClick={() => player.skip(-3)} className="max-sm:hidden">
          <RotateCcw aria-hidden="true" className="!size-4.5" />
        </IconButton>
        <IconButton
          label={playing ? "Pause" : "Play"}
          onClick={player.toggle}
          className="rounded-full sm:mx-1 bg-accent text-white hover:bg-accent-strong lg:size-10"
        >
          {playing ? (
            <Pause aria-hidden="true" fill="currentColor" strokeWidth={0} />
          ) : (
            <Play aria-hidden="true" fill="currentColor" strokeWidth={0} className="ml-0.5" />
          )}
        </IconButton>
        <IconButton label="Forward 3 seconds" onClick={() => player.skip(3)} className="max-sm:hidden">
          <RotateCw aria-hidden="true" className="!size-4.5" />
        </IconButton>
        <IconButton label="Next rally" onClick={() => jump(1)} disabled={noRallies}>
          <ChevronLast aria-hidden="true" />
        </IconButton>
        <span className="tnum text-sm sm:ml-2 whitespace-nowrap text-muted">
          <span className="text-ink">{formatTimestamp(second)}</span>
          <span className="max-sm:hidden"> / {formatTimestamp(match.window_end)}</span>
        </span>
      </div>

      <div className="-mr-2 flex items-center">
        <button
          type="button"
          aria-pressed={skipBreaks}
          title="Jump over the time between rallies"
          onClick={() => setSkipBreaks(!skipBreaks)}
          disabled={noRallies}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-sm whitespace-nowrap hover:bg-sunken sm:px-2 lg:min-h-9",
            skipBreaks ? "bg-accent-soft font-medium text-accent" : "text-muted",
          )}
        >
          <FastForward aria-hidden="true" className="size-4 max-sm:hidden" />
          <span>
            Skip breaks<span className="sr-only"> between rallies</span>
          </span>
        </button>
        <label className="relative flex items-center">
          <span className="sr-only">Playback speed</span>
          <select
            value={rate}
            onChange={(event) => player.setRate(Number(event.target.value))}
            className="tnum min-h-11 cursor-pointer appearance-none rounded-md bg-transparent px-1.5 text-center text-base hover:bg-sunken sm:text-sm lg:min-h-9"
          >
            {!(PLAYBACK_RATES as readonly number[]).includes(rate) && <option value={rate}>{rate}×</option>}
            {PLAYBACK_RATES.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        {video.type !== "sample" && (
          <IconButton
            label={muted ? "Turn sound on" : "Mute"}
            onClick={() => player.setMuted(!muted)}
            className="max-sm:hidden"
          >
            {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
          </IconButton>
        )}
        <FullscreenButton stage={stage} />
      </div>
    </div>
  );
}

const subscribeFullscreen = (listener: () => void) => {
  document.addEventListener("fullscreenchange", listener);
  return () => document.removeEventListener("fullscreenchange", listener);
};

type IOSVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

/** The whole stage goes full screen, so the rally controls stay. iPhones can only enlarge the video itself. */
function FullscreenButton({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const { video } = useReport();
  const active = useSyncExternalStore(
    subscribeFullscreen,
    () => document.fullscreenElement !== null,
    () => false,
  );
  const supported = useSyncExternalStore(
    () => () => {},
    () => document.fullscreenEnabled || (video.type === "upload" && "webkitEnterFullscreen" in HTMLVideoElement.prototype),
    () => true,
  );
  if (!supported) return null;

  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (document.fullscreenEnabled) void stage.current?.requestFullscreen().catch(() => {});
    else stage.current?.querySelector<IOSVideo>("video")?.webkitEnterFullscreen?.();
  };
  return (
    <IconButton label={active ? "Leave full screen" : "Full screen"} onClick={toggle}>
      {active ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
    </IconButton>
  );
}
