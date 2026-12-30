"use client";

import { type ReactNode, useState } from "react";
import { formatDuration } from "@/lib/format";
import { Field, Input } from "@/components/ui";
import { formatTimestamp, parseTimestamp } from "@/lib/volleyball/format";
import { moveEnd, moveStart, type VideoWindow } from "../_lib/window";

interface WindowPickerProps {
  value: VideoWindow;
  onChange: (value: VideoWindow) => void;
  duration: number | null;
  /** Longest window allowed, in seconds. */
  max: number;
  currentTime: () => number | null;
  onSeek: (seconds: number) => void;
  error?: string | null;
}

export function WindowPicker({
  value,
  onChange,
  duration,
  max,
  currentTime,
  onSeek,
  error,
}: WindowPickerProps) {
  const setStart = (seconds: number) => {
    const next = moveStart(value, seconds, max, duration);
    onChange(next);
    onSeek(next.start);
  };
  const setEnd = (seconds: number) => {
    const next = moveEnd(value, seconds, max, duration);
    onChange(next);
    onSeek(next.end);
  };
  const total = duration === null ? null : Math.floor(duration);
  const end = value.end;

  return (
    <div className="grid gap-4">
      {total !== null && end !== null && (
        <Track
          total={total}
          start={value.start}
          end={end}
          onStart={setStart}
          onEnd={setEnd}
        />
      )}
      <div className="grid grid-cols-2 gap-4 sm:max-w-md">
        <TimeField
          label="Start"
          seconds={value.start}
          onCommit={setStart}
          onUseCurrent={() => {
            const now = currentTime();
            if (now !== null) onChange(moveStart(value, now, max, duration));
          }}
        />
        <TimeField
          label="End"
          seconds={end}
          onCommit={setEnd}
          onUseCurrent={() => {
            const now = currentTime();
            if (now !== null) onChange(moveEnd(value, now, max, duration));
          }}
        />
      </div>
      <p className="text-sm text-muted">
        {end === null ? (
          <>Type when the match starts and ends, like 1:42:30.</>
        ) : (
          <>
            <span className="tnum font-medium text-ink">{formatDuration(end - value.start)}</span>{" "}
            selected. The limit is {formatDuration(max)}.
          </>
        )}
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const THUMB =
  "pointer-events-none absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent focus-visible:outline-none " +
  "[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-11 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-sm [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-surface [&::-webkit-slider-thumb]:bg-accent " +
  "[&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:h-10 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-sm [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-surface [&::-moz-range-thumb]:bg-accent " +
  "focus-visible:[&::-webkit-slider-thumb]:outline-2 focus-visible:[&::-webkit-slider-thumb]:outline-accent focus-visible:[&::-moz-range-thumb]:outline-2 focus-visible:[&::-moz-range-thumb]:outline-accent";

/** The whole video as a bar with a handle at each end of the chosen part. */
function Track({
  total,
  start,
  end,
  onStart,
  onEnd,
}: {
  total: number;
  start: number;
  end: number;
  onStart: (seconds: number) => void;
  onEnd: (seconds: number) => void;
}) {
  const percent = (seconds: number) => `${(seconds / total) * 100}%`;
  return (
    <div className="grid gap-1">
      <div className="relative h-11">
        <div className="absolute inset-x-0 inset-y-1.5 overflow-hidden rounded-sm bg-line">
          <div
            className="absolute inset-y-0 bg-accent/25"
            style={{ left: percent(start), width: percent(end - start) }}
          />
        </div>
        <input
          type="range"
          aria-label="Start of the part to analyze"
          aria-valuetext={formatTimestamp(start)}
          min={0}
          max={total}
          value={start}
          onChange={(event) => onStart(event.target.valueAsNumber)}
          className={THUMB}
          // At the far end the start handle must stay on top, or neither could be moved.
          style={{ zIndex: start > total / 2 ? 2 : 1 }}
        />
        <input
          type="range"
          aria-label="End of the part to analyze"
          aria-valuetext={formatTimestamp(end)}
          min={0}
          max={total}
          value={end}
          onChange={(event) => onEnd(event.target.valueAsNumber)}
          className={THUMB}
          style={{ zIndex: 1 }}
        />
      </div>
      <div aria-hidden="true" className="tnum flex justify-between text-xs text-muted">
        <span>{formatTimestamp(0)}</span>
        <span>{formatTimestamp(total)}</span>
      </div>
    </div>
  );
}

function TimeField({
  label,
  seconds,
  onCommit,
  onUseCurrent,
}: {
  label: ReactNode;
  seconds: number | null;
  onCommit: (seconds: number) => void;
  onUseCurrent: () => void;
}) {
  /** What is being typed. Null while the field simply shows the value. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    if (draft.trim() === "" && seconds === null) {
      setDraft(null);
      return;
    }
    const parsed = parseTimestamp(draft);
    if (parsed === null) {
      setError("Use a time like 1:42:30.");
      return;
    }
    setDraft(null);
    setError(null);
    onCommit(parsed);
  };

  return (
    <div className="grid content-start gap-1">
      <Field label={label} error={error}>
        <Input
          value={draft ?? (seconds === null ? "" : formatTimestamp(seconds))}
          placeholder="0:00:00"
          autoComplete="off"
          className="tnum"
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            commit();
          }}
        />
      </Field>
      <button
        type="button"
        onClick={() => {
          setDraft(null);
          setError(null);
          onUseCurrent();
        }}
        className="min-h-11 cursor-pointer justify-self-start text-left text-sm underline underline-offset-4 sm:min-h-8"
      >
        Use player position
      </button>
    </div>
  );
}
