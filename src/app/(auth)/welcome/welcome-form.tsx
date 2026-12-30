"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DeleteAccount } from "@/app/(app)/settings/delete-account";
import { Button } from "@/components/ui";
import { AuthFrame } from "../_components/auth-frame";
import { BirthDateForm } from "../_components/birth-date-form";
import { Blocked } from "../_components/blocked";
import { TermsCheckbox } from "../_components/terms-checkbox";
import { acceptTerms, signOut } from "../_lib/actions";
import type { BirthDate } from "../_lib/age";

/** For someone who signed in with Google before answering the age question. Nothing in the app opens until this is done. */
export function WelcomeForm({ next }: { next: string }) {
  const router = useRouter();
  const [birth, setBirth] = useState<BirthDate | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [terms, setTerms] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (blocked) return <Blocked />;

  const finish = async () => {
    if (!birth || pending) return;
    if (!terms) {
      setTermsError("Accept the terms to continue.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      const { status } = await acceptTerms(birth);
      if (status === "ok") {
        window.location.assign(next);
        return;
      }
      if (status === "under_age") setBlocked(true);
      else if (status === "gone") router.replace("/login?error=gone");
      else setError("We could not save that. Try again.");
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    }
    setPending(false);
  };

  return (
    <AuthFrame title={birth ? "One last thing" : "Finish your account"}>
      {birth ? (
        <>
          <TermsCheckbox
            checked={terms}
            error={termsError}
            onChange={(checked) => {
              setTerms(checked);
              setTermsError(null);
            }}
          />
          {error && (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          )}
          <Button size="lg" loading={pending} onClick={finish}>
            Create my account
          </Button>
        </>
      ) : (
        <BirthDateForm onPassed={setBirth} onBlocked={() => setBlocked(true)} />
      )}
      <div className="flex flex-wrap gap-x-6">
        <form action={signOut}>
          <button
            type="submit"
            className="min-h-11 cursor-pointer text-sm text-muted underline underline-offset-4"
          >
            Sign out
          </button>
        </form>
        <DeleteAccount compact />
      </div>
    </AuthFrame>
  );
}
