import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { upgradeCredits } from "@/lib/billing/constants";
import { summarizeGrants } from "@/lib/credits/summary";
import { BillingSection } from "./billing-section";
import { readCheckoutReturn } from "./checkout-return";
import { DeleteAccount } from "./delete-account";

const router = { refresh: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: async () => ({ error: null }) } }),
}));

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  router.refresh.mockReset();
  router.push.mockReset();
});
afterEach(() => vi.useRealTimers());

const balance = summarizeGrants(
  [
    { kind: "monthly", remaining: 1, expires_at: "2999-01-05T12:00:00Z", revoked_at: null },
    { kind: "purchase", remaining: 2, expires_at: null, revoked_at: null },
  ],
  false,
);
const subscription = {
  plan: "player" as const,
  status: "active",
  current_period_end: "2999-01-05T12:00:00Z",
  cancel_at_period_end: false,
};
const defaults = { subscription, balance, renewing: false, upgradeAdds: null, hasCustomer: true, checkout: null, arrived: true };

describe("BillingSection", () => {
  it("shows the plan, renewal date and credits", () => {
    render(<BillingSection {...defaults} />);
    expect(screen.getByText("Renews on Jan 5, 2999.")).toBeVisible();
    expect(screen.getByText("3 matches")).toBeVisible();
    expect(screen.getByText("1 match to use by Jan 5, 2999.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Upgrade to Player Plus" })).toBeVisible();
  });

  it("says what an upgrade adds at this moment", () => {
    const day = 86_400_000;
    const at = (daysLeft: number) =>
      upgradeCredits(new Date(0).toISOString(), new Date(30 * day).toISOString(), (30 - daysLeft) * day);
    expect([30, 15, 8, 4, 0, -1].map(at)).toEqual([3, 2, 1, 0, 0, 0]);
    const { rerender } = render(<BillingSection {...defaults} upgradeAdds={2} />);
    expect(screen.getByText(/adds 2 matches for the rest of this period, then you get 5 a month/)).toBeVisible();
    rerender(<BillingSection {...defaults} upgradeAdds={0} />);
    expect(screen.getByText(/adds no matches until your plan renews/)).toBeVisible();
  });

  it("asks to wait, not to buy, while the plan renews", () => {
    const empty = { ...defaults, balance: summarizeGrants([], false) };
    const { rerender } = render(<BillingSection {...empty} renewing />);
    expect(screen.getByText(/Your plan is renewing/)).toBeVisible();
    expect(screen.queryByText(/Choose a plan or buy one match/)).toBeNull();
    rerender(<BillingSection {...empty} />);
    expect(screen.getByText(/Choose a plan or buy one match/)).toBeVisible();
  });

  it("explains a cancellation, a failed payment and a finished plan", () => {
    const { rerender } = render(
      <BillingSection {...defaults} subscription={{ ...subscription, cancel_at_period_end: true }} />,
    );
    expect(screen.getByText("Ends on Jan 5, 2999.")).toBeVisible();
    rerender(<BillingSection {...defaults} subscription={{ ...subscription, status: "past_due" }} />);
    expect(screen.getByText("Payment failed")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Upgrade/ })).toBeNull();
    rerender(<BillingSection {...defaults} subscription={{ ...subscription, status: "canceled" }} />);
    expect(screen.getByText("No subscription.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Player, $19 per month" })).toBeVisible();
  });

  it("shows a server error next to the button and sends people who must finish signup there", async () => {
    fetchMock.mockResolvedValueOnce(
      reply(429, { error: { code: "RATE_LIMITED", message: "Too many requests." } }),
    );
    render(<BillingSection {...defaults} />);
    const button = screen.getByRole("button", { name: "Buy 1 extra match, $9" });
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests.");
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ item: "extra" });

    fetchMock.mockResolvedValueOnce(
      reply(403, { error: { code: "ONBOARDING_REQUIRED", message: "Confirm your age." } }),
    );
    await userEvent.click(button);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/welcome?next=%2Fsettings"));
  });

  it("waits for Stripe to confirm, then stops and says so", async () => {
    vi.useFakeTimers();
    const checkout = readCheckoutReturn({ checkout: "extra", session_id: "cs_1" });
    const { rerender } = render(<BillingSection {...defaults} checkout={checkout} arrived={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for Stripe");
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(router.refresh).toHaveBeenCalledTimes(15);
    expect(screen.getByRole("status")).toHaveTextContent("not confirmed yet");
    rerender(<BillingSection {...defaults} checkout={checkout} arrived />);
    expect(screen.getByRole("status")).toHaveTextContent("Your credits are ready");
    expect(screen.getByRole("link", { name: "Analyze a match" })).toHaveAttribute("href", "/matches/new");
  });
});

it("readCheckoutReturn accepts only known values", () => {
  expect(readCheckoutReturn({ checkout: "plus" })).toEqual({ kind: "paid", item: "plus", sessionId: null });
  expect(readCheckoutReturn({ checkout: "canceled" })).toEqual({ kind: "canceled" });
  expect(readCheckoutReturn({ billing: "portal" })).toEqual({ kind: "portal" });
  expect(readCheckoutReturn({ checkout: "success" })).toBeNull();
  expect(readCheckoutReturn({ checkout: ["plus", "extra"] })).toBeNull();
});

describe("DeleteAccount", () => {
  it("sends nothing until the phrase is typed, and says when the deletion did not finish", async () => {
    render(<DeleteAccount />);
    await userEvent.click(screen.getByRole("button", { name: "Delete account" }));
    const input = screen.getByRole("textbox", { name: "Type DELETE to confirm" });
    await userEvent.type(input, "delete{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Type DELETE");
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(reply(500, { error: { code: "INTERNAL", message: "Something." } }));
    await userEvent.clear(input);
    await userEvent.type(input, "DELETE{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("did not finish");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
