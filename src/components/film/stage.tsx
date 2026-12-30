"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, cn, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api-client";
import { api } from "./api";
import { formatDate } from "@/lib/format";
import { usePlayer, usePlayerValue } from "./player/context";
import { html5Driver } from "./player/html5";
import { youTubeDriver } from "./player/youtube";
import { NowPlaying } from "./now-playing";
import { useReport } from "./report-context";
import { SampleCourt } from "./sample-court";
import { Scrubber } from "./scrubber";
import { Transport } from "./transport";

/**
 * `inline`: the full stage. `docked`: a small picture that stays in view next to the statistics.
 * `hidden`: nothing is playing and this view does not need the video.
 */
export type StageLayout = "inline" | "docked" | "hidden";

/**
 * Stays mounted in every view and only changes its size, because moving a YouTube frame in the page would
 * reload it.
 */
export function Stage({ layout, onCloseDock }: { layout: StageLayout; onCloseDock: () => void }) {
  const { canWatch } = useReport();
  const root = useRef<HTMLElement>(null);
  const [attempt, setAttempt] = useState(0);
  const inline = layout === "inline";

  return (
    <section
      ref={root}
      aria-label="Video"
      data-film-stage=""
      hidden={layout === "hidden"}
      className={cn(
        "bg-canvas [&:fullscreen]:flex [&:fullscreen]:flex-col [&:fullscreen]:gap-2 [&:fullscreen]:p-3",
        inline && "min-w-0 self-start max-lg:-mx-4 max-lg:sm:-mx-6 lg:sticky lg:top-4",
        inline && canWatch && "max-lg:top-0 max-lg:[@media(min-height:560px)]:sticky max-lg:z-20 max-lg:border-b max-lg:border-line",
        layout === "docked" &&
          "z-30 max-lg:top-0 max-lg:[@media(min-height:560px)]:sticky max-lg:-mx-4 max-lg:mb-4 max-lg:sm:-mx-6 lg:fixed lg:right-6 lg:bottom-6 lg:w-[23rem] lg:overflow-hidden lg:rounded-lg lg:bg-surface lg:shadow-overlay",
      )}
    >
      <div
        data-stage-picture=""
        className={cn(
          "relative aspect-video w-full overflow-hidden bg-ink in-[:fullscreen]:aspect-auto in-[:fullscreen]:min-h-0 in-[:fullscreen]:flex-1",
          inline && "lg:rounded-lg",
          !canWatch && "aspect-auto border-y border-line bg-surface lg:border-x",
        )}
      >
        <Picture key={attempt} />
        {canWatch && <PictureStatus onRetry={() => setAttempt((value) => value + 1)} />}
      </div>
      {layout === "docked" && (
        <div className="flex items-center justify-between gap-2 bg-surface px-3 py-1.5 max-lg:border-b max-lg:border-line">
          <NowPlaying compact />
          <button
            type="button"
            aria-label="Close video"
            onClick={onCloseDock}
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink lg:size-8"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      )}
      {inline && canWatch && (
        <div className="grid grid-cols-1 gap-1 max-lg:px-4 max-lg:pb-1 max-lg:sm:px-6 lg:gap-2 lg:pt-2">
          <Scrubber />
          <Transport stage={root} />
          <NowPlaying />
        </div>
      )}
    </section>
  );
}

function Picture() {
  const { video } = useReport();
  switch (video.type) {
    case "youtube":
      return <YouTubePicture videoId={video.video_id} />;
    case "upload":
      return <UploadPicture sharedUrl={video.url} />;
    case "sample":
      return <SamplePicture />;
    case "none":
      return <NoVideo reason={video.reason} />;
  }
}

function PictureStatus({ onRetry }: { onRetry: () => void }) {
  const status = usePlayerValue((state) => state.status);
  const error = usePlayerValue((state) => state.error);
  const buffering = usePlayerValue((state) => state.buffering && state.playing);
  if (status === "error") {
    return (
      <div
        role="alert"
        className="absolute inset-0 grid content-center justify-items-center gap-3 bg-ink p-6 text-center text-sm text-white"
      >
        <p className="max-w-sm">{error}</p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  if (status !== "loading" && status !== "idle" && !buffering) return null;
  return (
    <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-white">
      <Spinner className="size-6" />
      <span className="sr-only">Loading video</span>
    </div>
  );
}

function SamplePicture() {
  const player = usePlayer();
  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={player.toggle}
        className="block size-full cursor-pointer"
      >
        <SampleCourt />
      </button>
      <span className="pointer-events-none absolute bottom-2 left-2 rounded-sm bg-surface px-2 py-1 text-xs font-medium lg:bottom-3 lg:left-3">
        Animated sample, not real footage
      </span>
    </>
  );
}

function YouTubePicture({ videoId }: { videoId: string }) {
  const player = usePlayer();
  const { match } = useReport();
  const host = useRef<HTMLDivElement>(null);
  const title = match.title ?? "Match video";
  useEffect(() => {
    if (!host.current) return;
    return player.attach(youTubeDriver(host.current, videoId, title));
  }, [player, videoId, title]);
  return <div ref={host} className="size-full [&>iframe]:size-full" />;
}

/** Failing sooner than this means the file is the problem, not an expired link. Avoids a retry loop. */
const RENEW_AFTER_MS = 60_000;

function UploadPicture({ sharedUrl }: { sharedUrl: string | null }) {
  const player = usePlayer();
  const router = useRouter();
  const { match } = useReport();
  const element = useRef<HTMLVideoElement>(null);
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const failed = usePlayerValue((state) => state.status === "error");
  const url = link ?? sharedUrl;
  const matchId = match.id;

  const load = useCallback(async () => {
    // On a shared page only the server can sign a link, so ask it for the page data again.
    if (!matchId) return router.refresh();
    try {
      const { url: fresh } = await api.video(matchId);
      setLinkError(null);
      setLink(fresh);
    } catch (error) {
      setLinkError(errorMessage(error));
    }
  }, [matchId, router]);

  useEffect(() => {
    if (sharedUrl) return;
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [sharedUrl, load]);

  // Signed links expire during a long session. Fetch a new one; the player resumes where it was.
  const linkedAt = useRef(0);
  useEffect(() => {
    linkedAt.current = Date.now();
  }, [url]);
  useEffect(() => {
    if (!failed || !url || Date.now() - linkedAt.current < RENEW_AFTER_MS) return;
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [failed, url, load]);

  useEffect(() => {
    const video = element.current;
    if (!video || !url) return;
    video.src = url;
    return player.attach(html5Driver(video));
  }, [player, url]);

  return (
    <>
      <video
        ref={element}
        playsInline
        preload="metadata"
        onClick={player.toggle}
        className="block size-full object-contain"
      />
      {linkError && !url && (
        <div
          role="alert"
          className="absolute inset-0 z-10 grid content-center justify-items-center gap-3 bg-ink p-6 text-center text-sm text-white"
        >
          <p className="max-w-sm">{linkError}</p>
          <Button variant="secondary" size="sm" onClick={load}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
}

function NoVideo({ reason }: { reason: "expired" | "not_shared" | "missing" }) {
  const { videoDeletedAt } = useReport();
  const text = {
    expired: {
      title: "The video has been deleted",
      body: `Uploaded videos are kept for a limited time${
        videoDeletedAt ? `. This one was removed on ${formatDate(videoDeletedAt)}` : ""
      }. The report, corrections and notes are still here.`,
    },
    not_shared: {
      title: "No video with this link",
      body: "The owner shared the report without the video. All plays and statistics are below.",
    },
    missing: {
      title: "The video is not available",
      body: "The report is still here, but there is nothing to play.",
    },
  }[reason];
  return (
    <div className="grid gap-1 p-5">
      <p className="font-medium">{text.title}</p>
      <p className="text-sm text-muted">{text.body}</p>
    </div>
  );
}
