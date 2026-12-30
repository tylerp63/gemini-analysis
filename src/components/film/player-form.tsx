"use client";

import { type FormEvent, useState } from "react";
import { Button, buttonClass, cn, Field, Input } from "@/components/ui";
import { errorMessage } from "@/lib/api-client";
import { playerKey, TEAM_IDS, type TeamId } from "@/lib/volleyball";
import { TeamMark } from "./contact-label";
import { useReport } from "./report-context";

/** Asks who the owner is in this match. Also shown when their number is not in the report. */
export function PlayerForm({
  notFound,
  onDone,
  onCancel,
}: {
  /** The chosen number, when no play carries it. */
  notFound: string | null;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { match, stats, teams, choosePlayer, showPlays } = useReport();
  const [team, setTeam] = useState<TeamId | null>(match.my_team);
  const [player, setPlayer] = useState(match.my_player ?? "");
  const [errors, setErrors] = useState<{ team?: string; player?: string; save?: string }>({});
  const [busy, setBusy] = useState(false);
  const found = stats.players
    .filter((line) => line.team === team)
    .sort((a, b) => a.player.localeCompare(b.player, "en", { numeric: true }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const next = {
      ...(!team && { team: "Choose your team." }),
      ...(!playerKey(player.trim()) && { player: "Enter your jersey number." }),
    };
    setErrors(next);
    if (!team || next.player) return;
    setBusy(true);
    try {
      await choosePlayer(team, player.trim());
      onDone();
    } catch (error) {
      setErrors({ save: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-6">
      <div className="grid gap-2">
        <h2 id="advice-title" tabIndex={-1} className="text-xl font-semibold focus:outline-none sm:text-2xl">
          {notFound ? `No plays found for ${notFound}` : "Which player are you?"}
        </h2>
        <p className="max-w-prose text-muted">
          {notFound
            ? `The AI did not tag any ${match.my_team ? `${teams[match.my_team].name} ` : ""}play with that number. It may have read your number wrong. ${stats.players.some((line) => line.team === match.my_team) ? "Pick one it did find, or fix your plays by hand." : "It could not read any number on this team, so your plays have to be fixed by hand."}`
            : "Then you see what cost you points, what worked and what to work on next, with the plays to prove it. Only you can see this."}
        </p>
        {notFound && match.my_team && (
          <Button variant="secondary" className="justify-self-start" onClick={() => showPlays({ team: match.my_team })}>
            See your team’s plays
          </Button>
        )}
      </div>
      <fieldset className="grid gap-2" aria-describedby={errors.team ? "team-error" : undefined}>
        <legend className="mb-1.5 text-sm font-medium">Your team</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {TEAM_IDS.map((id) => (
            <label
              key={id}
              className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-control bg-surface px-3 has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
            >
              <input
                type="radio"
                name="my-team"
                value={id}
                checked={team === id}
                onChange={() => setTeam(id)}
                className="size-4 shrink-0 accent-accent focus-visible:outline-none"
              />
              <TeamMark team={id} teams={teams} full className="text-sm font-medium" />
            </label>
          ))}
        </div>
        {errors.team && (
          <p id="team-error" role="alert" className="text-sm font-medium text-danger">
            {errors.team}
          </p>
        )}
      </fieldset>
      <Field label="Your jersey number" error={errors.player} className="max-w-48">
        <Input
          value={player}
          maxLength={40}
          autoComplete="off"
          placeholder="#12"
          onChange={(event) => setPlayer(event.target.value)}
        />
      </Field>
      {found.length > 0 && (
        <div role="group" aria-label="Numbers found on this team" className="grid gap-2">
          <p className="text-sm text-muted">Numbers found on this team:</p>
          <div className="flex flex-wrap gap-2">
            {found.map((line) => (
              <button
                key={line.key}
                type="button"
                aria-pressed={playerKey(player) === line.key}
                onClick={() => setPlayer(line.player)}
                className={cn(
                  buttonClass({ variant: "secondary", size: "sm" }),
                  "tnum aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent",
                )}
              >
                {line.player}
              </button>
            ))}
          </div>
        </div>
      )}
      {errors.save && (
        <p role="alert" className="text-sm font-medium text-danger">
          Not saved. {errors.save}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>
          Show my advice
        </Button>
        {onCancel && (
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
