"use client";

import { type FormEvent, useId, useState } from "react";
import { Button, cn, Dialog, Field, Input, Select, Textarea } from "@/components/ui";
import { createEventBody, type CreateEventBody } from "@/lib/contracts";
import {
  ACTION_LABELS,
  COURT_ZONES,
  EVENT_ACTIONS,
  type EventAction,
  type EventResult,
  formatTimestamp,
  parseTimestamp,
  RESULT_LABELS,
  RESULTS_BY_ACTION,
  TEAM_IDS,
  type TeamId,
} from "@/lib/volleyball";
import { TeamSwatch } from "./contact-label";
import { usePlayer } from "./player/context";
import { useReport } from "./report-context";
import type { ReportEvent } from "./types";

/** What the dialog starts from. `event` is null for a new contact. */
export interface EventDraft {
  event: ReportEvent | null;
  values: CreateEventBody;
}

interface EventDialogProps {
  draft: EventDraft | null;
  onClose: () => void;
  /** Runs at once; the dialog does not wait for the save. */
  onSave: (event: ReportEvent | null, values: CreateEventBody) => void;
  onDelete: (event: ReportEvent) => void;
}

export function EventDialog({ draft, onClose, onSave, onDelete }: EventDialogProps) {
  const { mode } = useReport();
  const formId = useId();
  const [deleting, setDeleting] = useState(false);
  const close = () => {
    setDeleting(false);
    onClose();
  };
  const event = draft?.event ?? null;

  return (
    <Dialog
      open={draft !== null}
      onClose={close}
      title={deleting ? "Delete this contact?" : event ? "Edit contact" : "Add a contact"}
      description={
        deleting
          ? "The score and all totals will be counted again without it."
          : mode === "sample"
            ? "This is the sample, so changes stay in this tab."
            : "The score and all totals are counted again when you save."
      }
      footer={
        deleting && event ? (
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                onDelete(event);
                close();
              }}
            >
              Delete
            </Button>
          </>
        ) : (
          <>
            {event && (
              <Button variant="ghost" className="text-danger sm:mr-auto" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            )}
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form={formId}>
              Save
            </Button>
          </>
        )
      }
    >
      {draft && (
        <div hidden={deleting}>
          <EventForm
            id={formId}
            draft={draft}
            onSubmit={(values) => {
              onSave(draft.event, values);
              close();
            }}
          />
        </div>
      )}
    </Dialog>
  );
}

/** Zod wording is for developers. These say what to do. */
const FIELD_ERRORS: Record<string, string> = {
  set_number: "Enter a set from 1 to 9.",
  rally_number: "Enter a rally from 1 to 999.",
  player: "Use 40 characters or fewer.",
  description: "Use 500 characters or fewer.",
};

