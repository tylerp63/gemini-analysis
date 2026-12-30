import { MIN_WINDOW_SECONDS } from "@/config/plans";

/** The part of the video to analyze, in whole seconds from the start of the video. */
export interface VideoWindow {
  start: number;
  /** Null until the length of the video is known or an end was typed. */
  end: number | null;
}

/** The first stretch that fits, once the length is known. */
export function defaultWindow(duration: number, max: number): VideoWindow {
  return { start: 0, end: Math.min(Math.floor(duration), max) };
}

/** Moves the start, and pulls the end along when the window would be empty or too long. */
export function moveStart(window: VideoWindow, start: number, max: number, duration: number | null) {
  const latest = duration === null ? Infinity : Math.max(0, Math.floor(duration) - MIN_WINDOW_SECONDS);
  const next = Math.round(Math.min(Math.max(0, start), latest));
  if (window.end === null) return { start: next, end: null };
  const limit = duration === null ? Infinity : Math.floor(duration);
  let end = window.end;
  if (end - next < MIN_WINDOW_SECONDS) end = next + MIN_WINDOW_SECONDS;
  if (end - next > max) end = next + max;
  return { start: next, end: Math.min(end, limit) };
}

/** Moves the end, and pulls the start along in the same way. */
export function moveEnd(window: VideoWindow, end: number, max: number, duration: number | null) {
  const limit = duration === null ? Infinity : Math.floor(duration);
  const next = Math.round(Math.min(Math.max(MIN_WINDOW_SECONDS, end), limit));
  let { start } = window;
  if (next - start < MIN_WINDOW_SECONDS) start = Math.max(0, next - MIN_WINDOW_SECONDS);
  if (next - start > max) start = next - max;
  return { start, end: next };
}
