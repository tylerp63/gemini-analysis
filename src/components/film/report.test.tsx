import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui";
import { MatchStatusView } from "./match-status";
import { Report, type ReportProps } from "./report";
import { sampleReport } from "./sample";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const MATCH_ID = "00000000-0000-4000-8000-000000000001";
const ownerReport: ReportProps = {
  ...sampleReport,
  mode: "owner",
  match: { ...sampleReport.match, id: MATCH_ID },
  video: { type: "none", reason: "expired" },
  videoDeletedAt: "2026-12-01T00:00:00Z",
  extras: { highlights: [], shareLinks: [] },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const failure = () => json({ error: { code: "INTERNAL", message: "It did not work." } }, 500);
const show = (report: ReactElement) => render(report, { wrapper: ToastProvider });
const score = () => screen.getAllByRole("table")[0]!.textContent;

/** Opens the first rally and its last contact, the kill that made it 0–1. */
function openLastContact() {
  if (!screen.queryAllByRole("button", { name: /^Edit/ }).length) {
    fireEvent.click(screen.getAllByRole("button", { name: /#15 MB/ })[0]!);
  }
  const edits = screen.getAllByRole("button", { name: /^Edit/ });
  fireEvent.click(edits.at(-1)!);
  return within(screen.getByRole("dialog"));
}

// These tests are about the film room. Advice, which opens first, has its own in advice-view.test.tsx.
beforeEach(() => window.history.replaceState(null, "", "/?view=film"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("Report", () => {
  it("counts the score again after a correction in the sample, without a server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    show(<Report {...sampleReport} />);
    expect(score()).toMatch(/Pacific Coast VC5.*Sierra Ridge VC3/);

    const dialog = openLastContact();
    fireEvent.change(dialog.getByLabelText("Result"), { target: { value: "error" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(score()).toMatch(/Pacific Coast VC6.*Sierra Ridge VC2/));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("shows a correction at once and takes it back when saving fails", async () => {
    let answer!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    show(<Report {...ownerReport} />);

    const dialog = openLastContact();
    fireEvent.change(dialog.getByLabelText("Result"), { target: { value: "error" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(score()).toMatch(/Pacific Coast VC6.*Sierra Ridge VC2/));

    await act(async () => answer(failure()));
    await waitFor(() => expect(score()).toMatch(/Pacific Coast VC5.*Sierra Ridge VC3/));
    expect(await screen.findByText(/It did not work\./)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("loads the page again once the last waiting correction is saved, so Back shows it", async () => {
    const answers: ((response: Response) => void)[] = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve))));
    show(<Report {...ownerReport} />);
    for (const player of ["#1", "#2"]) {
      const dialog = openLastContact();
      fireEvent.change(dialog.getByLabelText(/^Player/), { target: { value: player } });
      fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    }
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => answers[0]!(json({ event: { ...sampleReport.events[3]!, player: "#1" } })));
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(router.refresh).not.toHaveBeenCalled();
    await act(async () => answers[1]!(json({ event: { ...sampleReport.events[3]!, player: "#2" } })));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  });

  it("loads the page again after the details change", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ match: { ...ownerReport.match, title: "Final" } })));
    show(<Report {...ownerReport} />);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Final" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  });

  it("proposes a free rally number for a rally the AI missed", async () => {
    // A long gap between rallies 1 and 2. The next rally is number 2 already.
    const events = sampleReport.events.map((event) => (event.rally_number > 1 ? { ...event, t: event.t + 60 } : event));
    show(<Report {...sampleReport} match={{ ...sampleReport.match, window_end: 200 }} events={events} />);
    fireEvent.click(screen.getByRole("button", { name: "Next rally" }));
    fireEvent.click(screen.getByRole("button", { name: "Add contact" }));
    const dialog = within(screen.getByRole("dialog"));
    expect((dialog.getByLabelText("Action") as HTMLSelectElement).value).toBe("serve");
    expect((dialog.getByLabelText("Rally") as HTMLInputElement).value).toBe("9");
  });

  it("gives a rally that was missed at the start its own number", () => {
    const events = sampleReport.events.map((event) => ({ ...event, t: event.t + 60 }));
    show(<Report {...sampleReport} match={{ ...sampleReport.match, window_end: 200 }} events={events} />);
    fireEvent.click(screen.getByRole("button", { name: "Add contact" }));
    const dialog = within(screen.getByRole("dialog"));
    expect((dialog.getByLabelText("Action") as HTMLSelectElement).value).toBe("serve");
    expect((dialog.getByLabelText("Rally") as HTMLInputElement).value).toBe("9");
  });

  it("finds low-confidence contacts and clears them once checked", async () => {
    const events = sampleReport.events.map((event, index) => (index === 1 ? { ...event, confidence: 0.4 } : event));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ event: { ...events[1]!, edited_at: "2026-12-02T00:00:00Z" } })),
    );
    show(<Report {...ownerReport} events={events} />);

    fireEvent.click(screen.getByRole("button", { name: /1 uncertain contact to check/ }));
    expect(screen.getByText(/AI was 40% sure/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /correct/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /All checked/ })).toBeTruthy());
  });

  it("keeps the report usable when the video was deleted", () => {
    show(<Report {...ownerReport} />);
    expect(screen.getByText("The video has been deleted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
  });

  it("labels simulated results", () => {
    show(<Report {...ownerReport} match={{ ...ownerReport.match, is_simulated: true }} />);
    expect(screen.getByText(/Simulated result/)).toBeTruthy();
  });

  it("gives viewers of a shared link nothing to edit or share", () => {
    show(<Report {...ownerReport} mode="shared" match={{ ...ownerReport.match, id: null }} />);
    expect(screen.queryByRole("button", { name: /Share|Details|Edit|Add contact/ })).toBeNull();
  });

  it("moves between sections with the arrow keys and keeps the section in the address", () => {
    show(<Report {...sampleReport} />);
    const film = screen.getByRole("tab", { name: "Film" });
    fireEvent.keyDown(film, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Stats" }).getAttribute("aria-selected")).toBe("true");
    expect(window.location.search).toBe("?view=stats");
    expect(screen.getByRole("heading", { name: "Team comparison" })).toBeTruthy();
  });

  it("creates a share link without the video by default and turns links off", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? json({ ok: true })
        : json({ id: "link-2", url: "https://example.com/s/token", include_video: false }),
    );
    vi.stubGlobal("fetch", fetchMock);
    show(<Report {...ownerReport} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(dialog.getByDisplayValue("https://example.com/s/token")).toBeTruthy());
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toEqual({ include_video: false });

    fireEvent.click(dialog.getByRole("button", { name: /Turn off/ }));
    await waitFor(() => expect(dialog.queryByDisplayValue("https://example.com/s/token")).toBeNull());
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/share/link-2");
    expect(await screen.findByText("That link no longer works.")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("says that an open page can still play the video after its link is turned off", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: true })));
    const link = {
      id: "link-3", match_id: MATCH_ID, user_id: "", include_video: true, revoked_at: null,
      created_at: "2026-12-01T00:00:00Z",
    };
    show(<Report {...ownerReport} extras={{ highlights: [], shareLinks: [link] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText(/already open can play the video for up to 60 minutes/)).toBeTruthy();
  });
});

describe("MatchStatusView", () => {
  const job = { id: "job", kind: "analysis", status: "running", stage: "tagging", progress: 42, error: null } as const;

  it("polls and opens the report when it is ready", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ match_id: MATCH_ID, status: "ready", is_simulated: false, job: null, highlights: [] })),
    );
    render(<MatchStatusView matchId={MATCH_ID} title="A vs. B" status="processing" job={job} simulated={false} sourceAvailable />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("42");
    await act(() => vi.advanceTimersByTimeAsync(4100));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("offers a retry only when the same video can work", async () => {
    const failed = (code: "AI_UNAVAILABLE" | "NOT_VOLLEYBALL") => (
      <MatchStatusView
        matchId={MATCH_ID}
        title="A vs. B"
        status="failed"
        job={{ ...job, status: "failed", error: { code, message: "Reason from the server." } }}
        simulated={false}
        sourceAvailable
      />
    );
    const view = render(failed("NOT_VOLLEYBALL"));
    expect(screen.getByText("Reason from the server.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    view.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { code: "NO_CREDITS", message: "No credits left." } }, 402)));
    render(failed("AI_UNAVAILABLE"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("No credits left."));
    expect(screen.getByRole("link", { name: /extra matches/ })).toBeTruthy();
  });

  it("asks for a new upload when the file is gone, known at once or only after trying", async () => {
    const stale = { ...job, status: "failed", error: { code: "STALE", message: "Try again." } } as const;
    const status = (sourceAvailable: boolean) => (
      <MatchStatusView
        matchId={MATCH_ID}
        title="A vs. B"
        status="failed"
        job={stale}
        simulated={false}
        sourceAvailable={sourceAvailable}
      />
    );
    const expectNewUpload = () => {
      expect(screen.getByText(/uploaded file is no longer stored/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(screen.getByRole("link", { name: "Use another video" }).getAttribute("href")).toBe("/matches/new");
    };
    const view = render(status(false));
    expectNewUpload();
    view.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { code: "UPLOAD_INCOMPLETE", message: "Gone." } }, 422)));
    render(status(true));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(expectNewUpload);
  });
});
