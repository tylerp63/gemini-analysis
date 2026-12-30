import { createHash, timingSafeEqual } from "node:crypto";
import type { MaintenanceResponse } from "@/lib/contracts";
import { cronEnv } from "@/lib/env";
import { ApiError, json, route } from "@/lib/http";
import { runMaintenance } from "@/lib/matches/maintenance";

export const maxDuration = 300;

const hash = (text: string) => createHash("sha256").update(text).digest();

/** Answers 500 when any step failed, so that the scheduler shows it. The other steps still ran. */
export const GET = route("cron.maintenance", async (request) => {
  const given = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(hash(given), hash(`Bearer ${cronEnv().secret}`))) {
    throw new ApiError("UNAUTHENTICATED");
  }
  const { result, failures } = await runMaintenance();
  return json<MaintenanceResponse>(result, { status: failures > 0 ? 500 : 200 });
});
