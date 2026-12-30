import type { CreateEventBody, PatchEventBody } from "@/lib/contracts";
import { aiVersion, replacesWinner, restoreContact } from "@/lib/volleyball";
import type { ReportEvent } from "../types";

export type EditOp =
  | { id: string; kind: "create"; event: ReportEvent }
  | { id: string; kind: "update"; eventId: string; patch: PatchEventBody }
  | { id: string; kind: "delete"; eventId: string }
  /** `event` as it was last seen: deleted since, or corrected and now going back to the AI's version. */
  | { id: string; kind: "restore"; event: ReportEvent };

const TEMP_PREFIX = "unsaved-";
export const isUnsaved = (eventId: string) => eventId.startsWith(TEMP_PREFIX);

/** The contact shown while a new one is being saved. */
export function draftEvent(opId: string, body: CreateEventBody): ReportEvent {
  return {
    id: `${TEMP_PREFIX}${opId}`,
    set_number: body.set_number,
    rally_number: body.rally_number,
    // After every saved contact at the same moment.
    seq: Number.MAX_SAFE_INTEGER,
    t: body.t,
    team: body.team,
    player: body.player?.trim() || null,
    action: body.action,
    result: body.result,
    point_winner: body.point_winner ?? null,
    zone_from: body.zone_from ?? null,
    zone_to: body.zone_to ?? null,
    description: body.description?.trim() ?? "",
    confidence: null,
    edited_at: new Date().toISOString(),
    source: "user",
    original: null,
  };
}

const changesOutcome = (event: ReportEvent, patch: PatchEventBody) =>
  (["team", "action", "result"] as const).some(
    (field) => patch[field] !== undefined && patch[field] !== event[field],
  );

/** The same rule as the server: changing who did what drops a stored point winner unless one is sent. */
export function patchEvent(event: ReportEvent, patch: PatchEventBody): ReportEvent {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
  return {
    ...event,
    ...(changesOutcome(event, patch) ? { point_winner: null } : null),
    ...defined,
    edited_at: new Date().toISOString(),
    original: aiVersion(event),
  };
}

/**
 * A rally has one point. Naming its winner takes the claim off the other contacts, as on the server.
 */
export function placeEvent(events: readonly ReportEvent[], event: ReportEvent): readonly ReportEvent[] {
  const known = events.some((other) => other.id === event.id);
  const placed = known ? events.map((other) => (other.id === event.id ? event : other)) : [...events, event];
  return placed.map((other) =>
    replacesWinner(event, other) ? { ...other, point_winner: null, original: aiVersion(other) } : other,
  );
}

/**
 * What is on screen: the saved contacts with every unsaved change laid over them. When a change fails its op
 * is dropped and the saved contacts show through again, so a rollback cannot undo another change.
 */
export function applyOps(saved: readonly ReportEvent[], ops: readonly EditOp[]): readonly ReportEvent[] {
  return ops.reduce<readonly ReportEvent[]>(applyOp, saved);
}

function applyOp(events: readonly ReportEvent[], op: EditOp): readonly ReportEvent[] {
  switch (op.kind) {
    case "create":
      return placeEvent(events, op.event);
    case "update": {
      const event = events.find((other) => other.id === op.eventId);
      if (!event) return events;
      const next = patchEvent(event, op.patch);
      return op.patch.point_winner
        ? placeEvent(events, next)
        : events.map((other) => (other.id === op.eventId ? next : other));
    }
    case "delete":
      return events.filter((event) => event.id !== op.eventId);
    case "restore":
      return putBack(events, restored(events, op.event));
  }
}

function restored(events: readonly ReportEvent[], event: ReportEvent): ReportEvent[] {
  const known = events.some((other) => other.id === event.id);
  return restoreContact(known ? events : [...events, { ...event, deleted_at: "deleted" }], event.id);
}

/** Lays changed contacts over the list and adds the ones that were gone. */
export function putBack(events: readonly ReportEvent[], changed: readonly ReportEvent[]): readonly ReportEvent[] {
  const byId = new Map(changed.map((event) => [event.id, event]));
  const missing = changed.filter((event) => !events.some((other) => other.id === event.id));
  return [...events.map((event) => byId.get(event.id) ?? event), ...missing];
}

export type UndoStep =
  | { kind: "delete"; event: ReportEvent }
  | { kind: "restore"; event: ReportEvent }
  | { kind: "update"; event: ReportEvent; patch: PatchEventBody };

/**
 * What takes a change back. One change can touch several contacts, because naming a winner takes the claim off the
 * others in the rally. A contact that nobody had corrected before goes back to the AI's version. One that had been
 * gets its earlier values. The changed contact comes first, so that it lets go of the point before another takes it.
 */
export function undoSteps(before: readonly ReportEvent[], after: readonly ReportEvent[], changedId: string): UndoStep[] {
  const steps: UndoStep[] = [];
  const old = new Map(before.map((event) => [event.id, event]));
  for (const event of after) {
    const previous = old.get(event.id);
    old.delete(event.id);
    if (previous === event) continue;
    if (!previous) steps.push({ kind: "delete", event });
    else if (!previous.original && previous.source !== "user") steps.push({ kind: "restore", event });
    else {
      const patch = changedFields(event, bodyOf(previous));
      if (patch) steps.push({ kind: "update", event, patch });
    }
  }
  for (const event of old.values()) steps.push({ kind: "restore", event });
  return steps.sort((a, b) => Number(b.event.id === changedId) - Number(a.event.id === changedId));
}

/** The fields of a contact that a person can set. */
export function bodyOf(event: ReportEvent): CreateEventBody {
  const { set_number, rally_number, t, team, player, action, result } = event;
  const { point_winner, zone_from, zone_to, description } = event;
  return { set_number, rally_number, t, team, player, action, result, point_winner, zone_from, zone_to, description };
}

/** Only the fields that differ. Null when nothing changed. */
export function changedFields(event: ReportEvent, body: CreateEventBody): PatchEventBody | null {
  const next: CreateEventBody = {
    ...body,
    player: body.player?.trim() || null,
    description: body.description?.trim() ?? "",
  };
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    const before = event[key as keyof ReportEvent] ?? null;
    if ((value ?? null) !== before) patch[key] = value ?? null;
  }
  // Changing who did what drops the stored winner, so a winner that stays the same has to be sent again.
  if (next.point_winner && ("team" in patch || "action" in patch || "result" in patch)) {
    patch.point_winner = next.point_winner;
  }
  return Object.keys(patch).length > 0 ? (patch as PatchEventBody) : null;
}
