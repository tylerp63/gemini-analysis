"use client";

import { Download, Pencil, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Button, buttonClass, cn } from "@/components/ui";
import type { TeamId } from "@/lib/volleyball";
import { api } from "./api";
import { TeamSwatch } from "./contact-label";
import { formatDate } from "@/lib/format";
import { useReport } from "./report-context";

export function ReportHeader() {
  const { mode, match, me, edits, video } = useReport();
  const expires = video.type === "upload" ? video.expires_at : null;
  return (
    <header className="flex flex-col gap-x-10 gap-y-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="grid min-w-0 gap-1.5">
        <h1 className="text-xl font-semibold sm:text-2xl">{match.title ?? "Untitled match"}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          {match.match_date && <span>{formatDate(match.match_date)}</span>}
          {mode === "sample" ? (
            <span>
              Sample match, tagged by hand.{me && ` Shown as player ${me.label} would see it.`}
            </span>
          ) : match.is_simulated ? (
            <Badge tone="warning">Simulated result, not from this video</Badge>
          ) : (
            <span>AI estimates</span>
          )}
          {mode === "owner" && expires && <span>Video kept until {formatDate(expires)}</span>}
          <span role="status">{edits.saving ? "Saving" : ""}</span>
        </p>
      </div>
      <Scoreboard />
    </header>
  );
}

export function ReportActions({ onShare, onDetails }: { onShare: () => void; onDetails: () => void }) {
  const { match } = useReport();
  if (!match.id) return null;
  return (
    <div className="flex shrink-0 gap-1">
      <Button variant="ghost" size="sm" onClick={onDetails}>
        <Pencil aria-hidden="true" className="size-4" /> Details
      </Button>
      <a href={api.exportUrl(match.id)} download className={buttonClass({ variant: "ghost", size: "sm" })}>
        <Download aria-hidden="true" className="size-4" /> CSV
      </a>
      <Button variant="ghost" size="sm" onClick={onShare}>
        <Share2 aria-hidden="true" className="size-4" /> Share
      </Button>
    </div>
  );
}

function Scoreboard() {
  const { stats, teams } = useReport();
  const { sets, sets_won: won } = stats;
  const oneSet = sets.length <= 1;
  const row = (team: TeamId): ReactNode => {
    const other = team === "team_a" ? "team_b" : "team_a";
    return (
      <tr className={cn(team === "team_b" && "border-t border-line")}>
        <th scope="row" className="py-1.5 pr-6 text-left font-medium">
          <span className="flex items-center gap-2">
            <TeamSwatch team={team} />
            <span className="line-clamp-2">{teams[team].name}</span>
          </span>
        </th>
        {!oneSet && (
          <td className="tnum w-12 py-1.5 text-center text-lg font-semibold">{won[team]}</td>
        )}
        {sets.map((set) => (
          <td
            key={set.set_number}
            className={cn(
              "tnum py-1.5 text-center",
              oneSet ? "w-14 text-right text-xl font-semibold" : "w-9",
              set[team] > set[other] ? "font-semibold" : "text-muted",
            )}
          >
            {set[team]}
          </td>
        ))}
      </tr>
    );
  };
  if (sets.length === 0) return null;
  return (
    <table className="w-full shrink-0 text-sm max-lg:border-y max-lg:border-line lg:w-auto lg:min-w-[23rem]">
      <caption className="sr-only">Score{oneSet ? "" : " by set"}</caption>
      <thead className={cn(oneSet ? "sr-only" : "text-sm text-muted")}>
        <tr>
          <th scope="col" className="font-medium">
            <span className="sr-only">Team</span>
          </th>
          {!oneSet && (
            <th scope="col" className="font-medium">
              Sets
            </th>
          )}
          {sets.map((set) => (
            <th key={set.set_number} scope="col" className="tnum text-center font-medium">
              <span className="sr-only">Set </span>
              {set.set_number}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {row("team_a")}
        {row("team_b")}
      </tbody>
    </table>
  );
}
