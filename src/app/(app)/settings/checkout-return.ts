import { CHECKOUT_ITEMS, type CheckoutItem } from "@/config/plans";

/** What the address says after coming back from Stripe. It only chooses a message; it grants nothing. */
export type CheckoutReturn =
  | { kind: "paid"; item: CheckoutItem; sessionId: string | null }
  | { kind: "canceled" }
  | { kind: "portal" };

export function readCheckoutReturn(
  params: Record<string, string | string[] | undefined>,
): CheckoutReturn | null {
  if (params.billing === "portal") return { kind: "portal" };
  if (params.checkout === "canceled") return { kind: "canceled" };
  const item = CHECKOUT_ITEMS.find((value) => value === params.checkout);
  if (!item) return null;
  return {
    kind: "paid",
    item,
    sessionId: typeof params.session_id === "string" ? params.session_id : null,
  };
}
