import type { Page } from "@playwright/test";
import { computeMatchStats, sampleSet, sampleSetEvents } from "@/lib/volleyball";
import { admin, checkPage, expect, signIn, test } from "./helpers";

const panel = (page: Page) => page.getByRole("tabpanel");
const START = 100;

interface MatchOptions {
  date: string;
  player?: string | null;
  events?: typeof sampleSetEvents;
  /** Stats as an older version of the site stored them. */
  oldStats?: boolean;
  /** An uploaded match whose video is gone. */
  deleted?: boolean;
  simulated?: boolean;
}

/** A finished match, stored directly so that each test starts from known plays. */
async function addMatch(userId: string, options: MatchOptions): Promise<string> {
  const { date, player = "#12", events = sampleSetEvents, oldStats, deleted, simulated = false } = options;
  const db = admin();
  const rows = events.map(({ id: _id, edited_at: _e, deleted_at: _d, ...event }) => ({ ...event, t: event.t + START }));
  const stats = JSON.parse(JSON.stringify(computeMatchStats(events.map((event) => ({ ...event, t: event.t + START })))));
  if (oldStats) {
    delete stats.focus;
    stats.engine_version = 2;
  }
  const { data, error } = await db
    .from("matches")
    .insert({
      user_id: userId,
      title: `Match on ${date}`,
      match_date: date,
      status: "ready",
      is_simulated: simulated,
      window_start: START,
      window_end: START + 400,
      team_a: sampleSet.team_a,
      team_b: sampleSet.team_b,
      tactical_summary: sampleSet.tactical_summary,
      stats,
      my_team: player ? "team_a" : null,
      my_player: player,
      ...(deleted
        ? { source_type: "upload", video_deleted_at: "2026-12-02T00:00:00Z" }
        : { source_type: "youtube", youtube_video_id: "dQw4w9WgXcQ" }),
    })
    .select("id")
    .single();
  if (error) throw error;
  const added = await db.from("match_events").insert(rows.map((row) => ({ ...row, match_id: data.id, source: "ai" as const })));
  if (added.error) throw added.error;
  return data.id;
}

