import "server-only";

import type Stripe from "stripe";
import { planCredits } from "@/config/plans";
import { idOf, planForPrice } from "./stripe";

interface PlanLine {
  credits: number;
  /** The part of a monthly period this line covers, from 0 to 1. */
  share: number;
  periodEnd: number;
  proration: boolean;
  /** A proration that gives money back for unused time on the previous plan. */
  isCredit: boolean;
}

/** Whether an invoice has anything to do with our plans. */
export const hasPlanLine = (lines: readonly Stripe.InvoiceLineItem[]): boolean =>
  lines.some((line) => readLine(line, null) !== null);

/** A billing period in Unix seconds. */
export interface BillingPeriod {
  start: number;
  end: number;
}

/** How much of the monthly period with the same end the line covers. */
function shareOfPeriod({ start, end }: BillingPeriod, current: BillingPeriod | null): number {
  if (current?.end === end) return Math.min(1, (end - start) / (end - current.start));
  // The subscription has moved on. Plans renew monthly, so the period started one month before it ended.
  const month = new Date(end * 1000);
  const day = month.getUTCDate();
  month.setUTCMonth(month.getUTCMonth() - 1);
  // The month before is shorter: use its last day.
  if (month.getUTCDate() !== day) month.setUTCDate(0);
  return Math.min(1, (end - start) / (end - month.getTime() / 1000));
}

function readLine(line: Stripe.InvoiceLineItem, current: BillingPeriod | null): PlanLine | null {
  const parent = line.parent?.subscription_item_details ?? line.parent?.invoice_item_details;
  if (!parent?.subscription) return null;
  const plan = planForPrice(idOf(line.pricing?.price_details?.price));
  if (!plan) return null;
  return {
    credits: planCredits(plan),
    share: shareOfPeriod(line.period, current),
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
 * period has only prorations: money back for the old plan and a charge for the new one, both for the time that
 * is left. It gives the difference in credits for that share of the period, rounded to whole credits, so a late
 * upgrade that costs little adds little. A downgrade gives nothing. Lines for other prices are ignored.
 * `current` is the subscription's period, which gives the exact length of a period that is still running.
 */
export function creditsForInvoice(
  lines: readonly Stripe.InvoiceLineItem[],
  current: BillingPeriod | null,
): InvoiceCredits | null {
  const planLines = lines.map((line) => readLine(line, current)).filter((line) => line !== null);

  const regular = planLines
    .filter((line) => !line.proration)
    .sort((a, b) => b.periodEnd - a.periodEnd)[0];
  if (regular) return { amount: regular.credits, periodEnd: regular.periodEnd, periodCap: null };

  const charges = planLines.filter((line) => !line.isCredit);
  if (charges.length === 0) return null;
  const amount = Math.round(
    planLines.reduce((sum, line) => sum + (line.isCredit ? -1 : 1) * line.credits * line.share, 0),
  );
  if (amount <= 0) return null;
  return {
    amount,
    periodEnd: Math.max(...charges.map((line) => line.periodEnd)),
    periodCap: Math.max(...charges.map((line) => line.credits)),
  };
}
