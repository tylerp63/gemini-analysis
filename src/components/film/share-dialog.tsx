"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Checkbox, Dialog, Field, Input, useToast } from "@/components/ui";
import { limits } from "@/config/plans";
import type { CreateShareResponse, ShareLinkUserRow } from "@/lib/contracts";
import { errorMessage } from "@/lib/api-client";
import { api } from "./api";
import { formatDate } from "@/lib/format";
import { useReport } from "./report-context";

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  links: ShareLinkUserRow[];
  onLinks: (update: (current: ShareLinkUserRow[]) => ShareLinkUserRow[]) => void;
}

export function ShareDialog({ open, onClose, links, onLinks }: ShareDialogProps) {
  const { match, video } = useReport();
  const { toast } = useToast();
  const router = useRouter();
  const [includeVideo, setIncludeVideo] = useState(false);
  const [created, setCreated] = useState<CreateShareResponse | null>(null);
  const [busy, setBusy] = useState<"create" | string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setCreated(null);
    setError(null);
    onClose();
  };

  const create = async () => {
    if (!match.id) return;
    setBusy("create");
    setError(null);
    try {
      const share = await api.createShare(match.id, includeVideo);
      setCreated(share);
      onLinks((current) => [
        {
          id: share.id,
          match_id: match.id!,
          user_id: "",
          include_video: share.include_video,
          revoked_at: null,
          created_at: new Date().toISOString(),
        },
        ...current,
      ]);
      // Keeps the list right after Back, as in useEdits.
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      toast("Link copied.");
    } catch {
      setError("The browser did not allow copying. Select the link and copy it by hand.");
    }
  };

  const revoke = async ({ id, include_video }: ShareLinkUserRow) => {
    setBusy(id);
    setError(null);
    try {
      await api.revokeShare(id);
      onLinks((current) => current.filter((link) => link.id !== id));
      if (created?.id === id) setCreated(null);
      toast(
        include_video
          ? `That link no longer works. A page that is already open can play the video for up to ${limits.playbackUrlTtlSeconds / 60} minutes.`
          : "That link no longer works.",
      );
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Share this report"
      description="Anyone with the link can see the score, statistics, plays and notes. They cannot change anything, and they do not see your advice, which player you are or your account."
    >
      {created ? (
        <div className="grid gap-2">
          <Field label="Your link" hint="Copy it now. For safety it is shown only once.">
            <Input readOnly value={created.url} onFocus={(event) => event.target.select()} />
          </Field>
          <Button onClick={copy}>Copy link</Button>
        </div>
      ) : (
        <div className="grid gap-3">
          {video.type === "upload" && (
            <Checkbox
              checked={includeVideo}
              onChange={(event) => setIncludeVideo(event.target.checked)}
              label="Include the video"
              hint="Off by default. Think about who appears in it."
            />
          )}
          {video.type === "youtube" && (
            <p className="text-sm text-muted">The YouTube video plays on the shared page.</p>
          )}
          <Button onClick={create} loading={busy === "create"}>
            Create link
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      {links.length > 0 && (
        <section aria-labelledby="active-links">
          <h3 id="active-links" className="mb-1 text-sm font-semibold">
            Links that work now
          </h3>
          <ul className="border-t border-line">
            {links.map((link) => (
              <li key={link.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-line py-1 text-sm">
                <span>
                  Created {formatDate(link.created_at)}
                  <span className="text-muted">{link.include_video ? ", with video" : ""}</span>
                </span>
                <Button variant="ghost" size="sm" loading={busy === link.id} onClick={() => revoke(link)}>
                  Turn off
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}
