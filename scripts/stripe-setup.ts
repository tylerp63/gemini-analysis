/**
 * Creates the Stripe test products, prices and Customer Portal settings, then prints the values to put in
 * .env.local. Run it again after changing src/config/plans.ts. Live keys are refused.
 *
 *   npm run stripe:setup
 *
 * It reads STRIPE_SECRET_KEY and NEXT_PUBLIC_APP_URL from the environment or .env.local.
 */
import { existsSync } from "node:fs";
import Stripe from "stripe";
import { WEBHOOK_EVENTS } from "../src/lib/billing/constants";
import { assertTestKey, setUpStripe } from "../src/lib/billing/setup";

const print = (line = "") => process.stdout.write(`${line}\n`);

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const key = process.env.STRIPE_SECRET_KEY;
  assertTestKey(key);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");

  const { prices, portalConfiguration, changes } = await setUpStripe(new Stripe(key), appUrl);

  for (const change of changes) print(change);
  print();
  print("Add these to .env.local and to the test deployment:");
  print(`STRIPE_PRICE_PLAYER=${prices.player}`);
  print(`STRIPE_PRICE_PLUS=${prices.plus}`);
  print(`STRIPE_PRICE_EXTRA=${prices.extra}`);
  print();
  print(`Portal configuration: ${portalConfiguration} (the app finds it by itself)`);
  print();
  print(`Send these webhook events to ${appUrl}/api/stripe/webhook:`);
  print(WEBHOOK_EVENTS.join(","));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Stripe setup failed.");
  process.exitCode = 1;
});
