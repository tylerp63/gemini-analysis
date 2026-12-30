import { startPortal } from "@/lib/billing/checkout";
import type { RedirectResponse } from "@/lib/contracts";
import { enforceRateLimit, json, requireMutation, route } from "@/lib/http";

export const POST = route("billing.portal", async (request) => {
  const user = await requireMutation(request);
  await enforceRateLimit("billing", user.id);
  return json<RedirectResponse>({ url: await startPortal(user.id) });
});
