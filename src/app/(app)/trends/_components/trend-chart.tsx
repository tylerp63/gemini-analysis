"use client";

import { useEffect, useRef, useState } from "react";
import { formatDate } from "@/lib/format";
import { labelledPositions, segments, ticks } from "../_lib/charts";

export interface ChartPoint {
  id: string;
  title: string | null;
  date: string;
  value: number | null;
}

interface TrendChartProps {
  title: string;
  /** What the number means, in a few words. */
  note: string;
  kind: "line" | "column";
  points: readonly ChartPoint[];
  /** Fixed ends of the scale, where the measure has them. Zero is always included. */
  range?: [number, number];
  format: (value: number | null) => string;
  /** The figure for all matches in view, drawn as a dashed line on line charts. */
  overall: { label: string; value: number | null };
  /** The match under the pointer in any of the charts, so they can be read together. */
  active: number | null;
  onActive: (index: number | null) => void;
}

const HEIGHT = 168;
const TOP = 10;
const BOTTOM = 26;
const LEFT = 40;
const RIGHT = 8;
const MAX_COLUMN = 24;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(200, Math.round(entry.contentRect.width)));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

const shortDate = (date: string) => formatDate(date).replace(/, \d{4}$/, "");

export function TrendChart({
  title,
  note,
  kind,
  points,
  range,
  format,
  overall,
  active,
  onActive,
}: TrendChartProps) {
  const [ref, width] = useWidth();
  const values = points.map((point) => point.value);
  const known = values.filter((value): value is number => value !== null);
  const scale = ticks(range?.[0] ?? Math.min(0, ...known), range?.[1] ?? Math.max(0, ...known), 3);
  const low = scale[0]!;
  const high = scale[scale.length - 1]!;

  const plotWidth = width - LEFT - RIGHT;
  const band = plotWidth / points.length;
  const x = (index: number) => LEFT + band * (index + 0.5);
  const y = (value: number) => TOP + ((high - value) / (high - low)) * (HEIGHT - TOP - BOTTOM);
  const column = Math.min(MAX_COLUMN, Math.max(2, band - 2));

  const shown = active === null ? null : points[active];
  const lastKnown = values.findLastIndex((value) => value !== null);
  const at = active ?? points.length - 1;
  const describe = (point: ChartPoint) =>
    `${format(point.value)}, ${point.title ?? "Untitled match"}, ${formatDate(point.date)}`;

  return (
    <figure className="min-w-0">
      <figcaption className="flex items-start justify-between gap-4">
        <span>
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-muted">{note}</span>
        </span>
        {/* Reads the match under the pointer. Otherwise it shows the figure for all of them. */}
        <span className="min-w-0 shrink-0 text-right">
          <span className="block text-2xl leading-6 font-semibold tracking-tight">
            {format(shown ? shown.value : overall.value)}
          </span>
          <span className="mt-1 block max-w-72 truncate text-xs text-muted">
            {shown ? shortDate(shown.date) : overall.label}
            {shown?.title && <span className="hidden sm:inline">, {shown.title}</span>}
          </span>
        </span>
      </figcaption>

      <div
        ref={ref}
        className="relative mt-3 rounded-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
        onPointerMove={(event) => {
          const left = event.currentTarget.getBoundingClientRect().left;
          const index = Math.floor((event.clientX - left - LEFT) / band);
          onActive(Math.min(points.length - 1, Math.max(0, index)));
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") onActive(null);
        }}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true" className="block max-w-full">
          {scale.map((tick) => (
            <g key={tick}>
              <line
                x1={LEFT}
                x2={width - RIGHT}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? "var(--color-control)" : "var(--color-line)"}
              />
              <text
                x={LEFT - 8}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="tnum fill-muted text-[11px]"
              >
                {format(tick)}
              </text>
            </g>
          ))}

          {active !== null && (
            <line
              x1={x(active)}
              x2={x(active)}
              y1={TOP}
              y2={HEIGHT - BOTTOM}
              stroke="var(--color-control)"
            />
          )}

          {kind === "line" && overall.value !== null && (
            <line
              x1={LEFT}
              x2={width - RIGHT}
              y1={y(overall.value)}
              y2={y(overall.value)}
              stroke="var(--color-muted)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />
          )}

          {kind === "column"
            ? values.map((value, index) =>
                value === null || value === 0 ? null : (
                  <path
                    key={points[index]!.id}
                    d={columnPath(x(index) - column / 2, y(value), column, y(0) - y(value))}
                    fill={index === active ? "var(--color-accent-strong)" : "var(--color-accent)"}
                    fillOpacity={active === null || index === active ? 1 : 0.45}
                  />
                ),
              )
            : segments(values).map((run) => (
                <polyline
                  key={run[0]}
                  points={run.map((index) => `${x(index)},${y(values[index]!)}`).join(" ")}
                  fill="none"
                  stroke="var(--color-accent)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}

          {kind === "line" &&
            values.map((value, index) => {
              if (value === null) return null;
              const lonely = values[index - 1] == null && values[index + 1] == null;
              if (index !== active && index !== lastKnown && points.length > 16 && !lonely) return null;
              return (
                <circle
                  key={points[index]!.id}
                  cx={x(index)}
                  cy={y(value)}
                  r={index === active ? 5.5 : 4}
                  fill="var(--color-accent)"
                  stroke="var(--color-canvas)"
                  strokeWidth={2}
                />
              );
            })}

          {labelledPositions(points.length, Math.floor(plotWidth / 90)).map((index) => (
            <text
              key={index}
              x={Math.min(width - RIGHT - 18, Math.max(LEFT + 14, x(index)))}
              y={HEIGHT - 8}
              textAnchor="middle"
              className="fill-muted text-[11px]"
            >
              {shortDate(points[index]!.date)}
            </text>
          ))}
        </svg>
        {/* The keyboard and screen reader way through the matches. */}
        <input
          type="range"
          aria-label={`${title} by match`}
          aria-valuetext={describe(points[at]!)}
          min={0}
          max={points.length - 1}
          value={at}
          onChange={(event) => onActive(event.target.valueAsNumber)}
          onFocus={(event) => {
            if (event.target.matches(":focus-visible")) onActive(at);
          }}
          onBlur={() => onActive(null)}
          className="absolute inset-0 m-0 size-full cursor-crosshair touch-pan-y opacity-0"
        />
      </div>
    </figure>
  );
}

/** A column with a rounded top and a flat base. */
function columnPath(left: number, top: number, width: number, height: number): string {
  const radius = Math.min(4, width / 2, height);
  return `M${left},${top + height}V${top + radius}Q${left},${top} ${left + radius},${top}H${left + width - radius}Q${left + width},${top} ${left + width},${top + radius}V${top + height}Z`;
}
