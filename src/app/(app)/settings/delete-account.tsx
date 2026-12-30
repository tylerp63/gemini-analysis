"use client";

import { type FormEvent, useId, useState } from "react";
import { Button, Dialog, Field, Input } from "@/components/ui";
import { errorMessage, RequestError, request } from "@/lib/api-client";
import { DELETE_ACCOUNT_PHRASE, type OkResponse } from "@/lib/contracts";
import { createClient } from "@/lib/supabase/client";

/** `compact` is for the sign-up page, where there is nothing to lose yet. */
export function DeleteAccount({ compact = false }: { compact?: boolean }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function show() {
    setPhrase("");
    setPhraseError(null);
    setError(null);
    setOpen(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (deleting) return;
    setError(null);
    if (phrase.trim() !== DELETE_ACCOUNT_PHRASE) {
      setPhraseError(`Type ${DELETE_ACCOUNT_PHRASE} to confirm.`);
      return;
    }
    setPhraseError(null);
    setDeleting(true);
    try {
      await request<OkResponse>("POST", "/api/account/delete", { confirm: DELETE_ACCOUNT_PHRASE });
      await createClient()
        .auth.signOut({ scope: "local" })
        .catch(() => undefined);
      // A full load, not a route change, drops everything the page still holds about the account.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
      return;
    } catch (problem) {
      const unknown = !(problem instanceof RequestError) || problem.code === "INTERNAL";
      setError(
        unknown
          ? "The deletion did not finish. Part of your data may already be gone. Try again to complete it."
          : errorMessage(problem),
      );
    }
    setDeleting(false);
  }

  return (
    <div className="grid justify-items-start gap-4">
      {!compact && (
        <p className="max-w-prose text-sm text-muted">
          This permanently deletes your matches, reports, videos, clips and share links. It cancels your plan
          right away, and unused credits are lost. Stripe keeps its own record of past payments.
        </p>
      )}
      {compact ? (
        <button
          type="button"
          onClick={show}
          className="min-h-11 cursor-pointer text-sm text-muted underline underline-offset-4"
        >
          Delete this account
        </button>
      ) : (
        <Button variant="danger" onClick={show}>
          Delete account
        </Button>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        busy={deleting}
        title="Delete your account?"
        description={
          compact ? "This cannot be undone." : "This cannot be undone. Export any report you want to keep first."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={deleting}>
              Keep account
            </Button>
            <Button type="submit" form={formId} variant="danger" loading={deleting}>
              Delete account
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} noValidate className="grid gap-4">
          <Field label={`Type ${DELETE_ACCOUNT_PHRASE} to confirm`} error={phraseError} required>
            <Input
              value={phrase}
              onChange={(event) => setPhrase(event.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </Field>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          )}
        </form>
      </Dialog>
    </div>
  );
}
