import { idParams, type SignedUrlResponse } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  requireOwnedMatch,
  requireUser,
  route,
} from "@/lib/http";
import { getVideoUrl } from "@/lib/matches/manage";

type Context = { params: Promise<{ id: string }> };

export const GET = route<Context>("matches.video", async (_request, context) => {
  const user = await requireUser();
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("read", user.id);
  return json<SignedUrlResponse>(await getVideoUrl(await requireOwnedMatch(user.id, id)));
});
