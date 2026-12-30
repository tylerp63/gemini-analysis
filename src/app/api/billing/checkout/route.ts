import { startCheckout } from "@/lib/billing/checkout";
import { checkoutBody, type RedirectResponse } from "@/lib/contracts";
import { enforceRateLimit, json, readJson, requireMutation, requireOnboarded, route } from "@/lib/http";

export const POST = route("billing.checkout", async (request) => {
  const user = await requireMutation(request);
  await enforceRateLimit("billing", user.id);
  const { item } = await readJson(request, checkoutBody);
  await requireOnboarded(user.id);
  return json<RedirectResponse>({ url: await startCheckout(user, item) });
});
