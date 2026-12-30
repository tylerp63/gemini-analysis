import type { DriverFactory } from "./match-player";

const API_URL = "https://www.youtube.com/iframe_api";
const LOAD_TIMEOUT_MS = 15_000;
const POLL_MS = 250;

// YT.PlayerState values, written out so nothing here needs the API to be loaded.
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

const LOAD_ERROR = "YouTube did not load. Check your connection or content blocker, then try again.";

declare global {
  interface Window {
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<typeof YT> | null = null;

/** Loads the IFrame API once per page. A failed load can be tried again. */
export function loadYouTubeApi(): Promise<typeof YT> {
  if (typeof window.YT?.Player === "function") return Promise.resolve(window.YT);
  apiPromise ??= new Promise<typeof YT>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      apiPromise = null;
      reject(new Error(LOAD_ERROR));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      previous?.();
      resolve(window.YT);
    };
    script.src = API_URL;
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
  });
  return apiPromise;
}

export function youTubeErrorMessage(code: number): string {
  if (code === 100) return "This YouTube video was removed or made private.";
  if (code === 101 || code === 150 || code === 153) {
    return "The owner of this video does not allow it to be played here.";
  }
  return "YouTube could not play this video.";
}

/** Drives a YouTube embed inside `host`. The API replaces a child element, so React never loses its node. */
export function youTubeDriver(host: HTMLElement, videoId: string, title: string): DriverFactory {
  return (events) => {
    let player: YT.Player | null = null;
    let destroyed = false;
    let started = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    // The API can load while the player frame is blocked. YouTube reports nothing then.
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    let last = { time: -1, duration: 0, muted: false };

    const readPosition = () => {
      if (!player) return;
      const time = player.getCurrentTime() || 0;
      const duration = player.getDuration() || 0;
      const muted = player.isMuted();
      if (duration > 0 && duration !== last.duration) events.onDuration(duration);
      if (time !== last.time) events.onTime(time);
      if (muted !== last.muted) events.onMuted(muted);
      last = { time, duration, muted };
    };

    loadYouTubeApi().then(
      (api) => {
        if (destroyed) return;
        giveUp = setTimeout(() => events.onError(LOAD_ERROR), LOAD_TIMEOUT_MS);
        const mount = document.createElement("div");
        host.replaceChildren(mount);
        const created = new api.Player(mount, {
          videoId,
          host: "https://www.youtube-nocookie.com",
          width: "100%",
          height: "100%",
          playerVars: { rel: 0, playsinline: 1, origin: window.location.origin },
          events: {
            onReady: () => {
              if (destroyed) return;
              clearTimeout(giveUp);
              player = created;
              created.getIframe().title = title;
              events.onReady(created.getDuration() || null);
              // YouTube has no time event, and people can also use YouTube's own controls.
              poll = setInterval(readPosition, POLL_MS);
            },
            onStateChange: ({ data }) => {
              if (destroyed) return;
              if (data === PLAYING) started = true;
              if (data === BUFFERING) events.onBuffering(true);
              else events.onBuffering(false);
              if (data === PLAYING) events.onPlaying(true);
              if (data === PAUSED || data === ENDED) events.onPlaying(false);
            },
            onPlaybackRateChange: ({ data }) => {
              if (!destroyed) events.onRate(data);
            },
            onError: ({ data }) => {
              if (destroyed) return;
              clearTimeout(giveUp);
              events.onError(youTubeErrorMessage(data));
            },
          },
        });
      },
      (error: Error) => {
        if (!destroyed) events.onError(error.message);
      },
    );

    return {
      play: () => player?.playVideo(),
      pause: () => player?.pauseVideo(),
      seek(time) {
        // Seeking a video that never started would start it. Cueing moves it without playing.
        if (started) player?.seekTo(time, true);
        else player?.cueVideoById({ videoId, startSeconds: time });
      },
      setRate: (rate) => player?.setPlaybackRate(rate),
      setMuted: (muted) => (muted ? player?.mute() : player?.unMute()),
      destroy() {
        destroyed = true;
        clearInterval(poll);
        clearTimeout(giveUp);
        player?.destroy();
        host.replaceChildren();
      },
    };
  };
}
