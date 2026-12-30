import type { HealthResponse } from "@/lib/contracts";
import { cronEnv, emailEnv, r2Env, stripeEnv, supabaseAdminEnv, workerEnv } from "@/lib/env";
import { json, logError, route } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Check = HealthResponse["checks"][string];

function configured(read: () => unknown): Check {
  try {
    return read() === null ? "not_configured" : "ok";
  } catch {
    return "not_configured";
  }
}

async function database(): Promise<Check> {
  if (configured(supabaseAdminEnv) !== "ok") return "not_configured";
  try {
    const { error } = await createAdminClient()
      .from("profiles")
      .select("id")
      .limit(1)
      .retry(false)
      .abortSignal(AbortSignal.timeout(5000));
    if (!error) return "ok";
    logError("health.database", error);
  } catch (error) {
    logError("health.database", error);
  }
  return "error";
}

/** Says which services are set up. Never which variable is missing, and never a value. Email is optional. */
export const GET = route("health", async () => {
  const required = {
    database: await database(),
    storage: configured(r2Env),
    worker: configured(workerEnv),
    billing: configured(stripeEnv),
    cron: configured(cronEnv),
  };
  const healthy = Object.values(required).every((check) => check === "ok");
  return json<HealthResponse>(
    {
      status: healthy ? "ok" : "degraded",
      checks: { ...required, email: configured(emailEnv) },
    },
    { status: required.database === "ok" ? 200 : 503 },
  );
});
