"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Progress } from "@/components/ui";
import { useUpload } from "./provider";
import { uploadPercent } from "./status";

/** A thin line under the header while an upload runs and its own page is not open. */
export function UploadBar() {
  const { active, clear } = useUpload();
  const pathname = usePathname();
  if (!active || pathname === "/matches/new") return null;

  const { upload, analysis, matchId } = active;
  if (analysis.state === "started") {
    if (pathname === `/matches/${matchId}`) return null;
    return (
      <Bar>
        <p>The upload finished and the analysis has started.</p>
        <span className="flex gap-4">
          <Link href={`/matches/${matchId}`} onClick={clear} className="py-3 font-medium underline underline-offset-4">
            Open match
          </Link>
          <button type="button" onClick={clear} className="cursor-pointer py-3 text-muted underline underline-offset-4">
            Dismiss
          </button>
        </span>
      </Bar>
    );
  }

  const percent = uploadPercent(upload);
  const stopped =
    upload.phase === "failed" || upload.phase === "paused" || analysis.state === "failed";
  return (
    <Bar>
      <p className="min-w-0 truncate">
        {stopped ? "Upload needs attention" : `Uploading ${active.fileName}`}
        <span className="tnum ml-2 text-muted">{percent}%</span>
      </p>
      <Progress value={percent} label="Upload progress" className="order-last sm:order-none sm:max-w-60" />
      <Link href="/matches/new" className="py-3 font-medium underline underline-offset-4">
        {stopped ? "Fix it" : "Details"}
      </Link>
    </Bar>
  );
}

function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-b border-line bg-surface text-sm">
      <div className="page flex flex-wrap items-center justify-between gap-x-6 pb-2 sm:flex-nowrap sm:pb-0">
        {children}
      </div>
    </div>
  );
}
