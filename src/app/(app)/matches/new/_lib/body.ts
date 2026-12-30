import type { CreateMatchBody } from "@/lib/contracts";
import { youtubeWatchUrl } from "@/lib/contracts";
import type { Draft } from "./draft";

const text = (value: string) => value.trim() || null;

/**
 * The person's own team is always sent as team A, so "which team is mine" never depends on what the
 * analysis finds. The jersey color is how it recognizes the team.
 */
export function createBody(draft: Draft, rightsConfirmed: boolean): Record<string, unknown> {
  const body: Omit<CreateMatchBody, "rights_confirmed" | "window_end"> & {
    rights_confirmed: boolean;
    window_end: number | null;
  } = {
    source_type: draft.source?.type ?? "youtube",
    title: text(draft.title),
    match_date: text(draft.date),
    window_start: draft.start,
    window_end: draft.end,
    team_a_hint: { name: text(draft.myName), jersey_color: text(draft.myColor) },
    team_b_hint: { name: text(draft.theirName), jersey_color: text(draft.theirColor) },
    my_team: draft.playing ? "team_a" : null,
    my_player: draft.playing && draft.jersey ? `#${Number(draft.jersey)}` : null,
    rights_confirmed: rightsConfirmed,
    trial: draft.pay === "trial",
  };
  if (draft.source?.type === "youtube") body.youtube_url = youtubeWatchUrl(draft.source.videoId);
  return body;
}
