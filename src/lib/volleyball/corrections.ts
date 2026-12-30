import type { EventResult, VolleyballEvent } from "./types";

export const SCORING_RESULTS: ReadonlySet<EventResult> = new Set(["kill", "ace", "stuff_block"]);

/** A kill, ace, stuff block or error decides the point by itself. */
export const endsRally = (event: Pick<VolleyballEvent, "result">): boolean =>
  SCORING_RESULTS.has(event.result) || event.result === "error";

type Outcome = Pick<VolleyballEvent, "team" | "action" | "result" | "point_winner">;

/** A contact with where it came from. `source` is missing in the sample, whose contacts count as the AI's. */
export type CorrectedEvent = VolleyballEvent & {
  source?: "ai" | "user";
  /** The AI's version from before the first edit. */
  original?: Outcome | null;
};

/**
 * True when a person said who won the point. No column records that, so it follows from the AI's version: the
 * winner is different, or the outcome is. An outcome change clears the winner, so one that is there was chosen
 * again. A choice that only repeats the AI's answer cannot be told apart and counts as the AI's.
 */
function winnerIsOwners(event: CorrectedEvent): boolean {
  if (event.source === "user") return true;
  const { original } = event;
  if (!original) return false;
  return (["team", "action", "result", "point_winner"] as const).some(
    (field) => event[field] !== original[field],
  );
}

/** True when a person added the contact, or changed who did what. */
function outcomeIsOwners(event: CorrectedEvent): boolean {
  if (event.source === "user") return true;
  const { original } = event;
  return Boolean(original) && (["team", "action", "result"] as const).some((field) => event[field] !== original![field]);
}

/**
 * Whether saving `event` takes the point claim off `other`. A rally has one point, so a winner named by the owner
 * replaces every other claim in the rally.
 */
export function replacesWinner(event: VolleyballEvent, other: VolleyballEvent): boolean {
  return (
    other.id !== event.id &&
    event.point_winner !== null &&
    other.point_winner !== null &&
    other.set_number === event.set_number &&
    other.rally_number === event.rally_number
  );
}

/**
 * Whether the AI's claim on `event` no longer counts, because the owner added a kill, ace, stuff block or error at or
 * after it in the same rally, or changed a contact into one. The claim stays stored, so it counts again when that
 * correction is undone.
 */
export function isOverruled(event: CorrectedEvent, rally: readonly CorrectedEvent[]): boolean {
  if (!event.point_winner || winnerIsOwners(event)) return false;
  return rally.some(
    (other) =>
      other.id !== event.id &&
      !other.deleted_at &&
      other.set_number === event.set_number &&
      other.rally_number === event.rally_number &&
      other.t >= event.t &&
      !other.point_winner &&
      endsRally(other) &&
      outcomeIsOwners(other),
  );
}
