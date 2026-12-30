import type { ReactNode } from "react";
import { Wordmark } from "@/app/(marketing)/_components/wordmark";

/** One narrow column with a single task on it. */
export function AuthFrame({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="page py-3 sm:py-5">
        <Wordmark />
      </header>
      <main id="main" className="page flex-1 pt-10 pb-20 sm:pt-[12vh]">
        <div className="mx-auto grid w-full max-w-sm gap-6">
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}
