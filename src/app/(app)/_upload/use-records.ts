"use client";

import { useMemo, useSyncExternalStore } from "react";
import { listRecords, subscribeRecords, type UploadRecord } from "./records";

/** Unfinished uploads saved in this browser. Empty while the page is rendered on the server. */
export function useUploadRecords(userId: string): UploadRecord[] {
  const text = useSyncExternalStore(
    subscribeRecords,
    () => JSON.stringify(listRecords(userId)),
    () => "[]",
  );
  return useMemo(() => JSON.parse(text) as UploadRecord[], [text]);
}
