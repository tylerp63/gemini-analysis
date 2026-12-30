import type { ComponentProps } from "react";
import { cn } from "./cn";

type TableProps = ComponentProps<"table"> & {
  /** Names the table for screen readers, and its scroll area for keyboard users. */
  label: string;
};

/** Scrolls sideways inside its own box on small screens. */
export function Table({ label, className, ...props }: TableProps) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto">
      <table {...props} aria-label={label} className={cn("w-full border-collapse text-sm", className)} />
    </div>
  );
}

export function THead(props: ComponentProps<"thead">) {
  return <thead {...props} />;
}

export function TBody(props: ComponentProps<"tbody">) {
  return <tbody {...props} />;
}

export function Tr({ className, ...props }: ComponentProps<"tr">) {
  return <tr {...props} className={cn("border-b border-line last:border-b-0", className)} />;
}

/** `numeric` right-aligns and uses equal-width digits. Use it on the header and its cells. */
type CellProps = { numeric?: boolean };

export function Th({ numeric, className, scope = "col", ...props }: ComponentProps<"th"> & CellProps) {
  return (
    <th
      {...props}
      scope={scope}
      className={cn(
        "px-3 py-2 font-medium whitespace-nowrap",
        scope === "col" && "border-b border-line text-muted",
        numeric ? "text-right" : "text-left",
        className,
      )}
    />
  );
}

export function Td({ numeric, className, ...props }: ComponentProps<"td"> & CellProps) {
  return (
    <td {...props} className={cn("px-3 py-2", numeric && "tnum text-right", className)} />
  );
}
