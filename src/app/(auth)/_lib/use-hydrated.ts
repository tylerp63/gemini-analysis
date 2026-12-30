"use client";

import { useSyncExternalStore } from "react";

const never = () => () => undefined;

/**
 * False until React runs in the browser. Forms keep their submit button off until then: the browser would
 * otherwise send the form itself and put a date of birth or an email address in the page address.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}
