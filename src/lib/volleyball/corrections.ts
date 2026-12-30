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
  original?: AiVersion | null;
};

/** What the AI said. Pages that only need the outcome may leave the other fields out. */
export type AiVersion = Outcome & Partial<Omit<VolleyballEvent, "id" | "edited_at" | "deleted_at">>;

const AI_FIELDS = [
  "set_number", "rally_number", "seq", "t", "team", "player", "action", "result", "point_winner", "zone_from", "zone_to",
  "description", "confidence",
] as const satisfies readonly (keyof AiVersion)[];

/** The AI's version of a contact, kept from before the first edit. Null for contacts a person added. */
export function aiVersion(event: CorrectedEvent): AiVersion | null {
  if (event.original || event.source === "user") return event.original ?? null;
  return Object.fromEntries(AI_FIELDS.map((field) => [field, event[field]])) as unknown as AiVersion;
}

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

const sameRally = (a: VolleyballEvent, b: VolleyballEvent) =>
  a.set_number === b.set_number && a.rally_number === b.rally_number;

/** Naming a winner elsewhere in the rally took the AI's claim off this contact. Who did what is as the AI said. */
const lostItsClaim = (event: CorrectedEvent): boolean =>
  Boolean(event.original?.point_winner) && event.point_winner === null && !outcomeIsOwners(event);

const withoutClaim = <E extends CorrectedEvent>(event: E): E => ({
  ...event,
  point_winner: null,
  original: aiVersion(event),
});

/**
 * Undoes the corrections of one contact. A deleted contact comes back as it was. An edited one goes back to the AI's
 * version, unchecked. Contacts that lost their claim to the point because of it get that back and keep their other
 * corrections, unless the owner still names a winner in their rally. A contact that has to stay without its claim
 * keeps the AI's version, so that a later undo can return it. Returns only what changes, the contact itself first.
 * `events` must include it, deleted or not.
 */
export function restoreContact<E extends CorrectedEvent>(events: readonly E[], id: string): E[] {
  const event = events.find((other) => other.id === id);
  if (!event) return [];
  const others = events.filter((other) => other.id !== id && !other.deleted_at);
  const named = (rally: VolleyballEvent, among: readonly CorrectedEvent[]) =>
    among.some((other) => sameRally(other, rally) && other.point_winner !== null && winnerIsOwners(other));

  if (event.deleted_at) {
    const back: E = { ...event, deleted_at: null };
    // The owner named another winner while it was gone.
    const taken = back.point_winner && !winnerIsOwners(back) && named(back, others);
    return [taken ? withoutClaim(back) : back];
  }
  if (!event.original) return [];

  const back: E = { ...event, ...event.original, edited_at: null, original: null };
  const freed = others
    .filter((other) => event.point_winner !== null && winnerIsOwners(event) && sameRally(other, event))
    .filter((other) => lostItsClaim(other) && !named(other, others))
    .map(
      (other): E => ({
        ...other,
        point_winner: other.original!.point_winner,
        original: other.edited_at ? other.original : null,
      }),
    );
  if (back.point_winner && named(back, others)) return [withoutClaim(back), ...freed];
  return [back, ...freed];
}
