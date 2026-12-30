import { type CallbackResponse, callbackSchema, WORKER_CALLBACK_MAX_BYTES } from "@/lib/contracts";
import { workerEnv } from "@/lib/env";
import { ApiError, json, readBody, route } from "@/lib/http";
import { applyCallback } from "@/lib/matches/callback";
import { verifySignature } from "@/lib/worker/signature";

export const maxDuration = 60;

/**
 * Reports from the worker. The signature is the only authentication, so it is checked before the body is
 * parsed. A 5xx answer means "send it again"; repeats are harmless.
 */
export const POST = route("worker.callback", async (request) => {
  const { sharedSecret } = workerEnv();
  const body = await readBody(request, WORKER_CALLBACK_MAX_BYTES);
  if (!verifySignature(sharedSecret, request.headers, body)) throw new ApiError("INVALID_SIGNATURE");
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new ApiError("BAD_REQUEST", "That was not valid JSON.");
  }
  const callback = callbackSchema.safeParse(value);
  if (!callback.success) throw new ApiError("VALIDATION_FAILED");
  return json<CallbackResponse>({ ok: true, applied: await applyCallback(callback.data) });
});
