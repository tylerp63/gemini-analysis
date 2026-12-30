"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, LinkButton, Progress } from "@/components/ui";
import { limits } from "@/config/plans";
import { site } from "@/config/site";
import { type JobView, type MatchStatus as Status, stageLabel } from "@/lib/contracts";
import { errorMessage, RequestError } from "@/lib/api-client";
import { api } from "./api";

interface MatchStatusProps {
  matchId: string;
  title: string | null;
  status: Status;
  job: JobView | null;
  simulated: boolean;
  /** False once an uploaded file has been removed. Always true for YouTube. */
  sourceAvailable: boolean;
}

const POLL_MS = 4000;
const SLOW_POLL_MS = 20_000;

/** Everything before a report exists: not started, running, or failed. */
export function MatchStatusView({
  matchId,
  title,
  status: firstStatus,
  job: firstJob,
  simulated,
  sourceAvailable,
}: MatchStatusProps) {
  const router = useRouter();
  const [state, setState] = useState({ status: firstStatus, job: firstJob });
  const [offline, setOffline] = useState(false);
  const { status, job } = state;
  const running = status === "queued" || status === "processing";
  const active = running || status === "ready";

  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const poll = async () => {
      let delay = POLL_MS;
      try {
        const next = await api.status(matchId, abort.signal);
        failures = 0;
        setOffline(false);
        setState({ status: next.status, job: next.job });
        if (next.status === "ready") router.refresh();
      } catch {
        if (abort.signal.aborted) return;
        failures += 1;
        if (failures > 1) setOffline(true);
        delay = Math.min(SLOW_POLL_MS, POLL_MS * 2 ** failures);
      }
      schedule(document.hidden ? SLOW_POLL_MS : delay);
    };
    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(poll, delay);
    };
    // Coming back to the tab should show the news right away.
    const onVisible = () => {
      if (!document.hidden) schedule(0);
    };
    schedule(POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, matchId, router]);

  return (
    <div className="page grid max-w-2xl gap-8 pt-10 pb-20 sm:pt-16">
      <header className="grid gap-2">
        <h1 className="text-2xl font-semibold">{title ?? "Your match"}</h1>
        {simulated && (
          <div>
            <Badge tone="warning">Simulated analysis for testing</Badge>
          </div>
        )}
      </header>
      {active ? (
        <Running job={job} ready={status === "ready"} offline={offline} />
      ) : (
        <Stopped
          matchId={matchId}
          status={status}
          job={job}
          sourceAvailable={sourceAvailable}
          onStarted={() => setState({ status: "queued", job: null })}
        />
      )}
    </div>
  );
}

function Running({ job, ready, offline }: { job: JobView | null; ready: boolean; offline: boolean }) {
  const progress = ready ? 100 : Math.round(job?.progress ?? 0);
  const label = ready ? "Opening the report" : stageLabel(job?.stage ?? "queued");
  return (
    <section className="grid gap-5">
      <div className="grid gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <p role="status" className="font-medium">
            {label}
          </p>
          <span className="tnum text-sm text-muted">{progress}%</span>
        </div>
        <Progress value={progress} label="Analysis progress" />
      </div>
      <p className="max-w-prose text-muted">
        A full match takes a while. You can close this page: the analysis keeps going, and the report will be in
        your matches when it is done.
      </p>
      {offline && (
        <p role="status" className="text-sm text-warning">
          We cannot reach the server for news right now. We will keep trying.
        </p>
      )}
      <div>
        <LinkButton href="/matches" variant="secondary">
          Back to matches
        </LinkButton>
      </div>
    </section>
  );
}

/** Failures where the same video can work on a second try. The others need a different video or time range. */
const RETRYABLE = new Set(["AI_UNAVAILABLE", "INTERNAL", "STALE", "DISPATCH_FAILED"]);

function Stopped({
  matchId,
  status,
  job,
  sourceAvailable,
  onStarted,
}: {
  matchId: string;
  status: Status;
  job: JobView | null;
  sourceAvailable: boolean;
  onStarted: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"retry" | "delete" | null>(null);
  const [error, setError] = useState<{ message: string; needsCredits: boolean } | null>(null);
  const [sourceMissing, setSourceMissing] = useState(false);
  const failed = status === "failed";
  const retryable = failed && RETRYABLE.has(job?.error?.code ?? "INTERNAL");
  const removed = retryable && (sourceMissing || !sourceAvailable);
  const canRetry = retryable && !removed;

  const retry = async () => {
    setBusy("retry");
    setError(null);
    try {
      await api.analyze(matchId);
      onStarted();
    } catch (cause) {
      const code = cause instanceof RequestError ? cause.code : null;
      if (code === "UPLOAD_INCOMPLETE") return setSourceMissing(true);
      setError({
        message: errorMessage(cause),
        needsCredits: code === "NO_CREDITS" || code === "TRIAL_USED",
      });
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    setBusy("delete");
    setError(null);
    try {
      await api.deleteMatch(matchId);
      router.push("/matches");
      router.refresh();
    } catch (cause) {
      setError({ message: errorMessage(cause), needsCredits: false });
      setBusy(null);
    }
  };

  return (
    <section className="grid gap-5">
      <div className="grid gap-1.5">
        <h2 className="text-lg font-semibold">
          {failed ? "The analysis did not finish" : status === "uploading" ? "The upload is not finished" : "The analysis has not started"}
        </h2>
        <p className="max-w-prose text-muted">
          {removed
            ? `The uploaded file is no longer stored. After a failed analysis it is kept for ${limits.retention.abandonedUploadHours} hours. To try again, upload the video as a new match.`
            : failed
              ? (job?.error?.message ?? "Something went wrong during the analysis. Try again.")
              : "An upload that was interrupted can be continued on the same computer. You can also start again with another video."}
        </p>
        {failed && <p className="max-w-prose text-muted">Your match credit or free analysis was returned.</p>}
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error.message}{" "}
          {error.needsCredits && (
            <Link href="/settings#billing" className="underline underline-offset-4">
              See plans and extra matches
            </Link>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canRetry ? (
          <Button onClick={retry} loading={busy === "retry"} disabled={busy === "delete"}>
            Try again
          </Button>
        ) : (
          <LinkButton href="/matches/new">{failed ? "Use another video" : "Continue"}</LinkButton>
        )}
        <Button variant="secondary" onClick={remove} loading={busy === "delete"} disabled={busy === "retry"}>
          Delete this match
        </Button>
      </div>
      {failed && (
        <p className="text-sm text-muted">
          If this keeps happening, write to{" "}
          <a href={`mailto:${site.supportEmail}`} className="text-accent underline underline-offset-4">
            {site.supportEmail}
          </a>
          .
        </p>
      )}
    </section>
  );
}
