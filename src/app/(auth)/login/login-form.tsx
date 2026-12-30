"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Field, Input } from "@/components/ui";
import { AuthFrame } from "../_components/auth-frame";
import { CodeForm } from "../_components/code-form";
import { FormButton } from "../_components/form-button";
import { GoogleButton } from "../_components/google-button";
import { OrDivider } from "../_components/or-divider";
import { startLogin } from "../_lib/actions";
import { goToGoogle, sendEmailCode } from "../_lib/sign-in";

interface LoginFormProps {
  next: string;
  google: boolean;
  /** Why the person was sent back here, if they were. */
  notice: string | null;
}

export function LoginForm({ next, google, notice }: LoginFormProps) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [pending, setPending] = useState<"email" | "google" | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(notice);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const input = event.currentTarget.elements.namedItem("email") as HTMLInputElement;
    if (!email.trim() || !input.validity.valid) {
      setEmailError("Enter a valid email address.");
      return;
    }
    setError(null);
    setEmailError(null);
    setPending("email");
    try {
      await startLogin();
      const problem = await sendEmailCode(email.trim(), next, { createAccount: false });
      if (problem) setError(problem);
      else setSentTo(email.trim());
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    }
    setPending(null);
  };

  const withGoogle = async () => {
    setError(null);
    setPending("google");
    try {
      await startLogin();
      setError(await goToGoogle(next));
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    }
    setPending(null);
  };

  if (sentTo) {
    return (
      <AuthFrame title="Check your email">
        <CodeForm
          email={sentTo}
          next={next}
          mayBeUnknown
          onResend={() => sendEmailCode(sentTo, next, { createAccount: false })}
          onChangeEmail={() => setSentTo(null)}
        />
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title="Log in">
      {error && (
        <p role="alert" className="border-l-2 border-danger pl-3 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      {google && (
        <>
          <GoogleButton loading={pending === "google"} onClick={withGoogle} />
          <OrDivider />
        </>
      )}
      <form onSubmit={submit} noValidate className="grid gap-5">
        <Field
          label="Email"
          hint="We email you a code. There is no password."
          error={emailError}
          required
        >
          <Input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <FormButton loading={pending === "email"}>Email me a code</FormButton>
      </form>
      <p className="text-sm text-muted">
        New here?{" "}
        <Link
          href={next === "/matches" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`}
          className="font-medium text-ink underline underline-offset-4"
        >
          Create an account
        </Link>
      </p>
    </AuthFrame>
  );
}
