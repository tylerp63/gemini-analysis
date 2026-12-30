"use client";

import { Button } from "@/components/ui";
import { useHydrated } from "../_lib/use-hydrated";

/** The submit button of every sign-in form. See `useHydrated` for why it starts disabled. */
export function FormButton({ loading, children }: { loading: boolean; children: string }) {
  const hydrated = useHydrated();
  return (
    <Button type="submit" size="lg" loading={loading} disabled={!hydrated} className="disabled:opacity-100">
      {children}
    </Button>
  );
}
