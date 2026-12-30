import { createShareBody, type CreateShareResponse, idParams } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { createShareLink } from "@/lib/matches/share";

type Context = { params: Promise<{ id: string }> };

export const POST = route<Context>("share.create", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("share", user.id);
  const body = await readJson(request, createShareBody);
  const match = await requireOwnedMatch(user.id, id);
  return json<CreateShareResponse>(await createShareLink(match, body.include_video), { status: 201 });
});
