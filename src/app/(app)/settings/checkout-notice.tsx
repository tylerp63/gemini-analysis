"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { site } from "@/config/site";
import type { CheckoutReturn } from "./checkout-return";

const INTERVAL_MS = 2_000;
const MAX_TRIES = 15;
/** Changes made in the portal arrive a moment later and there is nothing to wait for by name. */
const PORTAL_TRIES = 3;

/** Shows the outcome of a purchase and refreshes the page until Stripe has confirmed it. */
export function CheckoutNotice({ checkout, arrived }: { checkout: CheckoutReturn; arrived: boolean }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);

  const limit =
    checkout.kind === "portal" ? PORTAL_TRIES : checkout.kind === "paid" && !arrived ? MAX_TRIES : 0;
  const waiting = tries < limit;

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      router.refresh();
      setTries((count) => count + 1);
    }, INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [waiting, tries, router]);

  if (checkout.kind === "portal") return null;

  let message = "Checkout was canceled. You were not charged.";
  if (checkout.kind === "paid") {
    if (arrived) message = "Payment received. Your credits are ready.";
    else if (waiting) message = "Waiting for Stripe to confirm your payment. This usually takes a few seconds.";
    else {
      message = `Your payment is not confirmed yet. Some payment methods take longer, and your credits appear here once it clears. If this looks wrong, write to ${site.supportEmail}.`;
    }
  }

  return (
    <p
      role="status"
      className="mb-5 flex items-start gap-2 rounded-md border border-line bg-surface px-4 py-3 text-sm"
    >
      {checkout.kind === "paid" && waiting && <Spinner />}
      <span>
        {message}
        {!waiting && (
          <>
            {" "}
            <Link href="/matches/new" className="font-medium underline underline-offset-4">
              {arrived && checkout.kind === "paid" ? "Analyze a match" : "Back to your match"}
            </Link>
          </>
        )}
      </span>
    </p>
  );
}
