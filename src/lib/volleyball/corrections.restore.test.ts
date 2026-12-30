import { describe, expect, it } from "vitest";
import { applyOps, undoSteps } from "@/components/film/model/edits";
import { type CorrectedEvent, restoreContact } from "./corrections";
import { sampleEvents } from "./sample-match";

const AT = "2026-12-02T00:00:00Z";
const events: CorrectedEvent[] = sampleEvents.map((event) => ({ ...event, source: "ai", edited_at: null, original: null }));
const claim = events.find((event) => event.point_winner)!;
const other = events.find((event) => event.rally_number === claim.rally_number && event.id !== claim.id)!;
const strip = (list: readonly CorrectedEvent[]) =>
  [...list]
    .sort((a, b) => a.t - b.t || a.id.localeCompare(b.id))
    .map(({ edited_at: _e, original, deleted_at: _d, ...event }) => ({ ...event, original: original ?? null }));

/** Applies a change, then its undo steps, as the report does. */
function changeAndUndo(start: readonly CorrectedEvent[], op: Parameters<typeof applyOps>[1][number], id: string) {
  const after = applyOps(start, [op]);
  expect(strip(after)).not.toEqual(strip(start));
  return undoSteps(start, after, id).reduce<readonly CorrectedEvent[]>((list, step) => {
    if (step.kind === "delete") return applyOps(list, [{ id: "u", kind: "delete", eventId: step.event.id }]);
    if (step.kind === "restore") return applyOps(list, [{ id: "u", kind: "restore", event: step.event }]);
    return applyOps(list, [{ id: "u", kind: "update", eventId: step.event.id, patch: step.patch }]);
  }, after);
}

describe("undo", () => {
  it("brings back a changed player, unchecked", () => {
    const result = changeAndUndo(events, { id: "1", kind: "update", eventId: other.id, patch: { player: null } }, other.id);
    expect(strip(result)).toEqual(strip(events));
    expect(result.every((event) => !event.edited_at)).toBe(true);
  });

  it("brings back a deleted contact", () => {
    expect(strip(changeAndUndo(events, { id: "1", kind: "delete", eventId: claim.id }, claim.id))).toEqual(strip(events));
  });

  it("gives the point back to the contact that lost it", () => {
    const winner = claim.point_winner === "team_a" ? "team_b" : "team_a";
    const result = changeAndUndo(events, { id: "1", kind: "update", eventId: other.id, patch: { point_winner: winner } }, other.id);
    expect(strip(result)).toEqual(strip(events));
  });

  it("returns a contact that was corrected before to that correction, not to the AI's version", () => {
    const corrected = applyOps(events, [{ id: "0", kind: "update", eventId: other.id, patch: { player: "#77" } }]);
    const result = changeAndUndo(corrected, { id: "1", kind: "update", eventId: other.id, patch: { player: null } }, other.id);
    expect(result.find((event) => event.id === other.id)!.player).toBe("#77");
    expect(strip(result)).toEqual(strip(corrected));
  });

  it("removes an added contact and gives back the point it took", () => {
    const added: CorrectedEvent = {
      ...claim, id: "new", source: "user", edited_at: AT, original: null, seq: 999, t: claim.t + 1,
      point_winner: claim.point_winner === "team_a" ? "team_b" : "team_a",
    };
    expect(strip(changeAndUndo(events, { id: "1", kind: "create", event: added }, "new"))).toEqual(strip(events));
  });
});

describe("restoreContact", () => {
  it("does nothing to an unchanged, added or unknown contact", () => {
    expect(restoreContact(events, other.id)).toEqual([]);
    expect(restoreContact([{ ...other, source: "user", edited_at: AT }], other.id)).toEqual([]);
    expect(restoreContact(events, "nope")).toEqual([]);
  });

  it("keeps a winner the owner named elsewhere in the rally", () => {
    const winner = claim.point_winner === "team_a" ? "team_b" : "team_a";
    const named = applyOps(events, [{ id: "0", kind: "update", eventId: other.id, patch: { point_winner: winner } }]);
    const [back] = restoreContact(named, claim.id);
    expect(back!.point_winner).toBeNull();
  });
});
