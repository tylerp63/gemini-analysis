"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { useUpload } from "@/app/(app)/_upload/provider";
import { useUploadRecords } from "@/app/(app)/_upload/use-records";
import { Skeleton, SkeletonGroup } from "@/components/ui";
import { parseDraft, readDraft } from "../_lib/draft";
import { type Balance, NewMatchForm } from "./new-match-form";
import { type OpenDraft, OpenDraftPanel, UnfinishedUpload } from "./unfinished";
import { UploadPanel } from "./upload-panel";

interface NewMatchProps {
  userId: string;
  balance: Balance;
  /** The match named by `?resume=`, when it still waits for its video or analysis. */
  open: OpenDraft | null;
}

const never = () => () => undefined;

/** Decides which of the four states this page is in: uploading, continuing, opening a draft, or new. */
export function NewMatch({ userId, balance, open }: NewMatchProps) {
  const { active } = useUpload();
  // An upload that was already finished on arrival has had its turn. The person wants a new match.
  const [finished] = useState(active?.analysis.state === "started" ? active.matchId : null);
  const records = useUploadRecords(userId);
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

  if (!inBrowser) return <NewMatchSkeleton />;
  if (active && active.matchId !== finished) return <UploadPanel active={active} balance={balance} />;

  const record = open && !open.ready ? records.find((r) => r.match_id === open.id) : undefined;
  if (record) {
    return (
      <div className="grid max-w-2xl gap-8">
        <Heading>Continue your upload</Heading>
        <UnfinishedUpload record={record} />
      </div>
    );
  }
  if (open) return <OpenDraftPanel draft={open} balance={balance} />;

  return (
    <div className="grid gap-8 sm:gap-10">
      <Heading>New match</Heading>
      {records.map((item) => (
        <UnfinishedUpload key={item.match_id} record={item} />
      ))}
      <Form userId={userId} balance={balance} />
    </div>
  );
}

function Form({ userId, balance }: { userId: string; balance: Balance }) {
  // Read once: the form itself writes the draft from here on.
  const saved = useMemo(() => parseDraft(readDraft(userId)), [userId]);
  return <NewMatchForm userId={userId} balance={balance} saved={saved} />;
}

function Heading({ children }: { children: string }) {
  return <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{children}</h1>;
}

export function NewMatchSkeleton() {
  return (
    <SkeletonGroup className="grid gap-10">
      <Skeleton className="h-10 w-48" />
      <div className="grid gap-10 lg:grid-cols-2">
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
    </SkeletonGroup>
  );
}
