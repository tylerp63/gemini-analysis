import { createMatchBody, type CreateMatchResponse } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  readJson,
  requireMutation,
  requireOnboarded,
  route,
} from "@/lib/http";
import { createMatch } from "@/lib/matches/manage";

export const POST = route("matches.create", async (request) => {
  const user = await requireMutation(request);
  await enforceRateLimit("createMatch", user.id);
  const body = await readJson(request, createMatchBody);
  await requireOnboarded(user.id);
  return json<CreateMatchResponse>(await createMatch(user.id, body), { status: 201 });
});
