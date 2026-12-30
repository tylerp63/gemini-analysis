"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function AppError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main id="main" className="page grid min-h-[60dvh] place-items-center py-16">
      <ErrorState
        title="This page did not load"
        description="Something went wrong on our side. Your data is safe."
        onRetry={retry}
      />
    </main>
  );
}
