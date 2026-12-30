import { createHighlightBody, type HighlightResponse, idParams } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { createHighlight } from "@/lib/matches/highlights";

type Context = { params: Promise<{ id: string }> };
export const maxDuration = 60;

export const POST = route<Context>("highlights.create", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("highlight", user.id);
  const body = await readJson(request, createHighlightBody);
  const match = await requireOwnedMatch(user.id, id);
  return json<HighlightResponse>({ highlight: await createHighlight(match, body) }, { status: 202 });
});
