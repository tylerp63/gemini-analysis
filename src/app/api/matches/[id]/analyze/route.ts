import { type AnalyzeResponse, idParams } from "@/lib/contracts";
import {
  enforceRateLimit,
  json,
  parseParams,
  requireMutation,
  requireOnboarded,
  route,
} from "@/lib/http";
import { startAnalysis } from "@/lib/matches/analysis";

type Context = { params: Promise<{ id: string }> };
/** Leaves room for two tries at reaching the worker, and for the refund if both fail. */
export const maxDuration = 60;

export const POST = route<Context>("matches.analyze", async (request, context) => {
  const user = await requireMutation(request);
  const { id } = await parseParams(context, idParams);
  await enforceRateLimit("analyze", user.id);
  await requireOnboarded(user.id);
  return json<AnalyzeResponse>(await startAnalysis(user.id, id), { status: 202 });
});
