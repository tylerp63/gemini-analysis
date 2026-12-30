import { idParams, type OkResponse } from "@/lib/contracts";
import { enforceRateLimit, json, parseParams, requireMutation, route } from "@/lib/http";
import { revokeShareLink } from "@/lib/matches/share";

type Context = { params: Promise<{ id: string }> };

export const DELETE = route<Context>("share.revoke", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("edit", user.id);
  await revokeShareLink(user.id, id);
  return json<OkResponse>({ ok: true });
});
