import Link from "next/link";
import type { ReactNode } from "react";
import { LinkButton } from "@/components/ui";
import { site } from "@/config/site";
import { Wordmark } from "./_components/wordmark";

const navLink = "flex min-h-11 items-center rounded-sm text-sm underline-offset-4 hover:underline";

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="page flex items-center justify-between gap-4 py-3 sm:py-5">
        <Wordmark />
        <nav aria-label="Main" className="flex items-center gap-4 sm:gap-7">
          <Link href="/sample" className={`${navLink} max-sm:hidden`}>
            Sample match
          </Link>
          <Link href="/pricing" className={navLink}>
            Pricing
          </Link>
          <Link href="/login" className={navLink}>
            Log in
          </Link>
          <LinkButton href="/signup" size="sm" className="max-sm:hidden">
            Start free
          </LinkButton>
        </nav>
      </header>
      <div className="flex-1">{children}</div>
      <footer className="border-t border-line">
        <div className="page grid gap-6 py-10 text-sm sm:grid-cols-[1fr_auto] sm:items-start">
          <div className="grid gap-1">
            <p className="font-semibold">{site.name}</p>
            <p className="text-muted">Statistics are AI estimates. Check them against the video.</p>
          </div>
          <nav aria-label="Footer" className="-my-3 flex flex-wrap gap-x-6">
            <Link href="/sample" className={navLink}>
              Sample match
            </Link>
            <Link href="/pricing" className={navLink}>
              Pricing
            </Link>
            <Link href="/terms" className={navLink}>
              Terms
            </Link>
            <Link href="/privacy" className={navLink}>
              Privacy
            </Link>
            <Link href="/acceptable-use" className={navLink}>
              Acceptable use
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
