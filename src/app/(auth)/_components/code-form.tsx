"use client";

import { type FormEvent, useEffect, useState } from "react";
import { Field, Input } from "@/components/ui";
import { FormButton } from "./form-button";
import { callbackUrl, verifyEmailCode } from "../_lib/sign-in";

const RESEND_SECONDS = 60;

interface CodeFormProps {
  email: string;
  next: string;
  /** Sends another email. Returns an error message or null. */
  onResend: () => Promise<string | null>;
  onChangeEmail: () => void;
  /** True on the login page, where the address may have no account. */
  mayBeUnknown?: boolean;
}

/** The second step of an email sign-in. People can type the code or open the link in the email. */
export function CodeForm({ email, next, onResend, onChangeEmail, mayBeUnknown }: CodeFormProps) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [wait, setWait] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    if (!/^\d{6,10}$/.test(code)) {
      setError("Enter the code from the email. It has at least 6 digits.");
      return;
    }
    setError(null);
    setPending(true);
    const problem = await verifyEmailCode(email, code);
    if (problem) {
      setError(problem);
      setPending(false);
      return;
    }
    window.location.assign(callbackUrl(next));
  };

  const resend = async () => {
    setNotice(null);
    setError(null);
    setWait(RESEND_SECONDS);
    const problem = await onResend();
    if (problem) setError(problem);
    else setNotice("Sent. The newest code is the one that works.");
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <p className="text-muted">
        {mayBeUnknown ? "If there is an account for " : "We sent a code and a link to "}
        <strong className="font-medium break-words text-ink">{email}</strong>
        {mayBeUnknown
          ? ", an email with a code and a link is on its way."
          : ". Use either one to continue."}
      </p>
      <Field label="Code" error={error}>
        <Input
          name="code"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={10}
          autoFocus
          className="tnum h-14 text-2xl tracking-[0.3em] sm:h-14 sm:text-2xl"
        />
      </Field>
      <FormButton loading={pending}>Continue</FormButton>
      <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
        <button
          type="button"
          onClick={onChangeEmail}
          className="min-h-11 cursor-pointer underline underline-offset-4"
        >
          Use another email
        </button>
        <button
          type="button"
          onClick={resend}
          disabled={wait > 0}
          className="tnum min-h-11 cursor-pointer underline underline-offset-4 disabled:cursor-default disabled:text-muted disabled:no-underline"
        >
          {wait > 0 ? `Send again in ${wait} s` : "Send again"}
        </button>
      </div>
      <p role="status" className="text-sm text-muted empty:hidden">
        {notice}
      </p>
    </form>
  );
}
