import type { VolleyballEvent } from "./types";

/** Contacts below this confidence are flagged for review. */
export const LOW_CONFIDENCE = 0.6;

/** A contact the AI was unsure about that nobody has checked yet. */
export function needsReview(event: Pick<VolleyballEvent, "confidence" | "edited_at">): boolean {
  return event.confidence !== null && event.confidence < LOW_CONFIDENCE && !event.edited_at;
}

const UNNAMED_PLAYERS = new Set(["", "unknown", "n/a", "na", "team", "null", "none"]);

/**
 * Player identity inside a team. The same athlete can be tagged "#12", "#12 OH" or "12", so the jersey
 * number is the identity when there is one. Returns null when nobody is named.
 */
export function playerKey(player: string | null | undefined): string | null {
  const text = (player ?? "").trim();
  if (UNNAMED_PLAYERS.has(text.toLowerCase())) return null;
  const jersey = /^(?:#|no\.?\s*)?(\d{1,3})(?!\d)/i.exec(text) ?? /#\s*(\d{1,3})(?!\d)/.exec(text);
  return jersey ? `#${Number(jersey[1])}` : text.toLowerCase();
}
