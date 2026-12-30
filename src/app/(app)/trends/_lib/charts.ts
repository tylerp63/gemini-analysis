import { emptyPlayerCounts, playerRatios } from "@/lib/volleyball/stats";
import type { TrendPoint, TrendTotals } from "@/lib/volleyball/trends";
import type { PlayerCounts } from "@/lib/volleyball/types";

/** Adds up the matches in view. Rates come from the summed counts, so long matches weigh more. */
export function totalsOf(points: readonly TrendPoint[]): TrendTotals {
  const sum = emptyPlayerCounts();
  for (const point of points) {
    for (const field of Object.keys(sum) as (keyof PlayerCounts)[]) sum[field] += point[field];
  }
  return { matches: points.length, ...sum, ...playerRatios(sum) };
}

/** Round axis values that cover `low` to `high`, both ends included. */
export function ticks(low: number, high: number, target = 4): number[] {
  const span = high - low || 1;
  const rough = span / target;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= rough - 1e-9)!;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toFixed(6)));
}

/** Runs of consecutive matches with a value. The line breaks where a match has none. */
export function segments(values: readonly (number | null)[]): number[][] {
  const runs: number[][] = [];
  values.forEach((value, index) => {
    if (value === null) return;
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1] === index - 1) run.push(index);
    else runs.push([index]);
  });
  return runs;
}

/** Which positions get a date under the axis: the ends, and as many between as fit. */
export function labelledPositions(count: number, room: number): number[] {
  if (count === 0) return [];
  const amount = Math.min(count, Math.max(2, room));
  if (count === 1) return [0];
  return [
    ...new Set(Array.from({ length: amount }, (_, i) => Math.round((i * (count - 1)) / (amount - 1)))),
  ];
}
