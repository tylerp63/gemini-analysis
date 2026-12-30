import Link from "next/link";
import type { ReactNode } from "react";
import { extraMatch, formatPrice } from "@/config/plans";
import { BillingButton } from "@/lib/billing/redirect-button";

/** The way forward when there is nothing left to spend. */
export function BuyCredits({ children }: { children?: ReactNode }) {
  return (
    <div className="grid gap-3">
      {children}
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
        <BillingButton action={extraMatch.id} size="lg" signUpReturn="/matches/new">
          Buy one match, {formatPrice(extraMatch.priceUsd)}
        </BillingButton>
        <Link href="/pricing" className="py-3 text-sm font-medium underline underline-offset-4">
          Compare monthly plans
        </Link>
      </div>
    </div>
  );
}
