import { idParams, type MatchStatusResponse } from "@/lib/contracts";
import { enforceRateLimit, json, parseParams, requireUser, route } from "@/lib/http";
import { getMatchStatus } from "@/lib/matches/manage";

type Context = { params: Promise<{ id: string }> };

export const GET = route<Context>("matches.status", async (_request, context) => {
  const user = await requireUser();
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("read", user.id);
  return json<MatchStatusResponse>(await getMatchStatus(user.id, id));
});
