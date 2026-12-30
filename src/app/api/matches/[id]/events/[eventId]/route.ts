import {
  type EventDeleteResponse,
  type EventMutationResponse,
  eventParams,
  patchEventBody,
} from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { removeEvent, updateEvent } from "@/lib/matches/events";

type Context = { params: Promise<{ id: string; eventId: string }> };

export const PATCH = route<Context>("events.update", async (request, context) => {
  const user = await requireMutation(request);
  const { id, eventId } = await parseParams(context, eventParams);
  await enforceRateLimit("edit", user.id);
  const body = await readJson(request, patchEventBody);
  const match = await requireOwnedMatch(user.id, id);
  return json<EventMutationResponse>(await updateEvent(match, eventId, body));
});

export const DELETE = route<Context>("events.delete", async (request, context) => {
  const user = await requireMutation(request);
  const { id, eventId } = await parseParams(context, eventParams);
  await enforceRateLimit("edit", user.id);
  const match = await requireOwnedMatch(user.id, id);
  return json<EventDeleteResponse>(await removeEvent(match, eventId));
});
