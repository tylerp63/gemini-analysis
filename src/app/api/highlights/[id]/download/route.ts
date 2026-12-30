import { idParams, type SignedUrlResponse } from "@/lib/contracts";
import { enforceRateLimit, json, parseParams, requireUser, route } from "@/lib/http";
import { getHighlightUrl } from "@/lib/matches/highlights";

type Context = { params: Promise<{ id: string }> };

export const GET = route<Context>("highlights.download", async (_request, context) => {
  const user = await requireUser();
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("read", user.id);
  return json<SignedUrlResponse>(await getHighlightUrl(user.id, id));
});
