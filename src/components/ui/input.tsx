"use client";

import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "./cn";
import { useFieldControl } from "./field";

// 16px text on phones stops iOS from zooming in on focus.
const CONTROL =
  "w-full rounded-md border border-control bg-surface text-base text-ink placeholder:text-muted sm:text-sm " +
  "disabled:cursor-not-allowed disabled:bg-sunken disabled:text-muted aria-invalid:border-danger";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      {...props}
      {...useFieldControl(props)}
      className={cn(CONTROL, "h-11 px-3 sm:h-10", className)}
    />
  );
}

export function Textarea({ className, rows = 4, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      rows={rows}
      {...props}
      {...useFieldControl(props)}
      className={cn(CONTROL, "px-3 py-2", className)}
    />
  );
}

/** A native select. Pass `option` elements as children. `className` goes on the wrapper. */
export function Select({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <span className={cn("relative block", className)}>
      <select
        {...props}
        {...useFieldControl(props)}
        className={cn(CONTROL, "h-11 appearance-none pr-9 pl-3 sm:h-10")}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
      />
    </span>
  );
}
