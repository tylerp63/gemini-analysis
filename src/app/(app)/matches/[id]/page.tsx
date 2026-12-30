import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { requireAppUser } from "@/app/(app)/_lib/session";
import { MatchStatusView } from "@/components/film/match-status";
import { Report } from "@/components/film/report";
import type { FilmVideo } from "@/components/film/types";
import { getMatchReport, type MatchReport } from "@/lib/matches";
import { hasStoredSource } from "@/lib/matches/uploads";

interface MatchPageProps {
  params: Promise<{ id: string }>;
}

const load = cache(async (id: string) => {
  const user = await requireAppUser();
  return getMatchReport(user.id, id);
});

export async function generateMetadata({ params }: MatchPageProps): Promise<Metadata> {
  const report = await load((await params).id);
  return { title: report?.match.title ?? "Match" };
}

function filmVideo({ video, match }: MatchReport): FilmVideo {
  if (video) return video;
  const expired =
    match.video_deleted_at !== null ||
    (match.video_expires_at !== null && Date.parse(match.video_expires_at) <= Date.now());
  return { type: "none", reason: expired ? "expired" : "missing" };
}

export default async function MatchPage({ params }: MatchPageProps) {
  const report = await load((await params).id);
  if (!report) notFound();
  const { match } = report;

  return (
    <main id="main">
      {match.status === "ready" ? (
        <Report
          mode="owner"
          // Send the browser only what the report shows. Storage keys stay on the server.
          match={{
            id: match.id,
            title: match.title,
            match_date: match.match_date,
            window_start: match.window_start,
            window_end: match.window_end,
            is_simulated: match.is_simulated,
            team_a: match.team_a,
            team_b: match.team_b,
            tactical_summary: match.tactical_summary,
            my_team: match.my_team,
            my_player: match.my_player,
          }}
          events={report.events.map(({ match_id: _m, original, created_at: _c, ...event }) => ({
            ...event,
            original: original && {
              team: original.team,
              action: original.action,
              result: original.result,
              point_winner: original.point_winner,
            },
          }))}
          video={filmVideo(report)}
          videoDeletedAt={match.video_deleted_at ?? match.video_expires_at}
          extras={{
            highlights: report.highlights.map((item) => ({ ...item, output_key: null })),
            shareLinks: report.share_links,
          }}
        />
      ) : (
        <MatchStatusView
          // A new analysis starts the page over.
          key={report.job?.id ?? "none"}
          matchId={match.id}
          title={match.title}
          status={match.status}
          job={report.job}
          simulated={match.is_simulated}
          sourceAvailable={match.source_type === "youtube" || hasStoredSource(match)}
        />
      )}
    </main>
  );
}
