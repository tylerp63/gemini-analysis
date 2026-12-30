import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui";
import type { LastFocus } from "@/lib/volleyball";
import { Report, type ReportProps } from "./report";
import { sampleReport, sampleSetReport } from "./sample";
import type { ReportEvent } from "./types";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const MATCH_ID = "00000000-0000-4000-8000-000000000001";
const owner: ReportProps = {
  ...sampleSetReport,
  mode: "owner",
  match: { ...sampleSetReport.match, id: MATCH_ID },
  video: { type: "none", reason: "expired" },
  extras: { highlights: [], shareLinks: [], lastFocus: null },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const show = (props: ReportProps) => render(<Report {...props} />, { wrapper: ToastProvider });
/** The section without the video, whose status changes on its own. */
const text = () => document.querySelector("#report-panel > div:last-child")!.textContent!;
const button = (name: RegExp | string) => screen.getAllByRole("button", { name })[0]!;
const click = (name: RegExp | string) => fireEvent.click(button(name));

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("AdviceView", () => {
  it("opens first and gives the cost, the strength, the focus with a drill and the follow-up", () => {
    show(sampleSetReport);
    expect(screen.getByRole("tab", { name: "Advice" }).getAttribute("aria-selected")).toBe("true");
    expect(text()).toContain("A weak pass from you came up in 6 points your team lost.");
    expect(text()).toContain("so other plays mattered too");
    expect(text()).toContain("You ended 6 points with a kill.");
    expect(screen.getByRole("heading", { name: "Passing serves to your setter" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^Drill:/ })).toBeTruthy();
    expect(text()).toContain("Better than last time");
  });

  it("opens exactly the plays behind a claim and leads back", () => {
    show(sampleSetReport);
    click(/^Watch these 6 plays: Weak passes/);
    expect(window.location.search).toBe("?view=film");
    const heading = screen.getByRole("heading", { name: "Weak passes off the serve" });
    expect(document.activeElement).toBe(heading);
    expect(text()).toContain("6 plays");
    expect(screen.getAllByRole("button", { name: /^Edit #12 OH receive/ })).toHaveLength(6);
    click("Back to advice");
    expect(screen.getByRole("heading", { name: "What to take from this match" })).toBeTruthy();
  });

  it("changes the advice after “Not me”, and brings it back with either undo", async () => {
    show(sampleSetReport);
    const before = text();
    click(/^Not me/);
    await waitFor(() => expect(text()).toContain("came up in 5 points your team lost"));
    expect(text()).toContain("From 31 plays");
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(text()).toBe(before));

    click(/^Not me/);
    await waitFor(() => expect(text()).toContain("Checked or changed by you (1)"));
    fireEvent.click(screen.getByText(/^Checked or changed by you/));
    click(/^Undo: receive/);
    await waitFor(() => expect(text()).toBe(before));
  });

  it("moves the focus to the next play, and to the heading after the last", async () => {
    show(sampleSetReport);
    const second = screen.getAllByRole("button", { name: /^That was me/ })[1]!;
    click(/^That was me/);
    expect(document.activeElement).toBe(second);
    for (let left = 5; left > 0; left -= 1) {
      await waitFor(() => expect(screen.getAllByRole("button", { name: /^That was me/ })).toHaveLength(left));
      click(/^That was me/);
    }
    const done = await screen.findByRole("heading", { name: "All key plays checked" });
    expect(document.activeElement).toBe(done);
  });

  it("does not claim that plays were checked when an answer only took the pattern away", async () => {
    let kept = 0;
    const weak = new Set(["pass_1", "pass_0", "error"]);
    const events = sampleSetReport.events.map((event) =>
      event.player === "#12 OH" && event.action === "receive" && weak.has(event.result) && (kept += 1) > 3
        ? { ...event, player: "#6 OH" }
        : event,
    );
    show({ ...sampleSetReport, events });
    screen.getAllByRole("button", { name: /^Not me/ })[0]!.focus();
    click(/^Not me/);
    const heading = await screen.findByRole("heading", { name: "Nothing left to check" });
    expect(text()).not.toContain("All key plays checked");
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("does not point at numbers when the AI read none", () => {
    show({ ...sampleSetReport, events: sampleSetReport.events.map((event) => ({ ...event, player: null })) });
    expect(text()).toContain("It could not read any number on this team");
    click("See your team’s plays");
    expect(window.location.search).toBe("?view=film");
  });

  it("asks to check uncertain plays before it names a focus", async () => {
    const weak = new Set(["pass_1", "pass_0", "error"]);
    const unsure = (event: ReportEvent) =>
      event.player === "#12 OH" && event.team === "team_a" && (event.action === "receive" ? weak.has(event.result) : event.result === "error");
    // Five of the six weak passes go to a teammate's number, so that three uncertain ones are left.
    let kept = 0;
    const events = sampleSetReport.events.map((event) => {
      if (!unsure(event)) return event;
      if (event.action !== "receive" || (kept += 1) > 3) return { ...event, player: "#6 OH" };
      return { ...event, confidence: 0.3 };
    });
    show({ ...sampleSetReport, events });
    expect(text()).toContain("Maybe: weak passes off the serve");
    expect(text()).toContain("Check the plays first.");
    for (let left = 3; left > 0; left -= 1) {
      await waitFor(() => expect(screen.getAllByRole("button", { name: /^That was me/ })).toHaveLength(left));
      click(/^That was me/);
    }
    await waitFor(() => expect(screen.getByRole("heading", { name: "Passing serves to your setter" })).toBeTruthy());
  });

  it("asks for the team and number, saves them and shows the advice", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      json({ match: { ...owner.match, my_team: "team_a", my_player: "12" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    show({ ...owner, match: { ...owner.match, my_team: null, my_player: null } });
    click("Show my advice");
    expect(screen.getByText("Choose your team.")).toBeTruthy();
    expect(screen.getByText("Enter your jersey number.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: /Pacific Coast/ }));
    fireEvent.change(screen.getByLabelText("Your jersey number"), { target: { value: "12" } });
    click("Show my advice");
    await waitFor(() => expect(text()).toContain("Weak passes off the serve"));
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toEqual({ my_team: "team_a", my_player: "12" });
  });

  it("says when the number is not in the report and offers the ones that are", async () => {
    show({ ...sampleSetReport, match: { ...sampleSetReport.match, my_player: "#99" } });
    expect(screen.getByRole("heading", { name: "No plays found for #99" })).toBeTruthy();
    click("#12 OH");
    click("Show my advice");
    await waitFor(() => expect(text()).toContain("Weak passes off the serve"));
  });

  it("gives no advice from too few plays", () => {
    show({ ...sampleReport, match: { ...sampleReport.match, my_player: "#14" } });
    expect(screen.getByRole("heading", { name: "Not enough plays for advice yet" })).toBeTruthy();
    expect(text()).not.toMatch(/Drill|What worked/);
  });

  it("warns on simulated matches and still lists the plays when the video is gone", () => {
    show({ ...owner, match: { ...owner.match, is_simulated: true } });
    expect(text()).toContain("This is not about you.");
    click(/^See these 6 plays: Weak/);
    expect(screen.getByText("The video has been deleted")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Edit #12 OH receive/ })).toHaveLength(6);
  });

  it("tells when there is not enough to compare with the last match", () => {
    const lastFocus: LastFocus = {
      match_id: MATCH_ID, title: "Semifinal", date: "2026-12-01", skill: "serve",
      counts: { attempts: 5, trouble: 3, left_out: 0, left_out_trouble: 0 },
    };
    show({ ...owner, extras: { ...owner.extras!, lastFocus } });
    expect(text()).toContain("Not enough to tell yet");
    expect(screen.getByRole("link", { name: /Semifinal/ }).getAttribute("href")).toBe(`/matches/${MATCH_ID}`);
  });

  it("puts a play back when “Not me” cannot be saved", async () => {
    let answer!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    show(owner);
    click(/^Not me/);
    await waitFor(() => expect(text()).toContain("came up in 5 points"));
    await act(async () => answer(json({ error: { code: "INTERNAL", message: "It did not work." } }, 500)));
    await waitFor(() => expect(text()).toContain("came up in 6 points"));
  });

  it("undoes through the restore route and takes what the server returns", async () => {
    const first = sampleSetReport.events.find((event) => event.id === "sample-35")!;
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      url.endsWith("/restore")
        ? json({ events: [first] })
        : json({ event: { ...first, player: null, edited_at: "2026-12-02T00:00:00Z", original: { ...first } } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    show(owner);
    fireEvent.click(screen.getByRole("button", { name: /^Not me: receive, 1 pass at 00:50/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(text()).toContain("came up in 6 points"));
    expect(fetchMock.mock.calls.at(-1)![0]).toBe(`/api/matches/${MATCH_ID}/events/sample-35/restore`);
  });

  it("shows nothing about the owner on a shared page", () => {
    window.history.replaceState(null, "", "/?view=advice");
    show({ ...owner, mode: "shared", match: { ...owner.match, id: null, my_team: null, my_player: null }, extras: undefined });
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs[0]).toBe("Film");
    expect(tabs).not.toContain("Advice");
    expect(screen.getByRole("tab", { name: "Film" }).getAttribute("aria-selected")).toBe("true");
    expect(within(screen.getByRole("tabpanel")).queryByText(/Which player are you/)).toBeNull();
  });
});
