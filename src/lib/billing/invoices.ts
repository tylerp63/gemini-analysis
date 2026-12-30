import "server-only";

import type Stripe from "stripe";
import { planCredits } from "@/config/plans";
import { idOf, planForPrice } from "./stripe";

interface PlanLine {
  credits: number;
  periodEnd: number;
  proration: boolean;
  /** A proration that gives money back for unused time on the previous plan. */
  isCredit: boolean;
}

function readLine(line: Stripe.InvoiceLineItem): PlanLine | null {
  const parent = line.parent?.subscription_item_details ?? line.parent?.invoice_item_details;
  if (!parent?.subscription) return null;
  const plan = planForPrice(idOf(line.pricing?.price_details?.price));
  if (!plan) return null;
  return {
    credits: planCredits(plan),
    periodEnd: line.period.end,
    proration: parent.proration,
    isCredit: line.amount < 0 || Boolean(parent.proration_details?.credited_items),
  };
}

export interface InvoiceCredits {
  amount: number;
  /** Unix seconds. */
  periodEnd: number;
  /** Set for a plan change: the full credits of the new plan, the most one period may hold. */
  periodCap: number | null;
}

/**
 * How many match credits a paid invoice is worth.
 *
 * A new period has a regular line for the plan and gives all of its credits. A change in the middle of a
 * period has only prorations: money back for the old plan and a charge for the new one. It gives the
 * difference in credits, and nothing for a downgrade. Lines for other prices are ignored.
 */
export function creditsForInvoice(lines: readonly Stripe.InvoiceLineItem[]): InvoiceCredits | null {
  const planLines = lines.map(readLine).filter((line) => line !== null);

  const regular = planLines
    .filter((line) => !line.proration)
    .sort((a, b) => b.periodEnd - a.periodEnd)[0];
  if (regular) return { amount: regular.credits, periodEnd: regular.periodEnd, periodCap: null };

  const charges = planLines.filter((line) => !line.isCredit);
  if (charges.length === 0) return null;
  const amount = planLines.reduce(
    (sum, line) => sum + (line.isCredit ? -line.credits : line.credits),
    0,
  );
  if (amount <= 0) return null;
  return {
    amount,
    periodEnd: Math.max(...charges.map((line) => line.periodEnd)),
    periodCap: Math.max(...charges.map((line) => line.credits)),
  };
}
