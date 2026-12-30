import { type EventRestoreResponse, eventParams } from "@/lib/contracts";
import { enforceRateLimit, json, parseParams, requireMutation, requireOwnedMatch, route } from "@/lib/http";
import { restoreEvent } from "@/lib/matches/events";

type Context = { params: Promise<{ id: string; eventId: string }> };

export const POST = route<Context>("events.restore", async (request, context) => {
  const user = await requireMutation(request);
  const { id, eventId } = await parseParams(context, eventParams);
  await enforceRateLimit("edit", user.id);
  const match = await requireOwnedMatch(user.id, id);
  return json<EventRestoreResponse>(await restoreEvent(match, eventId));
});
