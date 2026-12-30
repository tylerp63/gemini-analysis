"use client";

import { ArrowDown, ArrowRight, ArrowUp, CircleAlert, Play } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, cn } from "@/components/ui";
import { formatDate, plural } from "@/lib/format";
import {
  advisePlayer,
  type CostFinding,
  followUp,
  type LastFocus,
  MIN_PLAYS,
  type Pattern,
  type PlayerAdvice,
  type PracticeFocus,
  unnamedTrouble,
} from "@/lib/volleyball";
import {
  BUILD_TEXT,
  costText,
  FOCUS_NAMES,
  followUpText,
  NO_COST_TEXT,
  NO_WORKED_TEXT,
  nearlyText,
  VERDICT_TITLES,
  workedText,
} from "@/lib/volleyball/advice-text";
import { drillFor } from "@/lib/volleyball/drills";
import { PlayCheck } from "./play-check";
import { PlayerForm } from "./player-form";
import { useReport } from "./report-context";

/** What the owner's own player should take from the match. Every claim opens the plays behind it. */
export function AdviceView() {
  const { me, mode, events, stats, teams } = useReport();
  const [changing, setChanging] = useState(false);
  const advice = useMemo(() => (me ? advisePlayer(events, stats.rallies, me) : null), [me, events, stats.rallies]);

  // The form and the advice replace each other, along with the button that was pressed. Say where the reader is now.
  const asking = !me || !advice || changing || advice.status === "not_found";
  const screen = !asking ? "advice" : changing || !me ? "form" : `not found ${me.key}`;
  const last = useRef(screen);
  useEffect(() => {
    if (last.current !== screen) document.getElementById("advice-title")?.focus();
    last.current = screen;
  }, [screen]);

  if (asking) {
    return (
      <div className="grid max-w-xl gap-5">
        <SimulatedNote />
        <PlayerForm
          notFound={!changing && me && advice ? me.label : null}
          onDone={() => setChanging(false)}
          onCancel={changing ? () => setChanging(false) : undefined}
        />
      </div>
    );
  }

  const { sets_won: won, sets } = stats;
  const partial = Math.max(won.team_a, won.team_b) < 2;
  return (
    <div className="grid items-start gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="grid min-w-0 gap-8">
        <header className="grid gap-2">
          <h2 id="advice-title" tabIndex={-1} className="text-xl font-semibold focus:outline-none sm:text-2xl">
            What to take from this match
          </h2>
          <p className="text-sm text-muted">
            For {me.label}, {teams[me.team].name}. From {plural(advice.plays, "play")}{" "}
            {mode === "sample" ? "tagged by hand." : "tagged by AI. These are estimates and can be wrong."}
          </p>
          {partial && advice.status === "ready" && (
            <p className="text-sm text-muted">
              This covers {sets.length === 1 ? "one set or part of one" : "part of a match"}, so it may not show your
              whole game.
            </p>
          )}
          <div className="flex flex-wrap gap-x-5 text-sm">
            {advice.toCheck.length > 0 && (
              <a
                href="#check-title"
                className="flex min-h-11 items-center font-medium text-accent underline underline-offset-4 lg:hidden"
              >
                Check the key plays first
              </a>
            )}
            <NoteButton onClick={() => setChanging(true)}>Change player</NoteButton>
          </div>
          <SimulatedNote />
        </header>
        {advice.status === "too_few" ? (
          <TooFew plays={advice.plays} label={me.label} />
        ) : (
          <Findings advice={advice} />
        )}
        <Unnamed />
      </div>
      <PlayCheck advice={advice} me={me} />
    </div>
  );
}

function SimulatedNote() {
  const { match } = useReport();
  if (!match.is_simulated) return null;
  return (
    <p className="flex gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        <strong className="font-semibold">This is not about you.</strong> The plays are sample data, not from this video.
        They only show how advice looks.
      </span>
    </p>
  );
}

function TooFew({ plays, label }: { plays: number; label: string }) {
  const { me, showPlays } = useReport();
  return (
    <section className="grid justify-items-start gap-3 border-t border-line pt-5">
      <h3 className="text-lg font-semibold">Not enough plays for advice yet</h3>
      <p className="max-w-prose">
        Only {plural(plays, "play")} {plays === 1 ? "was" : "were"} tagged as {label}. It takes at least {MIN_PLAYS} to
        see a pattern and not just luck. If you played more, some of your plays may be under a wrong number.
      </p>
      <Button variant="secondary" onClick={() => showPlays({ team: me!.team })}>
        See your team’s plays
      </Button>
    </section>
  );
}

function Findings({ advice }: { advice: PlayerAdvice }) {
  const { lastFocus } = useReport();
  const { cost, worked, nearly, focus } = advice;
  return (
    <>
      {lastFocus && <FollowUpNote last={lastFocus} />}
      <Finding
        kicker={cost?.kind === "check" ? "What may have cost you points" : "What came up most in lost points"}
        pattern={cost}
        text={cost && costText(cost)}
        none={NO_COST_TEXT}
      />
      <Finding kicker="What worked" pattern={worked ?? nearly} text={worked ? workedText(worked) : nearly && nearlyText(nearly)} none={NO_WORKED_TEXT} />
      {focus ? <Focus focus={focus} /> : <NoFocus waiting={cost?.kind === "check"} />}
    </>
  );
}

