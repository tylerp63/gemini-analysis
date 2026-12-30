import { formatTimestamp, scoreEvents, type VolleyballEvent } from "@/lib/volleyball";

type Cell = string | number | null;

/**
 * One CSV cell. Text that a spreadsheet would run as a formula gets a leading apostrophe. Spaces before the
 * sign do not make it safe, and neither do full-width signs.
 */
export function csvCell(value: Cell): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const text = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const COLUMNS = [
  "set",
  "rally",
  "time",
  "seconds",
  "team",
  "player",
  "action",
  "result",
  "point_winner",
  "score_team_a",
  "score_team_b",
  "zone_from",
  "zone_to",
  "confidence",
  "source",
  "corrected",
  "description",
] as const;

/** Every contact with the running score. The byte order mark makes Excel read accents correctly. */
export function eventsToCsv(
  events: readonly (VolleyballEvent & { source: string })[],
  teams: Record<"team_a" | "team_b", string>,
): string {
  const rows = scoreEvents(events).map((event): Cell[] => [
    event.set_number,
    event.rally_number,
    formatTimestamp(event.t),
    event.t,
    teams[event.team],
    event.player,
    event.action,
    event.result,
    event.point_winner ? teams[event.point_winner] : null,
    event.score_team_a,
    event.score_team_b,
    event.zone_from,
    event.zone_to,
    event.confidence,
    event.source,
    event.edited_at ? "yes" : "no",
    event.description,
  ]);
  return `\uFEFF${[COLUMNS, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
