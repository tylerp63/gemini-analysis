import type { DriverFactory } from "./match-player";

/** A video without a picture: it only keeps time. The sample draws its animated court from it. */
export function clockDriver(duration: number): DriverFactory {
  return (events) => {
    let position = 0;
    let rate = 1;
    let frame = 0;
    let previous: number | null = null;

    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = null;
    };
    const tick = (now: number) => {
      // A hidden tab stops frames. Without the cap it would jump ahead on return.
      const elapsed = previous === null ? 0 : Math.min(250, now - previous);
      previous = now;
      position = Math.min(duration, position + (elapsed / 1000) * rate);
      events.onTime(position);
      if (position >= duration) {
        stop();
        events.onPlaying(false);
      } else {
        frame = requestAnimationFrame(tick);
      }
    };

    queueMicrotask(() => events.onReady(duration));
    return {
      play() {
        if (frame) return;
        if (position >= duration) position = 0;
        events.onPlaying(true);
        frame = requestAnimationFrame(tick);
      },
      pause() {
        if (!frame) return;
        stop();
        events.onPlaying(false);
      },
      seek(time) {
        position = Math.min(duration, Math.max(0, time));
        events.onTime(position);
      },
      setRate(value) {
        rate = value;
        events.onRate(value);
      },
      setMuted: () => {},
      destroy: stop,
    };
  };
}
