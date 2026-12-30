"use client";

import { Upload } from "lucide-react";
import { type DragEvent, type FormEvent, useId, useRef, useState } from "react";
import { ACCEPTED_FILES, videoType } from "@/app/(app)/_upload/browser";
import { formatBytes } from "@/lib/format";
import { Button, buttonClass, cn, Field, Input } from "@/components/ui";
import { limits } from "@/config/plans";
import { API_ERRORS, parseYouTubeId } from "@/lib/contracts";

export type Source = { type: "youtube"; videoId: string } | { type: "upload"; file: File };

/** Why a file cannot be used, or null. */
export function fileProblem(file: File): string | null {
  if (!videoType(file)) return API_ERRORS.UNSUPPORTED_MEDIA.message;
  if (file.size === 0) return "This file is empty.";
  if (file.size > limits.upload.maxBytes) {
    return `This file is ${formatBytes(file.size)}. The limit is ${Math.floor(limits.upload.maxBytes / 1024 ** 3)} GB. Export it at 1080p or 720p and try again.`;
  }
  return null;
}

export function SourceChooser({
  onChoose,
  fileHint,
}: {
  onChoose: (source: Source) => void;
  /** The name of a file chosen before the page was left, so the person can pick it again. */
  fileHint?: string | null;
}) {
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();

  const submitLink = (event: FormEvent) => {
    event.preventDefault();
    const videoId = parseYouTubeId(link);
    if (videoId) onChoose({ type: "youtube", videoId });
    else setLinkError("Paste a link to one YouTube video. Playlists and channels do not work.");
  };

  const choose = (file: File | undefined) => {
    if (!file) return;
    const problem = fileProblem(file);
    setFileError(problem);
    if (!problem) onChoose({ type: "upload", file });
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files[0]);
  };

  return (
    <div className="grid gap-10 lg:grid-cols-2 lg:gap-14">
      <form onSubmit={submitLink} noValidate className="grid content-start gap-4">
        <h2 className="text-xl font-semibold tracking-tight">From YouTube</h2>
        <Field
          label="Video link"
          hint="The video must be public. Unlisted and private videos cannot be analyzed."
          error={linkError}
        >
          <Input
            type="url"
            inputMode="url"
            name="youtube_url"
            autoComplete="off"
            placeholder="https://www.youtube.com/watch?v="
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setLinkError(null);
            }}
          />
        </Field>
        <Button type="submit" className="justify-self-start">
          Use this video
        </Button>
      </form>

      <section className="grid content-start gap-4">
        <h2 className="text-xl font-semibold tracking-tight">From your device</h2>
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
          className={cn(
            "grid justify-items-start gap-3 rounded-lg border border-dashed border-control p-5 sm:p-6",
            dragging && "border-accent bg-accent-soft",
          )}
        >
          <p className="text-sm">
            {fileHint ? (
              <>
                Choose <strong className="font-medium break-all">{fileHint}</strong> again. Browsers
                do not let us keep the file.
              </>
            ) : (
              "Choose a video, or drop it here."
            )}
          </p>
          <input
            ref={input}
            id={inputId}
            type="file"
            accept={ACCEPTED_FILES}
            className="peer sr-only"
            aria-describedby={`${inputId}-hint${fileError ? ` ${inputId}-error` : ""}`}
            onChange={(event) => {
              choose(event.target.files?.[0]);
              // Lets the same file be chosen again after an error.
              event.target.value = "";
            }}
          />
          <label
            htmlFor={inputId}
            className={buttonClass({
              variant: "secondary",
              className:
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
            })}
          >
            <Upload aria-hidden="true" className="size-4" />
            Choose a video
          </label>
          <p id={`${inputId}-hint`} className="text-sm text-muted">
            MP4, MOV, WebM or MKV, up to {Math.floor(limits.upload.maxBytes / 1024 ** 3)} GB. Long
            uploads can be paused and continued.
          </p>
          {fileError && (
            <p id={`${inputId}-error`} role="alert" className="text-sm font-medium text-danger">
              {fileError}
            </p>
          )}
        </div>
      </section>

      <section className="border-t border-line pt-6 lg:col-span-2">
        <h2 className="font-semibold">What gives a useful report</h2>
        <ul className="mt-3 grid gap-x-14 gap-y-2 text-sm text-muted sm:grid-cols-2">
          <li>One camera that stays put, ideally behind the end line and raised.</li>
          <li>The whole court in frame for every rally.</li>
          <li>Jersey numbers you can read yourself when you pause the video.</li>
          <li>A visible scoreboard helps, but is not required.</li>
        </ul>
      </section>
    </div>
  );
}
