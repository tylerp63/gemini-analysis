import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Report } from "@/components/film/report";
import { getSharedReport } from "@/lib/matches";

interface SharedPageProps {
  params: Promise<{ token: string }>;
}

// A link that was turned off must stop working at once, so nothing here may be cached.
export const dynamic = "force-dynamic";

const load = cache(getSharedReport);

export async function generateMetadata({ params }: SharedPageProps): Promise<Metadata> {
  const report = await load((await params).token);
  return { title: report ? (report.match.title ?? "Match report") : "Link not found" };
}

export default async function SharedPage({ params }: SharedPageProps) {
  const report = await load((await params).token);
  if (!report) notFound();
  return (
    <main id="main">
      <Report
        mode="shared"
        match={{ ...report.match, id: null, my_team: null, my_player: null }}
        events={report.events}
        video={report.video ?? { type: "none", reason: "not_shared" }}
      />
    </main>
  );
}