test("the sample gives advice, proof and a quick check without an account", async ({ page }) => {
  await page.goto("/sample");
  await expect(page.getByRole("tab", { name: "Advice" })).toHaveAttribute("aria-selected", "true");
  await expect(panel(page)).toContainText("came up in 6 points your team lost");
  await expect(panel(page)).toContainText("Better than last time");
  await expect(page.getByRole("heading", { name: /^Drill:/ })).toBeVisible();
  await checkPage(page);

  await page.getByRole("button", { name: /^Watch these 6 plays: Weak passes/ }).click();
  await expect(page.getByRole("heading", { name: "Weak passes off the serve" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(page.getByText("6 plays")).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Show all plays" }).press("Enter");
  await expect(page.getByRole("group", { name: "Filters" })).toBeFocused();
  await page.goBack();
  await page.getByRole("button", { name: /^Watch these 6 plays: Weak passes/ }).click();
  await page.getByRole("button", { name: "Back to advice" }).press("Enter");
  await expect(page.getByRole("heading", { name: "What to take from this match" })).toBeFocused();

  // With the keyboard only: reject the first play, then take that back.
  const reject = page.getByRole("button", { name: /^Not me/ });
  await reject.first().focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toContainText("came up in 5 points your team lost");
  await expect(page.getByRole("button", { name: /^That was me/ }).first()).toBeFocused();
  await checkPage(page);
  await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Quick check: was this you?" })).toBeFocused();
  await expect(panel(page)).toContainText("came up in 6 points your team lost");

  // A play that was really a good pass.
  await page.getByRole("button", { name: /^Fix/ }).first().click();
  await page.getByRole("dialog").getByLabel("Result").selectOption("pass_3");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).press("Enter");
  await expect(panel(page)).toContainText("came up in 5 points your team lost");
  await expect(page.getByRole("heading", { name: "Quick check: was this you?" })).toBeFocused();
  await page.getByText(/^Checked or changed by you/).click();
  await checkPage(page);
  await page.getByRole("button", { name: /^Undo: receive/ }).click();
  await expect(panel(page)).toContainText("came up in 6 points your team lost");

  await page.getByRole("button", { name: "Change player" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Which player are you?" })).toBeFocused();
  await page.getByRole("button", { name: "#7 OPP" }).click();
  await checkPage(page);
  await page.getByRole("button", { name: "Show my advice" }).press("Enter");
  await expect(panel(page)).toContainText("For #7 OPP");
  await expect(page.getByRole("heading", { name: "What to take from this match" })).toBeFocused();
  // The earlier match in the sample was not this player's.
  await expect(panel(page)).not.toContainText("Your last focus");
});

test("a player says who they are, checks plays and sees the follow-up in the next report", async ({ page, browser }) => {
  const user = await signIn(page);
  const first = await addMatch(user.id, { date: "2026-12-01", oldStats: true });
  const second = await addMatch(user.id, { date: "2026-12-08", player: null });

  await page.goto(`/matches/${second}`);
  await expect(page.getByRole("heading", { name: "Which player are you?" })).toBeVisible();
  await checkPage(page);
  await page.getByRole("radio", { name: /Pacific Coast/ }).check();
  await page.getByLabel("Your jersey number").fill("99");
  await page.getByRole("button", { name: "Show my advice" }).click();
  await expect(page.getByRole("heading", { name: "No plays found for 99" })).toBeFocused();
  await checkPage(page);
  await page.getByRole("button", { name: "#12 OH" }).click();
  await page.getByRole("button", { name: "Show my advice" }).click();
  await expect(panel(page)).toContainText("came up in 6 points your team lost");
  await expect(panel(page)).toContainText("Your last focus: passing serves to your setter");
  await expect(panel(page)).toContainText("About the same as last time");
  // Saving loads the page data again, which replaces the title for a moment.
  await page.waitForLoadState("networkidle");
  await checkPage(page);

  // Saved, and still there after a reload, with the way back.
  await page.getByRole("button", { name: /^Not me/ }).first().click();
  await expect(panel(page)).toContainText("came up in 5 points your team lost");
  await expect(page.getByText("Taken off your plays.")).toBeVisible();
  await page.reload();
  await expect(panel(page)).toContainText("came up in 5 points your team lost");
  await page.getByText("Checked or changed by you (1)").click();
  await page.getByRole("button", { name: /^Undo: receive/ }).click();
  await expect(page.getByText(/^Undone/)).toBeVisible();
  await page.reload();
  await expect(panel(page)).toContainText("came up in 6 points your team lost");
  await expect(page.getByText(/^Checked or changed by you/)).toHaveCount(0);

  await page.goto("/trends");
  const history = page.getByRole("region", { name: "What you worked on" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history).toContainText("About the same as last time");
  await expect(history.getByRole("link").first()).toHaveAttribute("href", `/matches/${second}`);
  await expect(history.getByRole("link").last()).toHaveAttribute("href", `/matches/${first}`);
  await checkPage(page);

  // A visitor with a link sees no advice and no hint of who the owner is.
  await page.goto(`/matches/${second}`);
  await page.getByRole("button", { name: /^That was me/ }).first().click();
  await expect(page.getByText("Marked as checked.")).toBeVisible();
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
  const link = await page.getByRole("dialog").getByLabel("Your link").inputValue();
  const visitor = await (await browser.newContext()).newPage();
  await visitor.context().route(/youtube|ytimg/, (route) => route.abort());
  await visitor.goto(`${link}?view=advice`);
  await expect(visitor.getByRole("tab").first()).toHaveText("Film");
  await expect(visitor.getByRole("tab", { name: "Advice" })).toHaveCount(0);
  await expect(visitor.getByRole("tab", { name: "Film" })).toHaveAttribute("aria-selected", "true");
  const html = await visitor.content();
  expect(html).not.toMatch(/edited_at|last_?focus|Checked by owner|Which player are you/i);
  expect(html).not.toContain(user.id);
  await visitor.context().close();
});

test("too few plays, a simulated match and a deleted video are said plainly", async ({ page }) => {
  const user = await signIn(page);
  const short = await addMatch(user.id, { date: "2026-12-01", events: sampleSetEvents.slice(0, 20) });
  await page.goto(`/matches/${short}`);
  await expect(page.getByRole("heading", { name: "Not enough plays for advice yet" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Drill/ })).toHaveCount(0);
  await checkPage(page);

  const gone = await addMatch(user.id, { date: "2026-12-05", deleted: true, simulated: true });
  await page.goto(`/matches/${gone}`);
  await expect(panel(page)).toContainText("This is not about you.");
  await checkPage(page);
  await page.getByRole("button", { name: /^See these 6 plays: Weak passes/ }).click();
  await expect(page.getByText("The video has been deleted")).toBeVisible();
  await expect(page.getByText("6 plays")).toBeVisible();
  await checkPage(page);
});
