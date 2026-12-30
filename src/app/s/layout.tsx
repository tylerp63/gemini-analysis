import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark } from "@/app/(marketing)/_components/wordmark";
import { site } from "@/config/site";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function SharedLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line bg-surface">
        <div className="page flex min-h-14 items-center justify-between gap-4">
          <Wordmark />
          <p className="text-sm text-muted">Shared report</p>
        </div>
      </header>
      <div className="flex-1">{children}</div>
      <footer className="border-t border-line">
        <div className="page flex flex-wrap items-center gap-x-6 text-sm text-muted">
          <p className="py-3">Statistics are AI estimates.</p>
          <Link href="/" className="py-3 text-ink underline underline-offset-4">
            Get a report like this with {site.name}
          </Link>
          <Link href="/privacy" className="py-3 underline-offset-4 hover:underline sm:ml-auto">
            Privacy
          </Link>
        </div>
      </footer>
    </div>
  );
}
