import { createEventBody, type EventMutationResponse, idParams } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { createEvent } from "@/lib/matches/events";

type Context = { params: Promise<{ id: string }> };

export const POST = route<Context>("events.create", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("edit", user.id);
  const body = await readJson(request, createEventBody);
  const match = await requireOwnedMatch(user.id, id);
  return json<EventMutationResponse>(await createEvent(match, body), { status: 201 });
});
