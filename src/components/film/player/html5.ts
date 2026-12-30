import type { DriverFactory } from "./match-player";

/** Drives a `<video>` element. The caller sets `src`. */
export function html5Driver(video: HTMLVideoElement): DriverFactory {
  return (events) => {
    const duration = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
    const listeners: Partial<Record<keyof HTMLMediaElementEventMap, () => void>> = {
      loadedmetadata: () => events.onReady(duration()),
      durationchange: () => {
        const value = duration();
        if (value !== null) events.onDuration(value);
      },
      timeupdate: () => events.onTime(video.currentTime),
      seeked: () => events.onTime(video.currentTime),
      play: () => events.onPlaying(true),
      pause: () => events.onPlaying(false),
      ended: () => events.onPlaying(false),
      waiting: () => events.onBuffering(true),
      playing: () => events.onBuffering(false),
      canplay: () => events.onBuffering(false),
      ratechange: () => events.onRate(video.playbackRate),
      volumechange: () => events.onMuted(video.muted),
      error: () => events.onError("The video could not be played."),
    };
    for (const [name, listener] of Object.entries(listeners)) video.addEventListener(name, listener);

    // The element may have loaded, or failed, before this ran.
    if (video.error) queueMicrotask(() => events.onError("The video could not be played."));
    else if (video.readyState >= 1) queueMicrotask(() => events.onReady(duration()));

    return {
      play() {
        // Rejected when the browser wants a click first, or when a new load interrupts it.
        video.play()?.catch(() => events.onPlaying(!video.paused));
      },
      pause: () => video.pause(),
      seek(time) {
        video.currentTime = time;
      },
      setRate(rate) {
        // Set both: loading a new source resets the rate to the default.
        video.defaultPlaybackRate = rate;
        video.playbackRate = rate;
      },
      setMuted(muted) {
        video.muted = muted;
      },
      destroy() {
        for (const [name, listener] of Object.entries(listeners)) {
          video.removeEventListener(name, listener);
        }
        video.pause();
      },
    };
  };
}
