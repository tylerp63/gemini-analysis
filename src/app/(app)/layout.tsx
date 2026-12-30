import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/(auth)/_lib/actions";
import { Wordmark } from "@/app/(marketing)/_components/wordmark";
import { AppNav } from "./_components/app-nav";
import { requireAppUser } from "./_lib/session";
import { UploadProvider } from "./_upload/provider";
import { UploadBar } from "./_upload/upload-bar";

export const metadata: Metadata = { robots: { index: false } };

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireAppUser();
  return (
    <UploadProvider userId={user.id}>
      <div className="flex min-h-dvh flex-col">
        <header className="border-b border-line bg-surface">
          <div className="page flex flex-wrap items-center gap-x-8 pt-2 sm:flex-nowrap sm:pt-0">
            <Wordmark href="/matches" />
            <AppNav />
          </div>
        </header>
        <UploadBar />
        <div className="flex-1 pb-16">{children}</div>
        <footer className="border-t border-line">
          <div className="page flex flex-wrap items-center gap-x-6 py-3 text-sm text-muted">
            {user.email && <p className="min-w-0 truncate max-sm:w-full max-sm:pt-2">{user.email}</p>}
            <form action={signOut}>
              <button
                type="submit"
                className="min-h-11 cursor-pointer underline-offset-4 hover:underline"
              >
                Sign out
              </button>
            </form>
            <Link href="/terms" className="py-3 underline-offset-4 hover:underline sm:ml-auto">
              Terms
            </Link>
            <Link href="/privacy" className="py-3 underline-offset-4 hover:underline">
              Privacy
            </Link>
          </div>
        </footer>
      </div>
    </UploadProvider>
  );
}
