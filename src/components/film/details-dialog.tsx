"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { Button, Dialog, Field, Input, Select } from "@/components/ui";
import { type PatchMatchBody, patchMatchBody } from "@/lib/contracts";
import { TEAM_IDS, type TeamId } from "@/lib/volleyball";
import { errorMessage, RequestError } from "@/lib/api-client";
import { api } from "./api";
import { useReport } from "./report-context";
import type { ReportMatch } from "./types";

/** Title, date, team names and which player the owner is. Also the way to delete the match. */
export function DetailsDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (match: Partial<ReportMatch>) => void;
}) {
  const { match } = useReport();
  const router = useRouter();
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setDeleting(false);
    setError(null);
    onClose();
  };
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof RequestError || cause instanceof Error ? errorMessage(cause) : null);
    } finally {
      setBusy(false);
    }
  };

  const save = (body: PatchMatchBody) =>
    run(async () => {
      const { match: saved } = await api.updateMatch(match.id!, body);
      onSaved({
        title: saved.title,
        match_date: saved.match_date,
        team_a: saved.team_a,
        team_b: saved.team_b,
        my_team: saved.my_team,
        my_player: saved.my_player,
      });
      // Keeps the details right after Back, as in useEdits.
      router.refresh();
      close();
    });
  const remove = () =>
    run(async () => {
      await api.deleteMatch(match.id!);
      router.push("/matches");
      router.refresh();
    });

  return (
    <Dialog
      open={open}
      onClose={close}
      busy={busy}
      title={deleting ? "Delete this match?" : "Match details"}
      description={
        deleting
          ? "The report, corrections, highlight videos, share links and any uploaded video are deleted for good. The match credit is not returned."
          : undefined
      }
      footer={
        deleting ? (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setDeleting(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={remove}>
              Delete match
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" className="text-danger sm:mr-auto" disabled={busy} onClick={() => setDeleting(true)}>
              Delete match
            </Button>
            <Button variant="secondary" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form={formId} loading={busy}>
              Save
            </Button>
          </>
        )
      }
    >
      {!deleting && <DetailsForm id={formId} onSubmit={save} onUnchanged={close} />}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function DetailsForm({
  id,
  onSubmit,
  onUnchanged,
}: {
  id: string;
  onSubmit: (body: PatchMatchBody) => void;
  onUnchanged: () => void;
}) {
  const { match, teams, stats } = useReport();
  const playersId = useId();
  const [title, setTitle] = useState(match.title ?? "");
  const [date, setDate] = useState(match.match_date ?? "");
  const [names, setNames] = useState({
    team_a: { name: teams.team_a.name, short_code: teams.team_a.code },
    team_b: { name: teams.team_b.name, short_code: teams.team_b.code },
  });
  const [myTeam, setMyTeam] = useState<TeamId | "">(match.my_team ?? "");
  const [myPlayer, setMyPlayer] = useState(match.my_player ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body: PatchMatchBody = {};
    if (title.trim() !== (match.title ?? "")) body.title = title;
    if (date !== (match.match_date ?? "")) body.match_date = date || null;
    for (const team of TEAM_IDS) {
      const { name, short_code } = names[team];
      const change = {
        ...(name.trim() !== teams[team].name && { name }),
        ...(short_code.trim() !== teams[team].code && { short_code }),
      };
      if (Object.keys(change).length > 0) body[team] = change;
    }
    if (myTeam !== (match.my_team ?? "")) body.my_team = myTeam || null;
    if (myPlayer.trim() !== (match.my_player ?? "")) body.my_player = myPlayer.trim() || null;
    if (Object.keys(body).length === 0) return onUnchanged();

    const parsed = patchMatchBody.safeParse(body);
    if (parsed.success) return onSubmit(body);
    const found: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path.join(".");
      found[field] ??=
        field === "title" ? "Enter a title of up to 140 characters." : field === "match_date" ? "Enter a date." : "Enter a name.";
    }
    setErrors(found);
  };

  return (
    <form id={id} onSubmit={submit} noValidate className="grid gap-4">
      <Field label="Title" error={errors.title}>
        <Input value={title} maxLength={140} onChange={(event) => setTitle(event.target.value)} />
      </Field>
      <Field label="Match date" optional error={errors.match_date}>
        <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </Field>
      {TEAM_IDS.map((team, index) => (
        <div key={team} className="grid grid-cols-[1fr_6rem] gap-3">
          <Field label={index === 0 ? "First team" : "Second team"} error={errors[`${team}.name`]}>
            <Input
              value={names[team].name}
              maxLength={80}
              onChange={(event) =>
                setNames((current) => ({ ...current, [team]: { ...current[team], name: event.target.value } }))
              }
            />
          </Field>
          <Field label="Short name">
            <Input
              value={names[team].short_code}
              maxLength={6}
              onChange={(event) =>
                setNames((current) => ({ ...current, [team]: { ...current[team], short_code: event.target.value } }))
              }
            />
          </Field>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Your team" optional>
          <Select value={myTeam} onChange={(event) => setMyTeam(event.target.value as TeamId | "")}>
            <option value="">Not set</option>
            {TEAM_IDS.map((team) => (
              <option key={team} value={team}>
                {names[team].name || teams[team].name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Your number" optional>
          <Input
            list={playersId}
            value={myPlayer}
            maxLength={40}
            autoComplete="off"
            placeholder="#12"
            onChange={(event) => setMyPlayer(event.target.value)}
          />
        </Field>
        <datalist id={playersId}>
          {stats.players
            .filter((line) => line.team === myTeam)
            .map((line) => (
              <option key={line.key} value={line.key} />
            ))}
        </datalist>
      </div>
      <p className="-mt-1 text-sm text-muted">
        Your number puts your plays first and adds this match to your trends.
      </p>
    </form>
  );
}
