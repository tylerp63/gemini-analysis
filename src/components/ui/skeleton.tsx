import type { ReactNode } from "react";
import { cn } from "./cn";

/** A placeholder the size of what is coming. Wrap a group in SkeletonGroup so it is announced once. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("h-4 animate-pulse rounded-sm bg-line", className)} />
  );
}

export function SkeletonGroup({
  label = "Loading",
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
