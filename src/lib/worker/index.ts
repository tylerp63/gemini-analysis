import "server-only";

import { after } from "next/server";
import type { WorkerDispatch } from "@/lib/contracts";
import { workerEnv } from "@/lib/env";
import { appUrl } from "@/lib/env.public";
import { logError } from "@/lib/http";
import { runMockJob } from "./mock";
import { signedHeaders } from "./signature";

export * from "./signature";

export const callbackUrl = () => `${appUrl()}/api/worker/callback`;

const ATTEMPTS = 2;
const TIMEOUT_MS = 20_000;

/**
 * Hands a job to the worker. Throws when the worker did not accept it; the caller must then fail the job so the
 * credit goes back. A lost answer is retried, which is safe because the worker runs each job id once.
 */
export async function dispatchJob(dispatch: WorkerDispatch): Promise<void> {
  const { mode, url, sharedSecret } = workerEnv();
  if (mode === "mock") {
    after(async () => {
      try {
        await runMockJob(dispatch, sharedSecret);
      } catch (error) {
        logError("worker.mock", error, { job_id: dispatch.job_id });
      }
    });
    return;
  }

  const body = JSON.stringify(dispatch);
  let failure = "no answer";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url!, {
        method: "POST",
        body,
        headers: signedHeaders(sharedSecret, body),
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (response.ok) return;
      failure = `status ${response.status}`;
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      failure = error instanceof Error ? error.name : "network error";
    }
  }
  throw new Error(`The worker did not accept the job: ${failure}.`);
}
