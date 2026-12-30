"use client";

import { ErrorState } from "@/components/ui";

export default function AppSectionError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main id="main" className="page py-10">
      <ErrorState
        title="This page did not load"
        description="Something went wrong on our side. Your matches are safe."
        onRetry={retry}
      />
    </main>
  );
}
