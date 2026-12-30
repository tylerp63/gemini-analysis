"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { formatBytes } from "@/lib/format";
import { type ActiveUpload, useUpload } from "@/app/(app)/_upload/provider";
import { timeLeft, uploadPercent } from "@/app/(app)/_upload/status";
import { Button, Dialog, Progress } from "@/components/ui";
import { limits } from "@/config/plans";
import { BuyCredits } from "./buy-credits";
import type { Balance } from "./new-match-form";
import { TRIAL_USED_TEXT } from "./unfinished";

function headline({ upload, analysis }: ActiveUpload): string {
  if (analysis.state === "starting" || analysis.state === "started") return "Starting the analysis";
  if (analysis.state === "failed") return "Uploaded, not analyzed yet";
  switch (upload.phase) {
    case "paused":
      return "Upload paused";
    case "waiting":
      return "Waiting for a connection";
    case "failed":
      return "Upload stopped";
    case "completing":
      return "Checking the file";
    default:
      return "Uploading";
  }
}

export function UploadPanel({ active, balance }: { active: ActiveUpload; balance: Balance }) {
  const { pause, resume, cancel, retryAnalysis, clear } = useUpload();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const { upload, analysis, matchId, fileName } = active;
  const started = analysis.state === "started";

  useEffect(() => {
    if (started) router.push(`/matches/${matchId}`);
  }, [started, matchId, router]);

  const title = headline(active);
  const percent = uploadPercent(upload);
  const sending = upload.phase === "uploading";
  const details = [
    `${formatBytes(upload.loaded)} of ${formatBytes(upload.total)}`,
    sending && upload.bytesPerSecond ? `${formatBytes(upload.bytesPerSecond)} per second` : null,
    sending ? timeLeft(upload) : null,
  ].filter(Boolean);

  const confirmCancel = async () => {
    setCancelling(true);
    setCancelError(null);
    try {
      await cancel();
    } catch (error) {
      setCancelError(errorMessage(error));
      setCancelling(false);
    }
  };

  const cancelProblem = cancelError && (
    <p role="alert" className="text-sm font-medium text-danger">
      {cancelError}
    </p>
  );

  return (
    <section aria-labelledby="upload-title" className="grid max-w-2xl gap-6">
      <div>
        <h1 id="upload-title" className="text-3xl font-semibold tracking-tight">
          {title}
        </h1>
        <p className="mt-2 break-all text-muted">{fileName}</p>
      </div>
      <p role="status" className="sr-only">
        {title}
      </p>

      <div className="grid gap-3">
        <p className="text-6xl font-semibold tracking-tighter sm:text-7xl">
          {percent}
          <span className="text-3xl text-muted">%</span>
        </p>
        <Progress value={percent} label={`Upload of ${fileName}`} className="h-2" />
        <p className="tnum flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
        </p>
      </div>

      {upload.phase === "waiting" && (
        <p className="text-sm">You are offline. The upload continues by itself when you are back.</p>
      )}
      {upload.problem && (
        <p role="alert" className="text-sm font-medium text-danger">
          {upload.problem.message}
        </p>
      )}

      {analysis.state === "failed" &&
        (analysis.code === "TRIAL_USED" ? (
          <div className="grid justify-items-start gap-6">
            <BuyCredits renewing={balance.renewing}>
              <p className="text-sm">{TRIAL_USED_TEXT}</p>
            </BuyCredits>
            <Button variant="ghost" onClick={confirmCancel} loading={cancelling}>
              Discard this match
            </Button>
            {cancelProblem}
          </div>
        ) : analysis.code === "NO_CREDITS" && balance.credits < 1 ? (
          <BuyCredits renewing={balance.renewing}>
            <p className="text-sm">
              {analysis.message} Your video is stored. {balance.renewing ? "When they arrive" : "After paying"},
              open it from the matches list to start the analysis.
            </p>
          </BuyCredits>
        ) : (
          <div className="grid justify-items-start gap-3">
            <p role="alert" className="text-sm font-medium text-danger">
              {analysis.message}
            </p>
            <Button size="lg" onClick={retryAnalysis}>
              Start the analysis
            </Button>
          </div>
        ))}

      {upload.phase !== "done" && (
        <div className="flex flex-wrap gap-2">
          {(sending || upload.phase === "waiting") && (
            <Button variant="secondary" onClick={pause}>
              Pause
            </Button>
          )}
          {(upload.phase === "paused" || (upload.phase === "failed" && upload.problem?.resumable)) && (
            <Button onClick={resume}>Continue the upload</Button>
          )}
          {upload.problem && !upload.problem.resumable ? (
            <Button onClick={clear}>Start again</Button>
          ) : (
            upload.phase !== "completing" && (
              <Button variant="ghost" onClick={() => setConfirming(true)}>
                Cancel upload
              </Button>
            )
          )}
        </div>
      )}

      {upload.phase !== "done" && (
        <p className="max-w-prose border-t border-line pt-5 text-sm text-muted">
          Keep this tab open. You can use other pages here while it uploads. If the page closes, come
          back to New match within {limits.retention.abandonedUploadHours} hours and choose the same
          file: it continues where it stopped. The analysis starts when the upload is done.
        </p>
      )}

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        busy={cancelling}
        title="Cancel this upload?"
        description="The part already sent is deleted. No credit is used."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={cancelling}>
              Keep uploading
            </Button>
            <Button variant="danger" onClick={confirmCancel} loading={cancelling}>
              Cancel upload
            </Button>
          </>
        }
      >
        {cancelProblem}
      </Dialog>
    </section>
  );
}
