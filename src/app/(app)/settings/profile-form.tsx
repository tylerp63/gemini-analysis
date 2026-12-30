"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button, Checkbox, Field, Input, useToast } from "@/components/ui";
import { profileUpdateSchema } from "@/lib/contracts";
import { createClient } from "@/lib/supabase/client";

interface ProfileFormProps {
  userId: string;
  email: string | null;
  displayName: string;
  emailReports: boolean;
}

export function ProfileForm({ userId, email, displayName, emailReports }: ProfileFormProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [name, setName] = useState(displayName);
  const [reports, setReports] = useState(emailReports);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setNameError(null);
    const parsed = profileUpdateSchema.safeParse({ display_name: name, email_reports: reports });
    if (!parsed.success) {
      setNameError("Use 80 characters or fewer.");
      return;
    }

    setSaving(true);
    try {
      // Row level security allows only these two columns, and only on the user's own row.
      const { data, error: failure } = await createClient()
        .from("profiles")
        .update(parsed.data)
        .eq("id", userId)
        .select("display_name");
      if (failure || data.length === 0) throw failure ?? new Error("Nothing was saved.");
      setName(data[0]?.display_name ?? "");
      toast("Profile saved.");
      router.refresh();
    } catch {
      setError("Your changes were not saved. Check your connection, or sign in again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="grid max-w-md gap-5">
      {email && (
        <div className="grid gap-1 text-sm">
          <span className="font-medium">Email</span>
          <span className="break-all text-muted">{email}</span>
        </div>
      )}
      <Field label="Name" optional error={nameError}>
        <Input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
      </Field>
      <Checkbox
        label="Email me when a report is ready"
        checked={reports}
        onChange={(event) => setReports(event.target.checked)}
      />
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <Button type="submit" variant="secondary" loading={saving} className="justify-self-start">
        Save profile
      </Button>
    </form>
  );
}
