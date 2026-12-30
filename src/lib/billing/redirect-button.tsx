"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import type { CheckoutItem } from "@/config/plans";
import { errorMessage, RequestError, request } from "@/lib/api-client";
import type { RedirectResponse } from "@/lib/contracts";

interface BillingButtonProps {
  /** What to buy, or "portal" to open the billing portal. */
  action: CheckoutItem | "portal";
  /** Where to come back to after signing up, for pages that signed-out visitors can see. */
  signUpReturn?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
}

/** Asks the server for a Stripe page and goes there. */
export function BillingButton({
  action,
  signUpReturn = "/settings",
  variant,
  size,
  className,
  children,
}: BillingButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The back button can restore this page from memory with the spinner still running.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setLoading(false);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  async function open() {
    setLoading(true);
    setError(null);
    try {
      const { url } = await (action === "portal"
        ? request<RedirectResponse>("POST", "/api/billing/portal", {})
        : request<RedirectResponse>("POST", "/api/billing/checkout", { item: action }));
      window.location.assign(url);
      return;
    } catch (problem) {
      const code = problem instanceof RequestError ? problem.code : null;
      const page =
        code === "UNAUTHENTICATED" ? "/signup" : code === "ONBOARDING_REQUIRED" ? "/welcome" : null;
      if (page) {
        router.push(`${page}?next=${encodeURIComponent(signUpReturn)}`);
        return;
      }
      setError(errorMessage(problem));
    }
    setLoading(false);
  }

  return (
    <div className={cn("grid gap-2", className)}>
      <Button variant={variant} size={size} loading={loading} onClick={open}>
        {children}
      </Button>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