function EventForm({
  id,
  draft,
  onSubmit,
}: {
  id: string;
  draft: EventDraft;
  onSubmit: (values: CreateEventBody) => void;
}) {
  const { teams, stats, match, canWatch } = useReport();
  const player = usePlayer();
  const playersId = useId();
  const [values, setValues] = useState(draft.values);
  const [time, setTime] = useState(formatTimestamp(draft.values.t));
  const [set, setSet] = useState(String(draft.values.set_number));
  const [rally, setRally] = useState(String(draft.values.rally_number));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = (patch: Partial<CreateEventBody>) => setValues((current) => ({ ...current, ...patch }));
  // A new outcome makes the old point winner wrong, so go back to working it out from the result.
  const changeOutcome = (patch: Partial<CreateEventBody>) => change({ ...patch, point_winner: null });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const seconds = parseTimestamp(time);
    if (seconds === null) found.t = "Use minutes and seconds, such as 12:34.";
    else if (seconds < Math.floor(match.window_start) || seconds > match.window_end) {
      found.t = `Choose a time from ${formatTimestamp(match.window_start)} to ${formatTimestamp(match.window_end)}.`;
    }
    const parsed = createEventBody.safeParse({
      ...values,
      // Keep the exact time when the text was not touched. The text has no fractions.
      t: time === formatTimestamp(draft.values.t) ? draft.values.t : Math.max(match.window_start, seconds ?? 0),
      set_number: Number(set),
      rally_number: Number(rally),
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]);
        found[field] ??= FIELD_ERRORS[field] ?? "Check this field.";
      }
    }
    setErrors(found);
    if (parsed.success && Object.keys(found).length === 0) onSubmit(parsed.data);
  };

  return (
    <form id={id} onSubmit={submit} noValidate className="grid gap-4">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Team</legend>
        <div className="grid grid-cols-2 gap-2">
          {TEAM_IDS.map((team) => (
            <label
              key={team}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent sm:min-h-10",
                values.team === team ? "border-ink font-medium ring-1 ring-ink" : "border-control",
              )}
            >
              <input
                type="radio"
                name="team"
                className="sr-only"
                checked={values.team === team}
                onChange={() => changeOutcome({ team: team as TeamId })}
              />
              <TeamSwatch team={team} />
              <span className="truncate">{teams[team].name}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Action">
          <Select
            value={values.action}
            onChange={(event) => {
              const action = event.target.value as EventAction;
              const results = RESULTS_BY_ACTION[action];
              changeOutcome({
                action,
                result: results.includes(values.result) ? values.result : results[0]!,
              });
            }}
          >
            {EVENT_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {ACTION_LABELS[action]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Result">
          <Select
            value={values.result}
            onChange={(event) => changeOutcome({ result: event.target.value as EventResult })}
          >
            {/* An AI result outside the usual ones stays selectable. */}
            {[...new Set([...RESULTS_BY_ACTION[values.action], values.result])].map((result) => (
              <option key={result} value={result}>
                {RESULT_LABELS[result]}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="Player" optional error={errors.player} hint="Jersey number, such as #12.">
        <Input
          list={playersId}
          value={values.player ?? ""}
          maxLength={40}
          autoComplete="off"
          onChange={(event) => change({ player: event.target.value })}
        />
      </Field>
      <datalist id={playersId}>
        {stats.players
          .filter((line) => line.team === values.team)
          .map((line) => (
            <option key={line.key} value={line.player} />
          ))}
      </datalist>

      <div className="grid grid-cols-3 gap-4">
        <Field label="Time" error={errors.t}>
          <Input value={time} inputMode="text" autoComplete="off" onChange={(event) => setTime(event.target.value)} />
        </Field>
        <Field label="Set" error={errors.set_number}>
          <Input value={set} inputMode="numeric" autoComplete="off" onChange={(event) => setSet(event.target.value)} />
        </Field>
        <Field label="Rally" error={errors.rally_number}>
          <Input value={rally} inputMode="numeric" autoComplete="off" onChange={(event) => setRally(event.target.value)} />
        </Field>
      </div>
      {canWatch && (
        <button
          type="button"
          onClick={() => setTime(formatTimestamp(player.getSnapshot().time))}
          className="-mt-2 min-h-11 cursor-pointer justify-self-start text-sm font-medium text-accent underline-offset-4 hover:underline sm:min-h-8"
        >
          Use the video&apos;s current time
        </button>
      )}

      <div className="grid grid-cols-2 gap-4">
        {(["zone_from", "zone_to"] as const).map((field) => (
          <Field key={field} label={field === "zone_from" ? "From zone" : "To zone"}>
            <Select
              value={values[field] ?? ""}
              onChange={(event) => change({ [field]: Number(event.target.value) || null })}
            >
              <option value="">Not known</option>
              {COURT_ZONES.map((zone) => (
                <option key={zone} value={zone}>
                  Zone {zone}
                </option>
              ))}
            </Select>
          </Field>
        ))}
      </div>

      <Field
        label="Point"
        hint="Leave on automatic unless the referee's call was different from what the result suggests."
      >
        <Select
          value={values.point_winner ?? ""}
          onChange={(event) => change({ point_winner: (event.target.value as TeamId) || null })}
        >
          <option value="">Automatic, from the result</option>
          {TEAM_IDS.map((team) => (
            <option key={team} value={team}>
              {teams[team].name}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Note" optional error={errors.description}>
        <Textarea
          rows={2}
          maxLength={500}
          value={values.description ?? ""}
          onChange={(event) => change({ description: event.target.value })}
        />
      </Field>
    </form>
  );
}
