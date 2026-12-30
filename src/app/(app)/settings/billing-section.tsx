import { RENEWING_TEXT } from "@/app/(app)/_lib/renewal";
import { Badge } from "@/components/ui";
import { extraMatch, formatPrice, type PaidPlanId, plans } from "@/config/plans";
import { isLiveStatus } from "@/lib/billing/constants";
import { BillingButton } from "@/lib/billing/redirect-button";
import type { SubscriptionRow } from "@/lib/contracts";
import type { CreditBalance } from "@/lib/credits/summary";
import { CheckoutNotice } from "./checkout-notice";
import type { CheckoutReturn } from "./checkout-return";
import { formatDate, plural } from "@/lib/format";

const countMatches = (count: number) => plural(count, "match", "matches");

type Subscription = Pick<
  SubscriptionRow,
  "plan" | "status" | "current_period_end" | "cancel_at_period_end"
>;

interface BillingSectionProps {
  subscription: Subscription | null;
  balance: CreditBalance;
  /** Nothing is left because the credits of a new billing period have not arrived yet. */
  renewing: boolean;
  /** Extra matches an upgrade would give now. Null when there is nothing to upgrade. */
  upgradeAdds: number | null;
  hasCustomer: boolean;
  checkout: CheckoutReturn | null;
  arrived: boolean;
}

export function BillingSection(props: BillingSectionProps) {
  const { balance, renewing, upgradeAdds, hasCustomer, checkout, arrived } = props;
  const subscription =
    props.subscription && isLiveStatus(props.subscription.status) ? props.subscription : null;
  const plan = plans[subscription?.plan ?? "free"];
  const otherPlan: PaidPlanId = subscription?.plan === "player" ? "plus" : "player";

  const canChange = subscription?.status === "active" && !subscription.cancel_at_period_end;

  return (
    <div>
      {checkout && <CheckoutNotice checkout={checkout} arrived={arrived} />}

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <h3 className="text-sm text-muted">Plan</h3>
          <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {plan.name}
            {subscription && (
              <span className="tnum text-sm font-normal text-muted">
                {formatPrice(plan.priceUsd)} per month
              </span>
            )}
            {subscription && <StatusBadge subscription={subscription} />}
          </p>
          <PlanNote subscription={subscription} />
        </div>
        <div className="grid content-start gap-1">
          <h3 className="text-sm text-muted">Available</h3>
          <p className="tnum text-lg font-semibold">{countMatches(balance.total)}</p>
          <BalanceNote balance={balance} renewing={renewing} />
        </div>
      </div>

      <div className="mt-6 flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-start">
        {subscription ? (
          <>
            {canChange && (
              <BillingButton action={otherPlan}>
                {otherPlan === "plus" ? "Upgrade" : "Switch"} to {plans[otherPlan].name}
              </BillingButton>
            )}
            <BillingButton action="portal" variant="secondary">
              Manage plan and payment
            </BillingButton>
          </>
        ) : (
          <>
            {([plans.player, plans.plus] as const).map((option) => (
              <BillingButton key={option.id} action={option.id as PaidPlanId}>
                {option.name}, {formatPrice(option.priceUsd)} per month
              </BillingButton>
            ))}
            {hasCustomer && (
              <BillingButton action="portal" variant="secondary">
                Invoices and payment methods
              </BillingButton>
            )}
          </>
        )}
        <BillingButton action="extra" variant="secondary">
          Buy {extraMatch.credits} extra match, {formatPrice(extraMatch.priceUsd)}
        </BillingButton>
      </div>
      {canChange && upgradeAdds !== null && (
        <p className="mt-3 text-sm text-muted">
          {upgradeAdds > 0
            ? `Upgrading now adds ${countMatches(upgradeAdds)} for the rest of this period, then you get ${plans.plus.creditsPerPeriod} a month.`
            : `This period is almost over, so upgrading now adds no matches until your plan renews.`}
        </p>
      )}
      <p className="mt-3 text-sm text-muted">
        {subscription
          ? "Changes, cancellation and payment details open on Stripe."
          : `${plans.player.name} includes ${countMatches(plans.player.creditsPerPeriod)} per month and ${plans.plus.name} includes ${plans.plus.creditsPerPeriod}. Payment opens on Stripe.`}
      </p>
    </div>
  );
}

function StatusBadge({ subscription }: { subscription: Subscription }) {
  if (subscription.status === "past_due" || subscription.status === "unpaid") {
    return <Badge tone="danger">Payment failed</Badge>;
  }
  if (subscription.status === "paused") return <Badge tone="warning">Paused</Badge>;
  if (subscription.cancel_at_period_end) return <Badge tone="warning">Canceled</Badge>;
  return null;
}

function PlanNote({ subscription }: { subscription: Subscription | null }) {
  let text = "No subscription.";
  if (subscription) {
    const end = subscription.current_period_end && formatDate(subscription.current_period_end);
    if (subscription.status === "past_due" || subscription.status === "unpaid") {
      text = "Your last payment did not go through. Update your payment method to keep your plan.";
    } else if (subscription.status === "paused") {
      text = "Your plan is paused. Open it to resume.";
    } else if (!end) {
      text = "";
    } else {
      text = subscription.cancel_at_period_end ? `Ends on ${end}.` : `Renews on ${end}.`;
    }
  }
  return text ? <p className="text-sm text-muted">{text}</p> : null;
}

function BalanceNote({ balance, renewing }: { balance: CreditBalance; renewing: boolean }) {
  const lines: string[] = [];
  if (balance.nextExpiry) {
    lines.push(`${countMatches(balance.nextExpiry.credits)} to use by ${formatDate(balance.nextExpiry.at)}.`);
  }
  if (balance.purchased > 0) lines.push(`${countMatches(balance.purchased)} with no expiry date.`);
  if (balance.trialAvailable) lines.push("Your free 10-minute analysis is still available.");
  if (renewing) lines.push(RENEWING_TEXT);
  if (lines.length === 0) lines.push("Choose a plan or buy one match to analyze your next video.");
  return (
    <ul className="grid gap-0.5 text-sm text-muted">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
