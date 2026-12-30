"use client";

import { cn, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import {
  formatHittingPct,
  formatPercent,
  formatRating,
  type PlayerStatLine,
  TEAM_IDS,
  type TeamId,
  type TeamStatSummary,
} from "@/lib/volleyball";
import { TeamMark } from "./contact-label";
import type { PlayKind } from "./model/plays";
import { useReport } from "./report-context";

export function StatsView() {
  const { stats, me } = useReport();
  const mine = me ? stats.players.find((line) => line.team === me.team && line.key === me.key) : undefined;
  return (
    <div className="grid grid-cols-1 gap-10">
      {mine && <MyLine line={mine} />}
      <Comparison />
      <div className="grid grid-cols-1 gap-8">
        {TEAM_IDS.map((team) => (
          <BoxScore key={team} team={team} />
        ))}
        <Glossary />
      </div>
    </div>
  );
}

function MyLine({ line }: { line: PlayerStatLine }) {
  const { showPlays } = useReport();
  const tiles: { label: string; value: string | number; kind: PlayKind }[] = [
    { label: "Kills", value: line.kills, kind: "kill" },
    { label: "Hitting", value: formatHittingPct(line.hitting_pct), kind: "attack" },
    { label: "Aces", value: line.aces, kind: "ace" },
    { label: "Assists", value: line.assists, kind: "assist" },
    { label: "Digs", value: line.digs, kind: "dig" },
    { label: "Stuff blocks", value: line.stuff_blocks, kind: "stuff_block" },
    { label: "Pass rating", value: formatRating(line.pass_rating), kind: "receive" },
  ];
  return (
    <section aria-labelledby="my-line">
      <h2 id="my-line" className="mb-3 text-lg font-semibold">
        You, {line.player}
      </h2>
      <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map((tile) => (
          <li key={tile.label} className="bg-surface last:max-lg:col-span-2">
            <button
              type="button"
              onClick={() => showPlays({ team: line.team, player: line.key, kind: tile.kind })}
              className="grid size-full cursor-pointer gap-0.5 px-4 py-3 text-left hover:bg-sunken focus-visible:-outline-offset-2"
            >
              <span className="text-sm text-muted">{tile.label}</span>
              <span className="text-2xl font-semibold">{tile.value}</span>
              <span className="sr-only">Show these plays</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Metric {
  label: string;
  value: (team: TeamStatSummary) => number | null;
  text?: (team: TeamStatSummary) => string;
  lowerIsBetter?: boolean;
}

const METRICS: Metric[] = [
  { label: "Points won", value: (t) => t.points_won },
  { label: "Points earned", value: (t) => t.earned_points },
  { label: "Kills", value: (t) => t.kills, text: (t) => `${t.kills} of ${t.attack_attempts}` },
  { label: "Hitting", value: (t) => t.hitting_pct, text: (t) => formatHittingPct(t.hitting_pct) },
  { label: "Aces", value: (t) => t.aces, text: (t) => `${t.aces} of ${t.serve_attempts}` },
  { label: "Serves in", value: (t) => t.serve_in_pct, text: (t) => formatPercent(t.serve_in_pct) },
  { label: "Pass rating", value: (t) => t.pass_rating, text: (t) => formatRating(t.pass_rating) },
  {
    label: "Sideout",
    value: (t) => t.sideout_pct,
    text: (t) => withCount(t.sideout_pct, t.sideouts_won, t.sideout_opportunities),
  },
  {
    label: "Points on serve",
    value: (t) => t.break_point_pct,
    text: (t) => withCount(t.break_point_pct, t.break_points_won, t.break_point_opportunities),
  },
  { label: "Stuff blocks", value: (t) => t.stuff_blocks },
  { label: "Digs", value: (t) => t.digs },
  { label: "Unforced errors", value: (t) => t.unforced_errors_committed, lowerIsBetter: true },
];

function withCount(percent: number | null, won: number, total: number): string {
  return percent === null ? "–" : `${formatPercent(percent)} (${won} of ${total})`;
}

function Comparison() {
  const { stats, teams } = useReport();
  const { team_a: a, team_b: b } = stats.teams;
  // Two halves side by side on wide screens, one long table on phones.
  const half = Math.ceil(METRICS.length / 2);
  return (
    <section aria-labelledby="comparison">
      <h2 id="comparison" className="mb-1 text-lg font-semibold">
        Team comparison
      </h2>
      <div className="grid grid-cols-1 gap-x-12 lg:grid-cols-2">
        {[METRICS.slice(0, half), METRICS.slice(half)].map((metrics, index) => (
          <table key={index} className="w-full table-fixed text-sm">
            <caption className="sr-only">Team comparison, part {index + 1} of 2</caption>
            <thead className={cn(index === 1 && "max-lg:sr-only")}>
              <tr className="border-b border-line text-muted">
                <th scope="col" className="w-[36%] py-2 text-left font-medium">
                  <span className="sr-only">Statistic</span>
                </th>
                {TEAM_IDS.map((team) => (
                  <th key={team} scope="col" className="py-2 text-right font-medium">
                    <TeamMark team={team} teams={teams} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metrics.map((metric) => {
                const [left, right] = [metric.value(a), metric.value(b)];
                const lead =
                  left === null || right === null || left === right
                    ? null
                    : left > right !== Boolean(metric.lowerIsBetter)
                      ? "team_a"
                      : "team_b";
                return (
                  <tr key={metric.label} className="border-b border-line">
                    <th scope="row" className="py-2.5 text-left font-normal text-muted">
                      {metric.label}
                    </th>
                    {TEAM_IDS.map((team) => {
                      const summary = stats.teams[team];
                      return (
                        <td key={team} className={cn("tnum py-2.5 text-right", lead === team && "font-semibold")}>
                          {metric.text?.(summary) ?? metric.value(summary)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted">The better number is in bold.</p>
    </section>
  );
}

interface Column {
  short: string;
  name: string;
  /** Opens the plays behind the number. Rates have none. */
  kind?: PlayKind;
  value: (line: PlayerStatLine | TeamStatSummary) => string | number;
}

const isTeam = (line: PlayerStatLine | TeamStatSummary): line is TeamStatSummary => "team_id" in line;

const COLUMNS: Column[] = [
  {
    short: "PTS",
    name: "Points: kills, aces and stuff blocks",
    kind: "earned",
    value: (line) => (isTeam(line) ? line.earned_points : line.points_contributed),
  },
  { short: "K", name: "Kills", kind: "kill", value: (line) => line.kills },
  { short: "E", name: "Attack errors, including blocked attacks", kind: "attack_error", value: (line) => line.attack_errors },
  { short: "TA", name: "Total attacks", kind: "attack", value: (line) => line.attack_attempts },
  { short: "HIT", name: "Hitting: kills minus errors, divided by attacks", value: (line) => formatHittingPct(line.hitting_pct) },
  { short: "AST", name: "Assists", kind: "assist", value: (line) => line.assists },
  { short: "SA", name: "Aces", kind: "ace", value: (line) => line.aces },
  { short: "SE", name: "Service errors", kind: "service_error", value: (line) => line.service_errors },
  { short: "SV", name: "Total serves", kind: "serve", value: (line) => line.serve_attempts },
  { short: "REC", name: "Serves received", kind: "receive", value: (line) => line.receptions },
  { short: "PASS", name: "Pass rating, 0 to 3", value: (line) => formatRating(line.pass_rating) },
  { short: "DIG", name: "Digs", kind: "dig", value: (line) => line.digs },
  { short: "BLK", name: "Stuff blocks", kind: "stuff_block", value: (line) => line.stuff_blocks },
  { short: "BT", name: "Block touches", kind: "block_touch", value: (line) => line.block_touches },
];

function BoxScore({ team }: { team: TeamId }) {
  const { stats, teams, me } = useReport();
  const players = stats.players.filter((line) => line.team === team);
  const total = stats.teams[team];
  return (
    <section aria-labelledby={`box-${team}`}>
      <h2 id={`box-${team}`} className="mb-1 text-lg font-semibold">
        <TeamMark team={team} teams={teams} full />
      </h2>
      <Table label={`${teams[team].name} box score`} className="min-w-[46rem] table-fixed">
        <THead>
          <tr>
            <Th className="sticky left-0 z-10 w-32 bg-canvas pl-0 lg:w-44">Player</Th>
            {COLUMNS.map((column) => (
              <Th key={column.short} numeric className="px-2">
                <abbr title={column.name} className="no-underline">
                  {column.short}
                </abbr>
              </Th>
            ))}
          </tr>
        </THead>
        <TBody>
          {players.map((line) => {
            const isMe = me?.team === team && me.key === line.key;
            return (
              <Tr key={line.key}>
                <Th scope="row" className="sticky left-0 z-10 bg-canvas pl-0">
                  {line.player}
                  {isMe && <span className="font-normal text-muted"> (you)</span>}
                </Th>
                {COLUMNS.map((column) => (
                  <Cell key={column.short} column={column} line={line} team={team} player={line.key} who={line.player} />
                ))}
              </Tr>
            );
          })}
          <tr className="border-t border-control font-semibold">
            <Th scope="row" className="sticky left-0 z-10 bg-canvas pl-0 font-semibold">
              Team
            </Th>
            {COLUMNS.map((column) => (
              <Cell key={column.short} column={column} line={total} team={team} player={null} who={teams[team].name} />
            ))}
          </tr>
        </TBody>
      </Table>
      {players.length === 0 && <p className="py-4 text-sm text-muted">No players were identified on this team.</p>}
    </section>
  );
}

function Cell({
  column,
  line,
  team,
  player,
  who,
}: {
  column: Column;
  line: PlayerStatLine | TeamStatSummary;
  team: TeamId;
  player: string | null;
  who: string;
}) {
  const { showPlays } = useReport();
  const value = column.value(line);
  const { kind } = column;
  if (!kind || value === 0) {
    return (
      <Td numeric className={cn("px-2", (value === 0 || value === "–") && "font-normal text-muted")}>
        {value}
      </Td>
    );
  }
  return (
    <Td numeric className="p-0">
      <button
        type="button"
        onClick={() => showPlays({ team, player, kind })}
        aria-label={`${value}. Show plays: ${who}, ${column.name.toLowerCase()}`}
        className="tnum min-h-11 w-full min-w-11 cursor-pointer px-2 text-right underline decoration-line decoration-1 underline-offset-4 hover:bg-sunken hover:decoration-ink focus-visible:-outline-offset-2 lg:min-h-9 lg:min-w-9"
      >
        {value}
      </button>
    </Td>
  );
}

function Glossary() {
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-2.5 font-medium lg:min-h-9 lg:py-2">What the columns mean</summary>
      <dl className="grid gap-x-8 gap-y-1.5 pt-2 sm:grid-cols-2 lg:grid-cols-3">
        {COLUMNS.map((column) => (
          <div key={column.short} className="flex gap-3">
            <dt className="w-12 shrink-0 font-medium">{column.short}</dt>
            <dd className="text-muted">{column.name}</dd>
          </div>
        ))}
      </dl>
      <p className="pt-3 text-muted">
        A pass rating averages every graded serve receive from 0 (no attack possible) to 3 (every attack
        possible). A dash means there was nothing to measure.
      </p>
    </details>
  );
}
