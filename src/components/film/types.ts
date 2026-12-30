import type { HighlightRow, ShareLinkUserRow, StoredTeam } from "@/lib/contracts";
import type { MatchVideo, SharedReport } from "@/lib/matches";
import type { CorrectedEvent, LastFocus, TeamId } from "@/lib/volleyball";

/** The match fields the report reads. On shared pages `id`, `my_team` and `my_player` are null. */
export type ReportMatch = SharedReport["match"] & {
  id: string | null;
  my_team: TeamId | null;
  my_player: string | null;
};

/** The contact fields the report reads. `match_events` rows satisfy this. */
export type ReportEvent = CorrectedEvent;

/** What plays in the film room. */
export type FilmVideo =
  | MatchVideo
  | { type: "sample"; offset: 0 }
  | { type: "none"; reason: "expired" | "not_shared" | "missing" };

/** `owner` edits through the API, `sample` edits only in this tab, `shared` cannot edit. */
export type ReportMode = "owner" | "shared" | "sample";

export interface OwnerExtras {
  highlights: HighlightRow[];
  shareLinks: ShareLinkUserRow[];
  /** From the most recent earlier match that set one. */
  lastFocus?: LastFocus | null;
}

export interface TeamView {
  id: TeamId;
  name: string;
  code: string;
  jersey: string | null;
}
export type TeamViews = Record<TeamId, TeamView>;

export function teamViews(match: { team_a: StoredTeam | null; team_b: StoredTeam | null }): TeamViews {
  const view = (id: TeamId, team: StoredTeam | null, fallback: string): TeamView => {
    const name = team?.name?.trim() || fallback;
    return {
      id,
      name,
      code: team?.short_code?.trim() || (team?.name ? shortCode(name) : fallback),
      jersey: team?.jersey_color?.trim() || null,
    };
  };
  return { team_a: view("team_a", match.team_a, "Team A"), team_b: view("team_b", match.team_b, "Team B") };
}

function shortCode(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.map((word) => word[0]).join("") : name;
  return letters.slice(0, 3).toUpperCase();
}
