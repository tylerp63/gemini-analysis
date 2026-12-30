import { deleteAccount } from "@/lib/billing/account";
import { deleteAccountBody, type OkResponse } from "@/lib/contracts";
import { enforceRateLimit, json, logError, readJson, requireMutation, route } from "@/lib/http";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export const POST = route("account.delete", async (request) => {
  const user = await requireMutation(request);
  await enforceRateLimit("account", user.id);
  await readJson(request, deleteAccountBody);
  await deleteAccount(user.id);

  // Clears the session cookies. The account is already gone, so a failure here is not the user's problem.
  try {
    await (await createClient()).auth.signOut({ scope: "local" });
  } catch (error) {
    logError("account.delete.sign_out", error);
  }
  return json<OkResponse>({ ok: true });
});
