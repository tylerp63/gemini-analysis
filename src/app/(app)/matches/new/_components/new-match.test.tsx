import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActiveUpload, AnalysisState } from "@/app/(app)/_upload/provider";
import { NewMatch } from "./new-match";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const upload = vi.hoisted(() => ({ active: null as ActiveUpload | null, cancel: vi.fn(async () => undefined) }));
vi.mock("@/app/(app)/_upload/provider", () => ({ useUpload: () => upload }));

const uploaded = (analysis: AnalysisState, matchId = "old"): ActiveUpload => ({
  matchId,
  fileName: "final.mp4",
  upload: { phase: "done", loaded: 10, total: 10, bytesPerSecond: null, problem: null },
  analysis,
});
const refused = (code: "NO_CREDITS" | "TRIAL_USED") =>
  uploaded({ state: "failed", code, message: "Refused." });
const page = ({ credits = 0, renewing = false } = {}) => (
  <NewMatch userId="user" balance={{ credits, trialAvailable: false, renewing }} open={null} />
);
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const buy = () => screen.queryByRole("button", { name: /Buy one match/ });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  upload.active = null;
});

describe("after an upload", () => {
  it("opens the match when the upload finishes on this page", () => {
    upload.active = uploaded({ state: "starting" });
    const view = render(page());
    expect(router.push).not.toHaveBeenCalled();
    upload.active = uploaded({ state: "started" });
    view.rerender(page());
    expect(router.push).toHaveBeenCalledWith("/matches/old");
  });

  it("shows the form when the upload had finished before, and follows the next one", () => {
    upload.active = uploaded({ state: "started" });
    const view = render(page());
    expect(heading()).toBe("New match");
    expect(router.push).not.toHaveBeenCalled();
    upload.active = uploaded({ state: "waiting" }, "new");
    view.rerender(page());
    expect(heading()).not.toBe("New match");
  });
});

describe("an upload whose analysis was refused", () => {
  it("does not promise that paying starts a trial match, and lets it be discarded", () => {
    upload.active = refused("TRIAL_USED");
    render(page());
    expect(screen.getByText(/Discard this match, then add it again with a match credit/)).toBeTruthy();
    expect(screen.queryByText(/After paying/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard this match" }));
    expect(upload.cancel).toHaveBeenCalled();
  });

  it("offers to buy a credit when none are left", () => {
    upload.active = refused("NO_CREDITS");
    render(page());
    expect(screen.getByText(/After paying, open it from the matches list/)).toBeTruthy();
    expect(buy()).toBeTruthy();
  });

  it("asks to wait instead while the plan renews, then offers the analysis again", () => {
    upload.active = refused("NO_CREDITS");
    const view = render(page({ renewing: true }));
    expect(screen.getByText(/Your plan is renewing/)).toBeTruthy();
    expect(screen.queryByText(/paying/)).toBeNull();
    expect(buy()).toBeNull();
    view.rerender(page({ credits: 4 }));
    expect(screen.getByRole("button", { name: "Start the analysis" })).toBeTruthy();
  });
});

it.each([true, false])("a stored match without a credit, renewing: %s", (renewing) => {
  const open = { id: "m", title: "Final", sourceType: "youtube", ready: true, isTrial: false, windowSeconds: 60 } as const;
  render(<NewMatch userId="user" balance={{ credits: 0, trialAvailable: false, renewing }} open={open} />);
  expect(screen.queryByText(/Your plan is renewing/) !== null).toBe(renewing);
  expect(buy() !== null).toBe(!renewing);
});