function Finding({
  kicker,
  pattern,
  text,
  none,
}: {
  kicker: string;
  pattern: CostFinding | Pattern | null;
  text: { title: string; body: string[] } | null;
  none: string;
}) {
  return (
    <section className="grid justify-items-start gap-2 border-t border-line pt-5">
      <h3 className="grid gap-1">
        <span className="text-sm font-medium text-muted">{kicker}</span>{" "}
        {text && <span className="text-lg font-semibold">{text.title}</span>}
      </h3>
      <p className="max-w-prose leading-relaxed">{text ? text.body.slice(0, 2).join(" ") : none}</p>
      {text && text.body.length > 2 && (
        <p className="max-w-prose text-sm leading-relaxed text-muted">{text.body.slice(2).join(" ")}</p>
      )}
      {pattern && text && <SeePlays label={text.title} ids={pattern.contacts} />}
    </section>
  );
}

/** Opens the film view with exactly these plays. */
function SeePlays({ label, ids }: { label: string; ids: readonly string[] }) {
  const { canWatch, showContacts } = useReport();
  const text = `${canWatch ? "Watch" : "See"} ${ids.length === 1 ? "this play" : `these ${ids.length} plays`}`;
  return (
    <Button
      aria-label={`${text}: ${label}`}
      variant="secondary"
      className="mt-1"
      onClick={() => showContacts(label, ids)}
    >
      {canWatch && <Play aria-hidden="true" className="size-4" fill="currentColor" />}
      {text}
    </Button>
  );
}

function Focus({ focus }: { focus: PracticeFocus }) {
  const drill = drillFor(focus);
  return (
    <Card aria-labelledby="focus-title" className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-sm font-medium text-muted">What to work on next</p>
        <h3 id="focus-title" className="text-lg font-semibold">
          {capital(FOCUS_NAMES[focus.skill])}
        </h3>
        {focus.reason === "build" && <p>{BUILD_TEXT}</p>}
      </div>
      <div className="grid gap-3 border-t border-line pt-4">
        <h4 className="font-semibold">Drill: {drill.title}</h4>
        <p className="text-sm text-muted">You need: {lower(drill.needs)}.</p>
        <ol className="grid list-decimal gap-2 pl-5 marker:text-muted">
          {drill.steps.map((step) => (
            <li key={step} className="pl-1">
              {step}
            </li>
          ))}
        </ol>
        <p>
          <span className="font-semibold">You’re there when:</span> {lower(drill.goal)}
        </p>
      </div>
    </Card>
  );
}

function NoFocus({ waiting }: { waiting: boolean }) {
  return (
    <section className="grid gap-2 border-t border-line pt-5">
      <h3 className="text-sm font-medium text-muted">What to work on next</h3>
      <p className="max-w-prose">
        {waiting
          ? "Check the plays first. Your focus appears here once it is clear which ones were yours."
          : "There is no clear focus from this match. A guess would not help you."}
      </p>
    </section>
  );
}

const VERDICT_ICONS = { better: ArrowUp, same: ArrowRight, worse: ArrowDown, unclear: CircleAlert };

function FollowUpNote({ last }: { last: LastFocus }) {
  const { me, stats } = useReport();
  const line = stats.focus.find((other) => other.team === me!.team && other.key === me!.key);
  const result = followUp(last, line?.skills ?? {});
  const Icon = VERDICT_ICONS[result.verdict];
  const from = `${last.title ?? "your last match"}, ${formatDate(last.date)}`;
  return (
    <section className="grid gap-1 rounded-lg bg-sunken p-4 sm:p-5">
      <h3 className="grid gap-1">
        <span className="text-sm font-medium text-muted">Your last focus: {FOCUS_NAMES[last.skill]}</span>{" "}
        <span
          className={cn(
            "flex items-center gap-2 text-lg font-semibold",
            result.verdict === "better" && "text-accent",
            result.verdict === "worse" && "text-warning",
          )}
        >
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          {VERDICT_TITLES[result.verdict]}
        </span>
      </h3>
      <p className="max-w-prose">{followUpText(result).join(" ")}</p>
      <p className="text-sm text-muted">
        Set in{" "}
        {last.match_id ? (
          <Link href={`/matches/${last.match_id}`} className="underline underline-offset-4 hover:text-ink">
            {from}
          </Link>
        ) : (
          from
        )}
      </p>
    </section>
  );
}

/** Plays that may be the owner's, but whose number the AI could not read. They are in no finding above. */
function Unnamed() {
  const { me, events, stats, showContacts } = useReport();
  const ids = useMemo(() => unnamedTrouble(events, stats.rallies, me!.team), [events, stats.rallies, me]);
  if (ids.length === 0) return null;
  const one = ids.length === 1;
  return (
    <p className="border-t border-line pt-5 text-sm text-muted">
      {one ? "One play" : `${ids.length} plays`} that went wrong for your team in lost points {one ? "has" : "have"} no
      player number, so {one ? "it is" : "they are"} not counted here.{" "}
      <NoteButton onClick={() => showContacts("Plays without a number", ids)}>See if any were yours</NoteButton>
    </p>
  );
}

function NoteButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-11 cursor-pointer font-medium text-accent underline underline-offset-4 sm:min-h-0"
    >
      {children}
    </button>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
