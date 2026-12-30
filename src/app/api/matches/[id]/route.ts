import { idParams, type MatchResponse, type OkResponse, patchMatchBody } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { deleteMatch, updateMatch } from "@/lib/matches/manage";

type Context = { params: Promise<{ id: string }> };
export const maxDuration = 60;

export const PATCH = route<Context>("matches.update", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("edit", user.id);
  const body = await readJson(request, patchMatchBody);
  const match = await requireOwnedMatch(user.id, id);
  return json<MatchResponse>({ match: await updateMatch(match, body) });
});

export const DELETE = route<Context>("matches.delete", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("edit", user.id);
  await deleteMatch(await requireOwnedMatch(user.id, id));
  return json<OkResponse>({ ok: true });
});
