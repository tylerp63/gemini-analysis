"use client";

import { type FormEvent, useState } from "react";
import { Field, Input, Select } from "@/components/ui";
import { FormButton } from "./form-button";
import { submitBirthDate } from "../_lib/actions";
import type { BirthDate } from "../_lib/age";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

interface BirthDateFormProps {
  onPassed: (birth: BirthDate) => void;
  onBlocked: () => void;
}

/** Asks for a date of birth without hinting at which answer is accepted. */
export function BirthDateForm({ onPassed, onBlocked }: BirthDateFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const number = (name: string) => Number.parseInt(String(form.get(name) ?? ""), 10) || 0;
    const birth = { year: number("year"), month: number("month"), day: number("day") };
    setError(null);
    setPending(true);
    try {
      const { status } = await submitBirthDate(birth);
      if (status === "ok") onPassed(birth);
      else if (status === "under_age") onBlocked();
      else if (status === "invalid") setError("Enter a real date, with a four-digit year.");
      else setError("We could not check that. Try again.");
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <fieldset aria-describedby="birth-hint" className="grid gap-3">
        <legend className="mb-3 text-base font-medium">What is your date of birth?</legend>
        <div className="grid grid-cols-[1.6fr_1fr_1.2fr] gap-2">
          <Field label="Month">
            <Select name="month" defaultValue="" autoComplete="bday-month">
              <option value="" disabled>
                Month
              </option>
              {MONTHS.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Day">
            <Input name="day" inputMode="numeric" maxLength={2} autoComplete="bday-day" />
          </Field>
          <Field label="Year">
            <Input name="year" inputMode="numeric" maxLength={4} autoComplete="bday-year" />
          </Field>
        </div>
      </fieldset>
      <p id="birth-hint" className="text-sm text-muted">
        We check this once and do not save it.
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <FormButton loading={pending}>Continue</FormButton>
    </form>
  );
}
