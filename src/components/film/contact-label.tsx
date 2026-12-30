import { cn } from "@/components/ui";
import { ACTION_LABELS, RESULT_LABELS, type TeamId, type VolleyballEvent } from "@/lib/volleyball";
import type { TeamViews } from "./types";

/** The team's color and code together, so the color never stands alone. */
export function TeamMark({
  team,
  teams,
  full = false,
  className,
}: {
  team: TeamId;
  teams: TeamViews;
  full?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-baseline gap-1.5", className)}>
      <TeamSwatch team={team} />
      <span className={full ? "truncate" : "whitespace-nowrap"}>{full ? teams[team].name : teams[team].code}</span>
    </span>
  );
}

/** A square for the first team and a circle for the second. */
export function TeamSwatch({ team }: { team: TeamId }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2.5 shrink-0 self-center",
        team === "team_a" ? "rounded-[2px] bg-team-a" : "rounded-full bg-team-b",
      )}
    />
  );
}

/** "Attack, kill". The result is left out when it says nothing new. */
export function contactText(event: Pick<VolleyballEvent, "action" | "result">): string {
  const action = ACTION_LABELS[event.action];
  if (event.result === "in_play") return action;
  const result = RESULT_LABELS[event.result].toLowerCase();
  if (event.result === "dig_success" || event.action === "fault") return action;
  return `${action}, ${result}`;
}

/** How a rally ended, in a word or two: "kill", "serve error", "stuff block". */
export function outcomeText(event: Pick<VolleyballEvent, "action" | "result">): string {
  if (event.result === "error") {
    return event.action === "fault" ? "fault" : `${ACTION_LABELS[event.action].toLowerCase()} error`;
  }
  return RESULT_LABELS[event.result].toLowerCase();
}
