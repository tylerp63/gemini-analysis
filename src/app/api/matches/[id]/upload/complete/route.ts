import { completeUploadBody, type CompleteUploadResponse, idParams } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { finishUpload } from "@/lib/matches/uploads";

type Context = { params: Promise<{ id: string }> };
/** Joining many parts can take a while. */
export const maxDuration = 60;

export const POST = route<Context>("upload.complete", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("upload", user.id);
  // A 10 GB file has 640 parts, which is more than the default body limit allows for.
  const body = await readJson(request, completeUploadBody, { maxBytes: 512 * 1024 });
  const match = await requireOwnedMatch(user.id, id);
  return json<CompleteUploadResponse>(await finishUpload(match, body.parts));
});
