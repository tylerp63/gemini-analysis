import "server-only";

import Stripe from "stripe";
import { logError } from "@/lib/http";
import { deleteUserObjects } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { expireSessions, getCustomerId, listOpenSessions } from "./customers";
import { getStripe } from "./stripe";

/**
 * Deletes an account: billing first so nobody is charged again, then video files, then the user, whose rows
 * go with it. Each step can be repeated, so a failed deletion can be tried again from the start.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const customer = await getCustomerId(userId);
  if (customer) await deleteCustomer(userId, customer);

  await deleteUserObjects(userId);

  const { error } = await createAdminClient().auth.admin.deleteUser(userId);
  if (error && error.status !== 404) throw error;

  // Catches a file that finished uploading during the deletion.
  await deleteUserObjects(userId).catch((cause: unknown) =>
    logError("account.delete.sweep", cause, { user: userId }),
  );
}

async function deleteCustomer(userId: string, customer: string): Promise<void> {
  try {
    await expireSessions(await listOpenSessions(customer));
    // This also cancels every subscription at once. Stripe keeps its own payment records.
    await getStripe().customers.del(customer);
  } catch (error) {
    const gone =
      error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing";
    if (!gone) throw error;
  }

  // If a later step fails, the account must not look subscribed or point to a deleted customer.
  const admin = createAdminClient();
  const subscription = await admin.from("subscriptions").delete().eq("user_id", userId);
  if (subscription.error) throw subscription.error;
  const profile = await admin.from("profiles").update({ stripe_customer_id: null }).eq("id", userId);
  if (profile.error) throw profile.error;
}
