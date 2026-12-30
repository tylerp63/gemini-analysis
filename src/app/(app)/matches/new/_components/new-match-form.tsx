"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, RequestError, request } from "@/lib/api-client";
import { formatBytes, plural } from "@/lib/format";
import { discardMatch, useUpload } from "@/app/(app)/_upload/provider";
import { Button, Checkbox, cn, Field, Input } from "@/components/ui";
import {
  extraMatch,
  formatPrice,
  MAX_WINDOW_SECONDS,
  TRIAL_WINDOW_SECONDS,
} from "@/config/plans";
import {
  type AnalyzeResponse,
  createMatchBody,
  type CreateMatchResponse,
  youtubeWatchUrl,
} from "@/lib/contracts";
import { createBody } from "../_lib/body";
import { type Draft, writeDraft } from "../_lib/draft";
import { defaultWindow, moveStart } from "../_lib/window";
import { BuyCredits } from "./buy-credits";
import { type Source, SourceChooser } from "./source-chooser";
import { type PreviewHandle, SourcePreview } from "./source-preview";
import { WindowPicker } from "./window-picker";

export interface Balance {
  credits: number;
  trialAvailable: boolean;
  /** Nothing is left because the credits of a new billing period have not arrived yet. */
  renewing: boolean;
}

const EMPTY = {
  source: null,
  start: 0,
  end: null,
  playing: true,
  myName: "",
  myColor: "",
  jersey: "",
  theirName: "",
  theirColor: "",
  title: "",
  date: "",
} satisfies Omit<Draft, "pay">;

type Errors = Partial<
  Record<"source" | "window" | "myColor" | "jersey" | "date" | "rights" | "form", string>
>;

const maxFor = (pay: Draft["pay"]) => (pay === "trial" ? TRIAL_WINDOW_SECONDS : MAX_WINDOW_SECONDS);

function initialDraft(saved: Draft | null, balance: Balance): Draft {
  const fallback = balance.credits > 0 || !balance.trialAvailable ? "credit" : "trial";
  const draft: Draft = saved ?? { ...EMPTY, pay: fallback };
  return draft.pay === "trial" && !balance.trialAvailable ? { ...draft, pay: "credit" } : draft;
}

