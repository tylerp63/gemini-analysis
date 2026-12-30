"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatDate } from "@/lib/format";
import { Field, Select, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import { formatHittingPct, formatRating } from "@/lib/volleyball/format";
import type { SeasonTrends, TrendPoint } from "@/lib/volleyball/trends";
import { totalsOf } from "../_lib/charts";
import { TrendChart } from "./trend-chart";

const RANGES = [5, 10, 20];

const count = (value: number | null) => (value === null ? "–" : String(Math.round(value * 10) / 10));

export function Season({ points }: { points: SeasonTrends["points"] }) {
  const [last, setLast] = useState<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const visible = useMemo(() => (last === null ? points : points.slice(-last)), [points, last]);
  const totals = useMemo(() => totalsOf(visible), [visible]);
  const ranges = RANGES.filter((range) => range < points.length);
  const perMatch = (value: number) => value / totals.matches;

  const series = (pick: (point: TrendPoint) => number | null) =>
    visible.map((point) => ({
      id: point.match_id,
      title: point.title,
      date: point.date,
      value: pick(point),
    }));
  const shared = { active, onActive: setActive };

  const figures = [
    { label: "Hitting", value: formatHittingPct(totals.hitting_pct) },
    { label: "Passing", value: formatRating(totals.pass_rating) },
    { label: "Kills", value: String(totals.kills) },
    { label: "Aces", value: String(totals.aces) },
    { label: "Stuff blocks", value: String(totals.stuff_blocks) },
    { label: "Digs", value: String(totals.digs) },
  ];

  return (
    <div className="grid gap-12">
      {ranges.length > 0 && (
        <Field label="Matches shown" className="max-w-48">
          <Select
            value={last ?? "all"}
            onChange={(event) => {
              setActive(null);
              setLast(event.target.value === "all" ? null : Number(event.target.value));
            }}
          >
            <option value="all">All {points.length}</option>
            {ranges.map((range) => (
              <option key={range} value={range}>
                Last {range}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <dl className="grid grid-cols-3 gap-y-6 border-y-2 border-t-ink border-b-line py-5 sm:grid-cols-6">
        {figures.map(({ label, value }) => (
          <div key={label} className="flex flex-col-reverse justify-end gap-1">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="text-3xl font-semibold tracking-tight sm:text-4xl">{value}</dd>
          </div>
        ))}
      </dl>

      {visible.length > 1 ? (
        <section aria-label="Charts" className="grid gap-x-14 gap-y-12 lg:grid-cols-2">
          <TrendChart
            {...shared}
            title="Hitting percentage"
            note="Kills minus errors, per attempt"
            kind="line"
            points={series((point) => point.hitting_pct)}
            format={formatHittingPct}
            overall={{ label: "Overall, dashed line", value: totals.hitting_pct }}
          />
          <TrendChart
            {...shared}
            title="Passing"
            note="Average serve receive grade, 0 to 3"
            kind="line"
            range={[0, 3]}
            points={series((point) => point.pass_rating)}
            format={formatRating}
            overall={{ label: "Overall, dashed line", value: totals.pass_rating }}
          />
          <TrendChart
            {...shared}
            title="Points"
            note="Kills, aces and stuff blocks"
            kind="column"
            points={series((point) => point.points_contributed)}
            format={count}
            overall={{ label: "Average per match", value: perMatch(totals.points_contributed) }}
          />
          <TrendChart
            {...shared}
            title="Digs"
            note="Attacks kept in play"
            kind="column"
            points={series((point) => point.digs)}
            format={count}
            overall={{ label: "Average per match", value: perMatch(totals.digs) }}
          />
        </section>
      ) : (
        <p className="text-muted">Charts appear here after your second match.</p>
      )}

      <section className="min-w-0">
        <h2 className="mb-2 text-xl font-semibold tracking-tight">Match by match</h2>
        <Table label="Your statistics by match">
          <THead>
            <Tr>
              <Th className="pl-0">Match</Th>
              <Th numeric>Kills</Th>
              <Th numeric>Errors</Th>
              <Th numeric>Attempts</Th>
              <Th numeric>Hitting</Th>
              <Th numeric>Aces</Th>
              <Th numeric>Service errors</Th>
              <Th numeric>Stuff blocks</Th>
              <Th numeric>Digs</Th>
              <Th numeric>Assists</Th>
              <Th numeric>Passing</Th>
              <Th numeric className="pr-0">
                Points
              </Th>
            </Tr>
          </THead>
          <TBody>
            {[...visible].reverse().map((point) => (
              <Tr key={point.match_id}>
                <Th scope="row" className="pl-0">
                  <Link
                    href={`/matches/${point.match_id}`}
                    className="block max-w-60 truncate py-1 underline-offset-4 hover:underline"
                  >
                    {point.title ?? "Untitled match"}
                  </Link>
                  <span className="block font-normal text-muted">{formatDate(point.date)}</span>
                </Th>
                <Td numeric>{point.kills}</Td>
                <Td numeric>{point.attack_errors}</Td>
                <Td numeric>{point.attack_attempts}</Td>
                <Td numeric>{formatHittingPct(point.hitting_pct)}</Td>
                <Td numeric>{point.aces}</Td>
                <Td numeric>{point.service_errors}</Td>
                <Td numeric>{point.stuff_blocks}</Td>
                <Td numeric>{point.digs}</Td>
                <Td numeric>{point.assists}</Td>
                <Td numeric>{formatRating(point.pass_rating)}</Td>
                <Td numeric className="pr-0">
                  {point.points_contributed}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </section>
    </div>
  );
}
