"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useId, useState } from "react";
import { errorMessage, RequestError, request } from "@/lib/api-client";
import { formatDuration } from "@/lib/format";
import { ACCEPTED_FILES } from "@/app/(app)/_upload/browser";
import { discardMatch, useUpload } from "@/app/(app)/_upload/provider";
import { sentBytes, type UploadRecord } from "@/app/(app)/_upload/records";
import { Button, buttonClass, Card, Progress } from "@/components/ui";
import type { AnalyzeResponse } from "@/lib/contracts";
import { BuyCredits } from "./buy-credits";
import type { Balance } from "./new-match-form";
import { fileProblem } from "./source-chooser";

function FileButton({
  children,
  onFile,
  disabled,
}: {
  children: ReactNode;
  onFile: (file: File) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <span className="inline-flex">
      <input
        id={id}
        type="file"
        accept={ACCEPTED_FILES}
        disabled={disabled}
        className="peer sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = "";
        }}
      />
      <label
        htmlFor={id}
        className={buttonClass({
          className:
            "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:cursor-progress peer-disabled:opacity-50",
        })}
      >
        {children}
      </label>
    </span>
  );
}

function useTask() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const run = async (action: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (problem) {
      setError({
        code: problem instanceof RequestError ? problem.code : "INTERNAL",
        message: errorMessage(problem),
      });
    }
    setPending(false);
  };
  return { pending, error, run };
}

/** An upload that stopped when the page was closed. Choosing the same file continues it. */
export function UnfinishedUpload({ record }: { record: UploadRecord }) {
  const { resumeFrom } = useUpload();
  const router = useRouter();
  const { pending, error, run } = useTask();
  const percent = Math.floor((sentBytes(record) / record.size) * 100);

  return (
    <Card aria-label={`Unfinished upload of ${record.file_name}`} className="grid gap-4">
      <div>
        <h2 className="font-semibold">Unfinished upload</h2>
        <p className="mt-1 text-sm break-all text-muted">
          {record.file_name}, {percent}% sent
        </p>
      </div>
      <Progress value={percent} label={`Sent so far of ${record.file_name}`} />
      <p className="text-sm">
        Choose the same file and the upload continues from {percent}%.
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error.message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <FileButton
          disabled={pending}
          onFile={(file) => void run(() => resumeFrom(record, file))}
        >
          {pending ? "Checking" : "Choose the file"}
        </FileButton>
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() =>
            void run(async () => {
              await discardMatch(record.match_id);
              router.refresh();
            })
          }
        >
          Discard
        </Button>
      </div>
    </Card>
  );
}

export interface OpenDraft {
  id: string;
  title: string | null;
  sourceType: "youtube" | "upload";
  /** The video is there and only the analysis has not been requested. */
  ready: boolean;
  isTrial: boolean;
  windowSeconds: number;
}

/** A trial match cannot be switched to a credit. */
export const TRIAL_USED_TEXT =
  "The free analysis has already been used. Discard this match, then add it again with a match credit.";

/** A match that was created but never analyzed, opened from the matches list. */
export function OpenDraftPanel({ draft, balance }: { draft: OpenDraft; balance: Balance }) {
  const { credits, renewing } = balance;
  const { begin } = useUpload();
  const router = useRouter();
  const { pending, error, run } = useTask();
  const outOfCredits =
    (!draft.isTrial && credits < 1) || ["NO_CREDITS", "TRIAL_USED"].includes(error?.code ?? "");

  const discard = () =>
    void run(async () => {
      await discardMatch(draft.id);
      router.push("/matches");
      router.refresh();
    });
  const analyze = () =>
    void run(async () => {
      try {
        await request<AnalyzeResponse>("POST", `/api/matches/${draft.id}/analyze`);
      } catch (problem) {
        const code = problem instanceof RequestError ? problem.code : null;
        // The balance on screen is out of date.
        if (code === "NO_CREDITS") router.refresh();
        if (code !== "ALREADY_ACTIVE") throw problem;
      }
      router.push(`/matches/${draft.id}`);
      router.refresh();
    });
  const upload = (file: File) =>
    void run(async () => {
      const problem = fileProblem(file);
      if (problem) throw new RequestError("UNSUPPORTED_MEDIA", problem, 415);
      await begin(draft.id, file);
    });

  return (
    <section className="grid max-w-2xl gap-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          {draft.ready ? "Ready to analyze" : "This match has no video yet"}
        </h1>
        <p className="mt-2 text-muted">
          {draft.title ?? "Untitled match"}, {formatDuration(draft.windowSeconds)} selected
        </p>
      </div>
      {!draft.ready && (
        <p className="max-w-prose text-sm">
          The upload was started in another browser, or was not finished in time. Choose the file to
          upload it from here, from the beginning.
        </p>
      )}
      {error && !outOfCredits && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error.message}
        </p>
      )}
      {outOfCredits ? (
        <BuyCredits renewing={renewing}>
          <p className="text-sm">
            {draft.isTrial
              ? TRIAL_USED_TEXT
              : `This needs 1 match credit and you have none left. The match stays here while you ${renewing ? "wait" : "pay"}.`}
          </p>
        </BuyCredits>
      ) : (
        <p className="text-sm">
          {draft.isTrial
            ? "This uses your one free analysis."
            : `This uses 1 match credit. You have ${credits}.`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!outOfCredits &&
          (draft.ready ? (
            <Button size="lg" onClick={analyze} loading={pending}>
              Start the analysis
            </Button>
          ) : (
            <FileButton disabled={pending} onFile={upload}>
              Choose the file
            </FileButton>
          ))}
        <Button variant="ghost" onClick={discard} disabled={pending}>
          Discard this match
        </Button>
      </div>
    </section>
  );
}
