import { z } from "zod";

/**
 * What was typed in the form, kept in this tab so a trip to the checkout does not lose it. A chosen file
 * cannot be kept, only its name.
 */
export const draftSchema = z.object({
  source: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("youtube"), videoId: z.string() }),
      z.object({ type: z.literal("upload"), fileName: z.string(), size: z.number() }),
    ])
    .nullable(),
  start: z.number(),
  end: z.number().nullable(),
  pay: z.enum(["trial", "credit"]),
  playing: z.boolean(),
  myName: z.string(),
  myColor: z.string(),
  jersey: z.string(),
  theirName: z.string(),
  theirColor: z.string(),
  title: z.string(),
  date: z.string(),
});
export type Draft = z.infer<typeof draftSchema>;

const key = (userId: string) => `spf:new-match:${userId}`;

export function readDraft(userId: string): string | null {
  try {
    return sessionStorage.getItem(key(userId));
  } catch {
    return null;
  }
}

export function parseDraft(text: string | null): Draft | null {
  if (!text) return null;
  try {
    return draftSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export function writeDraft(userId: string, draft: Draft | null): void {
  try {
    if (draft) sessionStorage.setItem(key(userId), JSON.stringify(draft));
    else sessionStorage.removeItem(key(userId));
  } catch {
    // Storage is off. The form works, it just cannot be restored.
  }
}