export function NewMatchForm({
  userId,
  balance,
  saved,
}: {
  userId: string;
  balance: Balance;
  saved: Draft | null;
}) {
  const router = useRouter();
  const { begin } = useUpload();
  const [draft, setDraft] = useState(() => initialDraft(saved, balance));
  const [source, setSource] = useState<Source | null>(() =>
    saved?.source?.type === "youtube" ? saved.source : null,
  );
  const [duration, setDuration] = useState<number | null>(null);
  const [rights, setRights] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState(false);
  const preview = useRef<PreviewHandle>(null);
  const summary = useRef<HTMLDivElement>(null);
  /** The match made by an earlier try, so trying again does not leave copies behind. */
  const created = useRef<{ id: string; body: string } | null>(null);
  const max = maxFor(draft.pay);

  useEffect(() => writeDraft(userId, draft), [userId, draft]);

  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const clearError = (name: keyof Errors) =>
    setErrors((current) => ({ ...current, [name]: undefined, form: undefined }));

  const choose = (next: Source) => {
    const previous = draft.source;
    const same =
      next.type === "youtube"
        ? previous?.type === "youtube" && previous.videoId === next.videoId
        : previous?.type === "upload" &&
          previous.fileName === next.file.name &&
          previous.size === next.file.size;
    setSource(next);
    setDuration(null);
    setErrors({});
    set({
      source:
        next.type === "youtube"
          ? next
          : { type: "upload", fileName: next.file.name, size: next.file.size },
      ...(!same && { start: 0, end: null }),
    });
  };

  const onDuration = useCallback((seconds: number) => {
    setDuration(seconds);
    setDraft((current) => {
      const limit = Math.floor(seconds);
      const fits = current.end !== null && current.end <= limit;
      return fits ? current : { ...current, ...defaultWindow(seconds, maxFor(current.pay)) };
    });
  }, []);
  const onUnavailable = useCallback(
    (message: string) => setErrors((current) => ({ ...current, source: message })),
    [],
  );

  const choosePay = (pay: Draft["pay"]) => {
    const window = moveStart(draft, draft.start, maxFor(pay), duration);
    // A longer limit most likely means that more of the match is wanted.
    const widened =
      pay === "credit" && duration !== null && draft.start === 0
        ? defaultWindow(duration, MAX_WINDOW_SECONDS)
        : window;
    set({ pay, ...widened });
    setRefused(false);
    clearError("window");
  };

  const validate = () => {
    const found: Errors = {};
    if (draft.end === null) found.window = "Type when the part to analyze ends.";
    if (draft.playing && !draft.myColor.trim()) {
      found.myColor = "Enter your jersey color, so we can tell the teams apart.";
    }
    if (draft.jersey && !/^\d{1,3}$/.test(draft.jersey)) found.jersey = "Enter only the number.";
    if (errors.source) found.source = errors.source;
    const parsed = createMatchBody.safeParse(createBody(draft, rights));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) Object.assign(found, fieldError(found, issue));
    }
    return { found, body: parsed.success ? parsed.data : null };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || !source) return;
    const { found, body } = validate();
    setErrors(found);
    if (!body || Object.values(found).some(Boolean)) {
      requestAnimationFrame(() => {
        const first = document.querySelector<HTMLElement>("#new-match [aria-invalid=true]");
        (first ?? summary.current)?.focus();
      });
      return;
    }

    setPending(true);
    try {
      const text = JSON.stringify(body);
      if (created.current && created.current.body !== text) {
        await discardMatch(created.current.id).catch(() => undefined);
        created.current = null;
      }
      if (!created.current) {
        const { id } = await request<CreateMatchResponse>("POST", "/api/matches", body);
        created.current = { id, body: text };
      }
      const { id } = created.current;
      if (source.type === "upload") {
        await begin(id, source.file);
        writeDraft(userId, null);
        return;
      }
      try {
        await request<AnalyzeResponse>("POST", `/api/matches/${id}/analyze`);
      } catch (error) {
        if (!(error instanceof RequestError && error.code === "ALREADY_ACTIVE")) throw error;
      }
      writeDraft(userId, null);
      router.push(`/matches/${id}`);
      router.refresh();
    } catch (error) {
      const failure: Errors = { form: errorMessage(error) };
      if (error instanceof RequestError) {
        if (error.code === "NO_CREDITS" || error.code === "TRIAL_USED") {
          setRefused(true);
          router.refresh();
        }
        for (const [path, message] of Object.entries(error.fields)) {
          Object.assign(failure, fieldError(failure, { path: [path], message }));
        }
      }
      setErrors(failure);
      setPending(false);
    }
  };

  if (!source) {
    return (
      <SourceChooser
        onChoose={choose}
        fileHint={draft.source?.type === "upload" ? draft.source.fileName : null}
      />
    );
  }

  const mustBuy = draft.pay === "credit" && (balance.credits < 1 || refused);
  const names = draft.playing ? ["Your team", "Opponent"] : ["First team", "Second team"];
  const sectionTitle = "text-xl font-semibold tracking-tight";

  return (
    <form
      id="new-match"
      onSubmit={submit}
      noValidate
      className="grid gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-14"
    >
      <div className="grid content-start gap-6">
        <SourcePreview
          source={source}
          ref={preview}
          onDuration={onDuration}
          onUnavailable={onUnavailable}
        />
        <div className="flex items-start justify-between gap-4 text-sm">
          <p className="min-w-0 break-all text-muted">
            {source.type === "youtube"
              ? youtubeWatchUrl(source.videoId)
              : `${source.file.name}, ${formatBytes(source.file.size)}`}
          </p>
          <button
            type="button"
            onClick={() => {
              setSource(null);
              set({ source: null, start: 0, end: null });
              setErrors({});
            }}
            className="-my-3 min-h-11 shrink-0 cursor-pointer underline underline-offset-4"
          >
            Change video
          </button>
        </div>
        {errors.source && (
          <p role="alert" className="text-sm font-medium text-danger">
            {errors.source}
          </p>
        )}

        <section className="grid gap-5 border-t border-line pt-6">
          <h2 className={sectionTitle}>Which part is the match?</h2>
          {balance.trialAvailable && (
            <fieldset>
              <legend className="sr-only">How to pay for this analysis</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <PayOption
                  name="pay"
                  checked={draft.pay === "trial"}
                  onSelect={() => choosePay("trial")}
                  title="Free analysis"
                  detail={`Up to ${TRIAL_WINDOW_SECONDS / 60} minutes. You have one.`}
                />
                <PayOption
                  name="pay"
                  checked={draft.pay === "credit"}
                  onSelect={() => choosePay("credit")}
                  title="1 match credit"
                  detail={`Up to ${MAX_WINDOW_SECONDS / 60} minutes. ${
                    balance.credits > 0
                      ? `You have ${balance.credits}.`
                      : `${formatPrice(extraMatch.priceUsd)} for one.`
                  }`}
                />
              </div>
            </fieldset>
          )}
          <WindowPicker
            value={draft}
            onChange={(next) => {
              set(next);
              clearError("window");
            }}
            duration={duration}
            max={max}
            currentTime={() => preview.current?.currentTime() ?? null}
            onSeek={(seconds) => preview.current?.seek(seconds)}
            error={errors.window}
          />
        </section>
      </div>

      <div className="grid content-start gap-10">
        <section className="grid gap-5">
          <div>
            <h2 className={sectionTitle}>Who is playing?</h2>
            <p className="mt-1 text-sm text-muted">
              Jersey colors tell the teams apart. Your number puts your own stats first.
            </p>
          </div>
          <Checkbox
            checked={!draft.playing}
            onChange={(event) => set({ playing: !event.target.checked })}
            label="I am not playing in this match"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={names[0]} optional>
              <Input
                value={draft.myName}
                maxLength={80}
                placeholder="Team name"
                autoComplete="off"
                onChange={(event) => set({ myName: event.target.value })}
              />
            </Field>
            <Field
              label={draft.playing ? "Your jersey color" : "Jersey color"}
              optional={!draft.playing}
              required={draft.playing}
              error={errors.myColor}
            >
              <Input
                value={draft.myColor}
                maxLength={60}
                placeholder="For example, white"
                autoComplete="off"
                onChange={(event) => {
                  set({ myColor: event.target.value });
                  clearError("myColor");
                }}
              />
            </Field>
            {draft.playing && (
              <Field
                label="Your jersey number"
                optional
                error={errors.jersey}
                hint="Needed for your own stats and trends. You can add it later."
                className="sm:col-span-2"
              >
                <Input
                  value={draft.jersey}
                  inputMode="numeric"
                  maxLength={3}
                  autoComplete="off"
                  className="tnum max-w-24"
                  onChange={(event) => {
                    set({ jersey: event.target.value.replace(/^#/, "").trim() });
                    clearError("jersey");
                  }}
                />
              </Field>
            )}
            <Field label={names[1]} optional>
              <Input
                value={draft.theirName}
                maxLength={80}
                placeholder="Team name"
                autoComplete="off"
                onChange={(event) => set({ theirName: event.target.value })}
              />
            </Field>
            <Field label={draft.playing ? "Their jersey color" : "Jersey color"} optional>
              <Input
                value={draft.theirColor}
                maxLength={60}
                placeholder="For example, navy"
                autoComplete="off"
                onChange={(event) => set({ theirColor: event.target.value })}
              />
            </Field>
          </div>
        </section>

        <section className="grid gap-4">
          <h2 className={sectionTitle}>Name and date</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Title" optional>
              <Input
                value={draft.title}
                maxLength={140}
                placeholder="From the team names"
                autoComplete="off"
                onChange={(event) => set({ title: event.target.value })}
              />
            </Field>
            <Field label="Match date" optional error={errors.date}>
              <Input
                type="date"
                value={draft.date}
                onChange={(event) => {
                  set({ date: event.target.value });
                  clearError("date");
                }}
              />
            </Field>
          </div>
        </section>

        <section
          ref={summary}
          tabIndex={-1}
          aria-label="Confirm"
          className="grid gap-5 border-t-2 border-ink pt-5"
        >
          <Checkbox
            checked={rights}
            error={errors.rights}
            onChange={(event) => {
              setRights(event.target.checked);
              clearError("rights");
            }}
            label="I have the right to use this video, and I may have it analyzed."
          />
          {mustBuy ? (
            <BuyCredits renewing={balance.renewing}>
              <p>
                This needs <strong className="font-semibold">1 match credit</strong>. You have none.
              </p>
              <p className="text-sm text-muted">
                What you entered stays in this tab while you {balance.renewing ? "wait" : "pay"}.
                {source.type === "upload" && " You will need to choose the file again."}
              </p>
            </BuyCredits>
          ) : (
            <>
              <Cost pay={draft.pay} credits={balance.credits} />
              <Button type="submit" size="lg" loading={pending} className="w-full sm:w-auto sm:justify-self-start">
                {source.type === "upload" ? "Upload and analyze" : "Analyze this match"}
              </Button>
            </>
          )}
          {errors.form && (
            <p role="alert" className="text-sm font-medium text-danger">
              {errors.form}
            </p>
          )}
        </section>
      </div>
    </form>
  );
}

function Cost({ pay, credits }: { pay: Draft["pay"]; credits: number }) {
  return (
    <div>
      <p>
        {pay === "trial" ? (
          <>
            This uses <strong className="font-semibold">your one free analysis</strong>.
          </>
        ) : (
          <>
            This uses <strong className="font-semibold">1 match credit</strong>. You have {credits},
            so {plural(credits - 1, "match credit")} will be left.
          </>
        )}
      </p>
      <p className="mt-1 text-sm text-muted">If the analysis fails, you get it back.</p>
    </div>
  );
}

function PayOption({
  name,
  checked,
  onSelect,
  title,
  detail,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-md border bg-surface p-3 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent",
        checked ? "border-accent ring-1 ring-accent" : "border-control",
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 size-4 accent-accent focus-visible:outline-none"
      />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-muted">{detail}</span>
      </span>
    </label>
  );
}

/** Puts a message from the shared schema or the server next to the right field. Keeps the first one. */
function fieldError(found: Errors, issue: { path: PropertyKey[]; message: string }): Errors {
  const name = {
    youtube_url: "source",
    window_start: "window",
    window_end: "window",
    my_player: "jersey",
    match_date: "date",
    rights_confirmed: "rights",
  }[String(issue.path[0]).split(".")[0]!] as keyof Errors | undefined;
  const key = name ?? "form";
  return found[key] ? {} : { [key]: issue.message };
}
