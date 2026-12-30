"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { TeamSwatch } from "@/components/film/contact-label";
import { teamViews } from "@/components/film/types";
import { Badge, Progress } from "@/components/ui";
import { type MatchStatusResponse, stageLabel } from "@/lib/contracts";
import type { MatchListItem } from "@/lib/matches";
import type { TeamId } from "@/lib/volleyball";
import { request } from "@/lib/api-client";
import { formatDate } from "@/lib/format";

const POLL_MS = 8_000;
type Live = Record<string, MatchStatusResponse>;

const isRunning = (status: string) => status === "queued" || status === "processing";

/** Follows the matches being analyzed, and loads the page's data again when one of them ends. */
function useLiveStatus(matches: MatchListItem[]): Live {
  const router = useRouter();
  const [live, setLive] = useState<Live>({});
  const running = useMemo(
    () => matches.filter((match) => isRunning(match.status)).map((match) => match.id).join(","),
    [matches],
  );

  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        const results = await Promise.allSettled(
          running
            .split(",")
            .map((id) =>
              request<MatchStatusResponse>("GET", `/api/matches/${id}/status`, undefined, controller.signal),
            ),
        );
        if (controller.signal.aborted) return;
        const fresh = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
        setLive((current) => ({
          ...current,
          ...Object.fromEntries(fresh.map((status) => [status.match_id, status])),
        }));
        if (fresh.some((status) => !isRunning(status.status))) router.refresh();
      }
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [running, router]);

  return live;
}

export function MatchRows({ matches }: { matches: MatchListItem[] }) {
  const live = useLiveStatus(matches);
  return (
    <ul className="border-t border-line">
      {matches.map((match) => (
        <MatchRowItem key={match.id} match={match} live={live[match.id]} />
      ))}
    </ul>
  );
}

function matchTitle(match: MatchListItem): string {
  if (match.title) return match.title;
  const { team_a: a, team_b: b } = match;
  if (a?.name && b?.name) return `${a.name} vs. ${b.name}`;
  return a?.name ?? b?.name ?? "Untitled match";
}

function MatchRowItem({ match, live }: { match: MatchListItem; live?: MatchStatusResponse }) {
  // A refresh of the page is newer than the last poll once the match has ended.
  const status = isRunning(match.status) ? (live?.status ?? match.status) : match.status;
  const waiting = status === "draft" || status === "uploading";
  const href = waiting ? `/matches/new?resume=${match.id}` : `/matches/${match.id}`;

  return (
    <li className="group relative border-b border-line hover:bg-surface">
      <div className="grid min-h-20 items-center gap-x-8 gap-y-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)] sm:px-2">
        <div className="min-w-0">
          <Link
            href={href}
            className="block text-lg font-semibold tracking-tight break-words underline-offset-4 group-hover:underline after:absolute after:inset-0"
          >
            {matchTitle(match)}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span>
              {match.match_date
                ? formatDate(match.match_date)
                : `Added ${formatDate(match.created_at)}`}
            </span>
            {match.my_player && <span>You: {match.my_player}</span>}
            {match.is_trial && <span>Free analysis</span>}
            {match.is_simulated && <Badge tone="warning">Simulated</Badge>}
          </p>
        </div>
        <Outcome match={match} status={status} live={live} />
      </div>
    </li>
  );
}

function Outcome({
  match,
  status,
  live,
}: {
  match: MatchListItem;
  status: MatchListItem["status"];
  live?: MatchStatusResponse;
}) {
  if (isRunning(status)) {
    const job = live?.job ?? match.job;
    return (
      <div className="grid gap-2 sm:w-56">
        <p className="flex justify-between gap-4 text-sm">
          <span>{stageLabel(job?.stage ?? "queued")}</span>
          <span className="tnum text-muted">{Math.round(job?.progress ?? 0)}%</span>
        </p>
        <Progress value={job?.progress ?? 0} label={`Analysis of ${matchTitle(match)}`} />
      </div>
    );
  }
  if (status === "failed") return <State tone="text-danger" title="Not finished" detail="Open to see why" />;
  if (status === "uploading") return <State title="Upload not finished" detail="Continue" />;
  if (status === "draft") return <State title="Not analyzed yet" detail="Continue" />;
  if (!match.sets?.length) return <State title="Ready" detail="Open the report" />;
  return <Score match={match} />;
}

function State({ title, detail, tone }: { title: string; detail: string; tone?: string }) {
  return (
    <p className="text-sm sm:text-right">
      <span className={`block font-medium ${tone ?? ""}`}>{title}</span>
      <span className="block text-muted">{detail}</span>
    </p>
  );
}

/** Set scores in two rows, the way a scoreboard shows them. */
function Score({ match }: { match: MatchListItem }) {
  const teams = teamViews(match);
  const sets = match.sets!;
  return (
    <table className="tnum text-sm sm:ml-auto">
      <caption className="sr-only">Score by set</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">Team</th>
          {sets.map((set) => (
            <th key={set.set_number} scope="col">
              Set {set.set_number}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {(["team_a", "team_b"] as TeamId[]).map((team) => (
          <tr key={team}>
            <th scope="row" className="pr-4 text-left font-medium">
              <span className="flex items-center gap-2">
                <TeamSwatch team={team} />
                <span className="block max-w-32 truncate">
                  {teams[team].code}
                  {match.my_team === team && <span className="font-normal text-muted"> (you)</span>}
                </span>
              </span>
            </th>
            {sets.map((set) => (
              <td
                key={set.set_number}
                className={`w-9 py-0.5 text-right ${set.winner === team ? "font-semibold" : "text-muted"}`}
              >
                {set[team]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
