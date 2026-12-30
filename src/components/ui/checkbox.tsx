"use client";

import { type ComponentProps, type ReactNode, useId } from "react";
import { cn } from "./cn";

type CheckboxProps = Omit<ComponentProps<"input">, "type"> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
};

export function Checkbox({ label, hint, error, className, id, ...props }: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy =
    [error && `${inputId}-error`, hint && `${inputId}-hint`].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("grid gap-1", className)}>
      <label htmlFor={inputId} className="flex cursor-pointer items-start gap-3 py-1 text-sm">
        <input
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          {...props}
          id={inputId}
          type="checkbox"
          className="mt-px size-5 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed sm:size-4 sm:mt-0.5"
        />
        <span>{label}</span>
      </label>
      {hint && (
        <p id={`${inputId}-hint`} className="pl-8 text-sm text-muted sm:pl-7">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${inputId}-error`}
          role="alert"
          className="pl-8 text-sm font-medium text-danger sm:pl-7"
        >
          {error}
        </p>
      )}
    </div>
  );
}
