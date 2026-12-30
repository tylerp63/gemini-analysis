"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Field, Input } from "@/components/ui";
import type { SignupMetadata } from "@/lib/contracts";
import { AuthFrame } from "../_components/auth-frame";
import { BirthDateForm } from "../_components/birth-date-form";
import { Blocked } from "../_components/blocked";
import { CodeForm } from "../_components/code-form";
import { FormButton } from "../_components/form-button";
import { GoogleButton } from "../_components/google-button";
import { OrDivider } from "../_components/or-divider";
import { TermsCheckbox } from "../_components/terms-checkbox";
import { acceptTerms } from "../_lib/actions";
import type { BirthDate } from "../_lib/age";
import { goToGoogle, sendEmailCode } from "../_lib/sign-in";

type Step =
  | { name: "birth_date" }
  | { name: "blocked" }
  | { name: "account"; birth: BirthDate }
  | { name: "code"; email: string; metadata: SignupMetadata; birth: BirthDate };

/** Date of birth first, for everyone. Google and email are only offered after it passes. */
export function SignupForm({ next, google }: { next: string; google: boolean }) {
  const [step, setStep] = useState<Step>({ name: "birth_date" });
  const [email, setEmail] = useState("");
  const [terms, setTerms] = useState(false);
  const [pending, setPending] = useState<"email" | "google" | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (step.name === "blocked") return <Blocked />;

  if (step.name === "birth_date") {
    return (
      <AuthFrame title="Create your account">
        <BirthDateForm
          onPassed={(birth) => setStep({ name: "account", birth })}
          onBlocked={() => setStep({ name: "blocked" })}
        />
        <p className="text-sm text-muted">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-ink underline underline-offset-4">
            Log in
          </Link>
        </p>
      </AuthFrame>
    );
  }

  if (step.name === "code") {
    const { email: address, metadata, birth } = step;
    return (
      <AuthFrame title="Check your email">
        <CodeForm
          email={address}
          next={next}
          onResend={() => sendEmailCode(address, next, metadata)}
          onChangeEmail={() => setStep({ name: "account", birth })}
        />
      </AuthFrame>
    );
  }

  const { birth } = step;

  /** Checks the box, then has the server confirm age and terms. Returns null when the person must fix something. */
  const accept = async (): Promise<SignupMetadata | null> => {
    if (!terms) {
      setTermsError("Accept the terms to continue.");
      return null;
    }
    const result = await acceptTerms(birth);
    if (result.status === "ok") return result.metadata;
    if (result.status === "under_age") setStep({ name: "blocked" });
    else setError("We could not save that. Try again.");
    return null;
  };

  const run = async (kind: "email" | "google", action: () => Promise<string | null>) => {
    if (pending) return;
    setError(null);
    setTermsError(null);
    setPending(kind);
    try {
      const problem = await action();
      if (problem) setError(problem);
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    }
    setPending(null);
  };

  const withGoogle = () =>
    run("google", async () => ((await accept()) ? goToGoogle(next) : null));

  const withEmail = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = email.trim();
    const input = event.currentTarget.elements.namedItem("email") as HTMLInputElement;
    const valid = Boolean(address) && input.validity.valid;
    setEmailError(valid ? null : "Enter a valid email address.");
    if (!valid) return;
    void run("email", async () => {
      const metadata = await accept();
      if (!metadata) return null;
      const problem = await sendEmailCode(address, next, metadata);
      if (!problem) setStep({ name: "code", email: address, metadata, birth });
      return problem;
    });
  };

  return (
    <AuthFrame title="Create your account">
      <TermsCheckbox
        checked={terms}
        error={termsError}
        onChange={(checked) => {
          setTerms(checked);
          setTermsError(null);
        }}
      />
      {google && (
        <>
          <GoogleButton loading={pending === "google"} onClick={withGoogle} />
          <OrDivider />
        </>
      )}
      <form onSubmit={withEmail} noValidate className="grid gap-5">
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
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </AuthFrame>
  );
}
