"use client";

import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { loadYouTubeApi } from "@/components/film/player/youtube";
import type { Source } from "./source-chooser";

export interface PreviewHandle {
  /** Where the player is now, in seconds, or null when it is not ready. */
  currentTime(): number | null;
  seek(seconds: number): void;
}

interface PreviewProps {
  source: Source;
  ref: Ref<PreviewHandle>;
  onDuration: (seconds: number) => void;
  /** Set when the video certainly cannot be analyzed. */
  onUnavailable: (message: string) => void;
}

export function SourcePreview(props: PreviewProps) {
  return props.source.type === "youtube" ? (
    <YouTubePreview key={props.source.videoId} {...props} videoId={props.source.videoId} />
  ) : (
    <FilePreview {...props} file={props.source.file} />
  );
}

const frame = "aspect-video w-full overflow-hidden rounded-lg bg-ink";

function FilePreview({ file, ref, onDuration }: PreviewProps & { file: File }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const url = URL.createObjectURL(file);
    element.src = url;
    return () => {
      element.removeAttribute("src");
      element.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useImperativeHandle(ref, () => ({
    currentTime: () =>
      video.current && video.current.readyState > 0 ? video.current.currentTime : null,
    seek(seconds) {
      if (video.current && video.current.readyState > 0) video.current.currentTime = seconds;
    },
  }));

  return (
    <div className={`relative ${frame}`}>
      <video
        ref={video}
        controls
        muted
        playsInline
        preload="metadata"
        aria-label={`Preview of ${file.name}`}
        className="size-full object-contain"
        onLoadedMetadata={(event) => {
          const { duration, videoWidth } = event.currentTarget;
          if (Number.isFinite(duration) && duration > 0) onDuration(duration);
          if (videoWidth === 0) setFailed(true);
        }}
        onError={() => setFailed(true)}
      />
      {failed && (
        <p className="absolute inset-0 grid place-items-center bg-ink p-6 text-center text-sm text-white">
          <span className="max-w-xs">
            This browser cannot show a preview of the file. You can still upload it. Type the start
            and end times below.
          </span>
        </p>
      )}
    </div>
  );
}

function YouTubePreview({
  videoId,
  ref,
  onDuration,
  onUnavailable,
}: PreviewProps & { videoId: string }) {
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<YT.Player | null>(null);
  const ready = useRef(false);
  /** Seeking a video that never played would start it. */
  const started = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const callbacks = useRef({ onDuration, onUnavailable });
  useEffect(() => {
    callbacks.current = { onDuration, onUnavailable };
  });

  useEffect(() => {
    let stopped = false;
    // YouTube replaces the node it is given, so it gets one that React does not track.
    const target = document.createElement("div");
    holder.current?.append(target);

    const readDuration = () => {
      const duration = player.current?.getDuration?.() ?? 0;
      if (duration > 0) callbacks.current.onDuration(duration);
    };

    loadYouTubeApi()
      .then((api) => {
        if (stopped) return;
        player.current = new api.Player(target, {
          host: "https://www.youtube-nocookie.com",
          videoId,
          width: "100%",
          height: "100%",
          playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => {
              if (stopped) return;
              ready.current = true;
              player.current?.getIframe().setAttribute("title", "Preview of the YouTube video");
              readDuration();
            },
            onStateChange: ({ data }) => {
              if (data === 1) started.current = true;
              readDuration();
            },
            onError: ({ data }) => {
              if (stopped) return;
              if (data === 100 || data === 2) {
                callbacks.current.onUnavailable(
                  "YouTube cannot find this video. It may be private or deleted. Check the link.",
                );
              } else {
                setProblem(
                  "The owner of this video does not allow it to play on other sites. It can still be analyzed, but the film room will not be able to play it.",
                );
              }
            },
          },
        });
      })
      .catch(() => {
        if (!stopped) {
          setProblem("The YouTube player did not load. Type the start and end times below.");
        }
      });

    return () => {
      stopped = true;
      ready.current = false;
      started.current = false;
      player.current?.destroy?.();
      player.current = null;
      target.remove();
    };
  }, [videoId]);

  useImperativeHandle(ref, () => ({
    currentTime: () => (ready.current ? (player.current?.getCurrentTime() ?? null) : null),
    seek(seconds) {
      if (ready.current && started.current) player.current?.seekTo(seconds, true);
    },
  }));

  return (
    <div className="grid gap-2">
      <div ref={holder} className={`${frame} [&>iframe]:size-full`} />
      {problem && (
        <p role="status" className="text-sm text-warning">
          {problem}
        </p>
      )}
    </div>
  );
}
