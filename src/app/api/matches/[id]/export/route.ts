import { idParams } from "@/lib/contracts";
import {
  ApiError,
  enforceRateLimit,
  parseParams,
  requireOwnedMatch,
  requireUser,
  route,
} from "@/lib/http";
import { eventsToCsv } from "@/lib/matches/csv";
import { fetchEvents } from "@/lib/matches/events";

type Context = { params: Promise<{ id: string }> };

export const GET = route<Context>("matches.export", async (_request, context) => {
  const user = await requireUser();
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("read", user.id);
  const match = await requireOwnedMatch(user.id, id);
  if (match.status !== "ready") {
    throw new ApiError("INVALID_STATE", "You can export this match once the analysis is ready.");
  }
  const csv = eventsToCsv(await fetchEvents(id), {
    team_a: match.team_a?.name || "Team A",
    team_b: match.team_b?.name || "Team B",
  });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="match-${match.match_date ?? id.slice(0, 8)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});
