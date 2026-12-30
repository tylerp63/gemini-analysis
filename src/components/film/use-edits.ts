"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CreateEventBody, PatchEventBody } from "@/lib/contracts";
import { api } from "./api";
import { applyOps, draftEvent, type EditOp, placeEvent } from "./model/edits";
import type { ReportEvent } from "./types";

export interface Edits {
  /** Saved contacts with unsaved changes on top. */
  events: readonly ReportEvent[];
  saving: boolean;
  create(body: CreateEventBody): Promise<void>;
  update(event: ReportEvent, patch: PatchEventBody): Promise<void>;
  remove(event: ReportEvent): Promise<void>;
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

  const create = useCallback(
    async (body: CreateEventBody) => {
      const id = String(nextId.current++);
      const draft = draftEvent(id, body);
      await run<ReportEvent>(
        { id, kind: "create", event: draft },
        async () => (matchId ? (await api.createEvent(matchId, body)).event : { ...draft, id: `sample-new-${id}` }),
        placeEvent,
      );
    },
    [matchId, run],
  );

  const update = useCallback(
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

  const remove = useCallback(
    async (event: ReportEvent) => {
      await run(
        { id: String(nextId.current++), kind: "delete", eventId: event.id },
        async () => void (matchId && (await api.deleteEvent(matchId, event.id))),
        (current) => current.filter((other) => other.id !== event.id),
      );
    },
    [matchId, run],
  );

  const saving = matchId !== null && ops.length > 0;
  useEffect(() => {
    if (!saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  const events = useMemo(() => applyOps(saved, ops), [saved, ops]);
  return useMemo(() => ({ events, saving, create, update, remove }), [events, saving, create, update, remove]);
}
