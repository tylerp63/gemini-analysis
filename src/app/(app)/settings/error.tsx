"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SettingsError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main id="main" className="page py-10">
      <ErrorState
        title="Settings could not load"
        description="Nothing was changed. Try again in a moment."
        onRetry={retry}
      />
    </main>
  );
}
