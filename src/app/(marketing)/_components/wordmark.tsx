import Link from "next/link";
import { cn } from "@/components/ui";
import { site } from "@/config/site";

/** The product name with the court mark from the site icon. Links home, or to the matches list in the app. */
export function Wordmark({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-11 items-center gap-2.5 rounded-sm font-semibold tracking-tight whitespace-nowrap",
        className,
      )}
    >
      <svg viewBox="0 0 26 18" aria-hidden="true" className="h-4 w-[23px] text-accent">
        <path
          d="M1 1h24v16H1zM13 1v16M9 1v16M17 1v16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
        />
      </svg>
      {site.name}
    </Link>
  );
}
