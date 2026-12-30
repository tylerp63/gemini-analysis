"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CreateEventBody, PatchEventBody } from "@/lib/contracts";
import { api } from "./api";
import { applyOps, draftEvent, type EditOp, placeEvent, putBack, undoSteps } from "./model/edits";
import type { ReportEvent } from "./types";

/** Takes one saved change back. Rejects when that could not be saved. Calling it again goes on where it stopped. */
export type Undo = () => Promise<void>;

export interface Edits {
  /** Saved contacts with unsaved changes on top. */
  events: readonly ReportEvent[];
  saving: boolean;
  create(body: CreateEventBody): Promise<Undo>;
  update(event: ReportEvent, patch: PatchEventBody): Promise<Undo>;
  remove(event: ReportEvent): Promise<Undo>;
  /** Back to the AI's version, or back into the list after a deletion. */
  restore(event: ReportEvent): Promise<void>;
}

/**
 * Corrections appear at once and are saved one after another. If saving fails, that change is taken back and
 * the returned promise rejects. With `matchId` null nothing is sent: the sample keeps changes in this tab.
 *
 * The browser keeps the page as it was loaded and shows that again on Back. So once the last waiting change is
 * saved, the page is loaded again.
 */
export function useEdits(initial: readonly ReportEvent[], matchId: string | null): Edits {
  const [saved, setSaved] = useState(initial);
  const [ops, setOps] = useState<readonly EditOp[]>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const nextId = useRef(1);
  const waiting = useRef(0);
  const outdated = useRef(false);
  const router = useRouter();

  const events = useMemo(() => applyOps(saved, ops), [saved, ops]);

  const run = useCallback(
    async <T,>(op: EditOp, send: () => Promise<T>, commit: (saved: readonly ReportEvent[], result: T) => readonly ReportEvent[]) => {
      setOps((current) => [...current, op]);
      waiting.current += 1;
      const task = queue.current.then(send);
      // A failed save must not stop the ones behind it.
      queue.current = task.catch(() => undefined);
      try {
        const result = await task;
        setSaved((current) => commit(current, result));
        outdated.current = matchId !== null;
        return result;
      } finally {
        setOps((current) => current.filter((other) => other.id !== op.id));
        waiting.current -= 1;
        if (outdated.current && waiting.current === 0) {
          outdated.current = false;
          router.refresh();
        }
      }
    },
    [matchId, router],
  );

  const sendCreate = useCallback(
    (body: CreateEventBody) => {
      const id = String(nextId.current++);
      const draft = draftEvent(id, body);
      return run<ReportEvent>(
        { id, kind: "create", event: draft },
        async () => (matchId ? (await api.createEvent(matchId, body)).event : { ...draft, id: `sample-new-${id}` }),
        placeEvent,
      );
    },
    [matchId, run],
  );

  const sendUpdate = useCallback(
    async (event: ReportEvent, patch: PatchEventBody) => {
      await run<ReportEvent | null>(
        { id: String(nextId.current++), kind: "update", eventId: event.id, patch },
        async () => (matchId ? (await api.updateEvent(matchId, event.id, patch)).event : null),
        (current, result) => {
          const next = applyOps(current, [{ id: "", kind: "update", eventId: event.id, patch }]);
          return result ? next.map((other) => (other.id === result.id ? result : other)) : next;
        },
      );
    },
    [matchId, run],
  );

  const sendRemove = useCallback(
    async (event: ReportEvent) => {
      await run(
        { id: String(nextId.current++), kind: "delete", eventId: event.id },
        async () => void (matchId && (await api.deleteEvent(matchId, event.id))),
        (current) => current.filter((other) => other.id !== event.id),
      );
    },
    [matchId, run],
  );

  const restore = useCallback(
    async (event: ReportEvent) => {
      const op: EditOp = { id: String(nextId.current++), kind: "restore", event };
      await run<readonly ReportEvent[] | null>(
        op,
        async () => (matchId ? (await api.restoreEvent(matchId, event.id)).events : null),
        (current, result) => (result ? putBack(current, result) : applyOps(current, [op])),
      );
    },
    [matchId, run],
  );

  const undoOf = useCallback(
    (before: readonly ReportEvent[], after: readonly ReportEvent[], id: string): Undo => {
      const steps = undoSteps(before, after, id);
      return async () => {
        for (let step = steps[0]; step; step = steps[0]) {
          if (step.kind === "delete") await sendRemove(step.event);
          else if (step.kind === "restore") await restore(step.event);
          else await sendUpdate(step.event, step.patch);
          steps.shift();
        }
      };
    },
    [sendRemove, sendUpdate, restore],
  );

  const create = useCallback(
    async (body: CreateEventBody) => {
      const created = await sendCreate(body);
      return undoOf(events, placeEvent(events, created), created.id);
    },
    [events, sendCreate, undoOf],
  );
  const update = useCallback(
    async (event: ReportEvent, patch: PatchEventBody) => {
      await sendUpdate(event, patch);
      return undoOf(events, applyOps(events, [{ id: "", kind: "update", eventId: event.id, patch }]), event.id);
    },
    [events, sendUpdate, undoOf],
  );
  const remove = useCallback(
    async (event: ReportEvent) => {
      await sendRemove(event);
      return undoOf(events, events.filter((other) => other.id !== event.id), event.id);
    },
    [events, sendRemove, undoOf],
  );

  const saving = matchId !== null && ops.length > 0;
  useEffect(() => {
    if (!saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  return useMemo(
    () => ({ events, saving, create, update, remove, restore }),
    [events, saving, create, update, remove, restore],
  );
}
