import {
  idParams,
  type OkResponse,
  startUploadBody,
  type StartUploadResponse,
} from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  readJson,
  requireMutation,
  requireOnboarded,
  requireOwnedMatch,
  route,
} from "@/lib/http";
import { abortUpload, startUpload } from "@/lib/matches/uploads";

type Context = { params: Promise<{ id: string }> };

export const POST = route<Context>("upload.start", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("upload", user.id);
  const body = await readJson(request, startUploadBody);
  await requireOnboarded(user.id);
  const match = await requireOwnedMatch(user.id, id);
  return json<StartUploadResponse>(await startUpload(match, body), { status: 201 });
});

export const DELETE = route<Context>("upload.abort", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("upload", user.id);
  await abortUpload(await requireOwnedMatch(user.id, id));
  return json<OkResponse>({ ok: true });
});
