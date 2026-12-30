import type { EventAction, EventResult, TeamId } from "./types";

/** 75.4 -> "01:15", 3675 -> "01:01:15". Rounds down, so a link never starts after the contact. */
export function formatTimestamp(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return hours > 0 ? `${pad(hours)}:${rest}` : rest;
}

/** Reads "75", "75s", "1:15" or "1:01:15". Returns null when the text is not a time. */
export function parseTimestamp(value: string): number | null {
  const text = value.trim();
  if (/^\d+(\.\d+)?s?$/.test(text)) return Number.parseFloat(text);
  if (!/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(text)) return null;
  const parts = text.split(":").map(Number);
  if (parts.slice(1).some((part) => part >= 60)) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/** Volleyball style: .345, -.120, 1.000. */
export function formatHittingPct(value: number | null): string {
  if (value === null) return "–";
  return value.toFixed(3).replace(/^(-?)0\./, "$1.");
}

export function formatPercent(value: number | null): string {
  return value === null ? "–" : `${value.toFixed(1).replace(/\.0$/, "")}%`;
}

export function formatRating(value: number | null): string {
  return value === null ? "–" : value.toFixed(2);
}

export const ACTION_LABELS: Record<EventAction, string> = {
  serve: "Serve",
  receive: "Receive",
  set: "Set",
  attack: "Attack",
  block: "Block",
  dig: "Dig",
  freeball: "Free ball",
  fault: "Fault",
};

export const RESULT_LABELS: Record<EventResult, string> = {
  ace: "Ace",
  kill: "Kill",
  assist: "Assist",
  stuff_block: "Stuff block",
  block_touch: "Block touch",
  dig_success: "Dig",
  pass_3: "3 pass",
  pass_2: "2 pass",
  pass_1: "1 pass",
  pass_0: "0 pass",
  in_play: "In play",
  blocked: "Blocked",
  error: "Error",
};

export function otherTeam(team: TeamId): TeamId {
  return team === "team_a" ? "team_b" : "team_a";
}
