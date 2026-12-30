import { idParams, uploadPartsBody, type UploadPartsResponse } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { signParts } from "@/lib/matches/uploads";

type Context = { params: Promise<{ id: string }> };

export const POST = route<Context>("upload.parts", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("upload", user.id);
  const body = await readJson(request, uploadPartsBody);
  const match = await requireOwnedMatch(user.id, id);
  return json<UploadPartsResponse>(await signParts(match, body.part_numbers));
});
