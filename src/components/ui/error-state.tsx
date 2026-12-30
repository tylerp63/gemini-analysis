import type { ReactNode } from "react";
import { Button } from "./button";
import { cn } from "./cn";

interface ErrorStateProps {
  title?: ReactNode;
  /** What happened and what to do next. */
  description?: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  /** Shown next to, or instead of, the retry button. */
  action?: ReactNode;
  className?: string;
}

export function ErrorState({
  title = "Something went wrong",
  description,
  onRetry,
  retrying,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn("grid justify-items-center gap-2 px-4 py-12 text-center", className)}
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="max-w-prose text-sm text-muted">{description}</p>}
      {(onRetry || action) && (
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {onRetry && (
            <Button variant="secondary" onClick={onRetry} loading={retrying}>
              Try again
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
