import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { localStorageClient } from "../../scripts/local";
import { admin, checkPage, expect, fillYouTubeMatch, signIn, test } from "./helpers";

const score = (page: Page) => page.getByRole("table", { name: /^Score/ });

/** The sample clip with an empty MP4 box added, so that it needs more than one part. */
async function bigVideo(): Promise<Buffer> {
  const clip = await readFile("public/sample/sample-match.mp4");
  const box = Buffer.alloc(18 * 1024 * 1024);
  box.writeUInt32BE(box.length, 0);
  box.write("free", 4, "latin1");
  return Buffer.concat([clip, box]);
}

async function storedKeys(prefix: string): Promise<string[]> {
  const page = await localStorageClient().send(
    new ListObjectsV2Command({ Bucket: process.env.R2_BUCKET, Prefix: prefix }),
  );
  return (page.Contents ?? []).map((object) => object.Key!);
}

test("a free analysis becomes a report that can be corrected, shared and unshared", async ({
  page,
  browser,
}) => {
  const user = await signIn(page);
  await expect(page.getByRole("link", { name: /match/i }).first()).toBeVisible();
  await checkPage(page);

  await fillYouTubeMatch(page);
  await checkPage(page);
  await page.getByRole("button", { name: "Analyze this match" }).click();
  await expect(page).toHaveURL(/\/matches\/[0-9a-f-]{36}$/);
  const address = page.url();
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(score(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Simulated result/)).toBeVisible();
  await checkPage(page);

  // The first section is the advice. The corrections here are made in the film room.
  await page.getByRole("tab", { name: "Film" }).click();
  await checkPage(page);

  // Turn the last point around: the other team's score goes up and this team's goes down.
  const before = await score(page).innerText();
  const edits = page.getByRole("button", { name: /^Edit / });
  if ((await edits.count()) === 0) await page.getByRole("button", { name: /^Show contacts in rally/ }).last().click();
  await edits.last().focus();
  await edits.last().press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Result").selectOption("error");
  await checkPage(page);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(score(page)).not.toHaveText(before);
  const saved = page.getByText("Checked by owner");
  await expect(saved.first()).toBeVisible();
  const after = await score(page).innerText();
  await page.reload();
  await expect.poll(() => score(page).innerText()).toBe(after);

  const csv = await page.request.get(`/api${new URL(address).pathname}/export`);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect((await csv.text()).split("\n").length).toBeGreaterThan(30);

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
  const link = await page.getByRole("dialog").getByLabel("Your link").inputValue();
  expect(link).toContain(`${process.env.NEXT_PUBLIC_APP_URL}/s/`);

  const visitor = await (await browser.newContext()).newPage();
  await visitor.context().route(/youtube|ytimg/, (route) => route.abort());
  const shared = await visitor.goto(link);
  expect(shared!.status()).toBe(200);
  expect(shared!.headers()["x-robots-tag"]).toContain("noindex");
  await expect.poll(() => score(visitor).innerText()).toBe(after);
  await expect(visitor.getByRole("button", { name: /^(Edit|Share|Details)/ })).toHaveCount(0);
  const html = await visitor.content();
  expect(html).not.toContain(user.email);
  expect(html).not.toContain(user.id);
  await checkPage(visitor);
  // A link to the report itself is worth nothing to a visitor.
  await visitor.goto(address);
  await expect(visitor).toHaveURL(/\/login/);

  await page.getByRole("dialog").getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("That link no longer works.")).toBeVisible();
  expect((await visitor.goto(link))!.status()).toBe(404);
  await visitor.context().close();

  await page.goto("/trends");
  await checkPage(page);
  await page.goto("/matches/new");
  await fillYouTubeMatch(page);
  await expect(page.getByRole("button", { name: "Buy one match, $9" })).toBeVisible();
});

test("another person's match cannot be opened, changed or deleted", async ({ page, browser }) => {
  const owner = await signIn(page);
  const created = await admin()
    .from("matches")
    .insert({ user_id: owner.id, source_type: "youtube", youtube_video_id: "dQw4w9WgXcQ", window_end: 600 })
    .select("id")
    .single();
  const id = created.data!.id;

  const context = await browser.newContext();
  const other = await context.newPage();
  await signIn(other);
  await other.goto(`/matches/${id}`);
  await expect(other.getByRole("heading", { level: 1 })).toContainText(/not found|could not find/i);
  const headers = { origin: process.env.NEXT_PUBLIC_APP_URL! };
  for (const [method, path, data] of [
    ["GET", `/api/matches/${id}/status`, undefined],
    ["GET", `/api/matches/${id}/export`, undefined],
    ["PATCH", `/api/matches/${id}`, { title: "Mine now" }],
    ["POST", `/api/matches/${id}/share`, { include_video: false }],
    ["DELETE", `/api/matches/${id}`, undefined],
  ] as const) {
    const response = await other.request.fetch(path, { method, headers, data });
    expect(response.status(), `${method} ${path}`).toBe(404);
  }
  await context.close();
  expect((await admin().from("matches").select("title").eq("id", id).single()).data).toEqual({ title: null });
});

test("an uploaded match gives video, highlight clips and a clean delete", async ({ page, browser }) => {
  const user = await signIn(page, { credits: 1, next: "/matches/new" });
  await page.locator('input[type="file"]').setInputFiles({
    name: "final.mp4",
    mimeType: "video/mp4",
    buffer: await bigVideo(),
  });
  await page.getByLabel("Your jersey color").fill("white");
  await page.getByRole("checkbox", { name: /I have the right/ }).check();
  await page.getByRole("button", { name: "Upload and analyze" }).click();
  await expect(page).toHaveURL(/\/matches\/[0-9a-f-]{36}$/, { timeout: 40_000 });
  await expect(score(page)).toBeVisible({ timeout: 30_000 });
  const matchId = page.url().split("/").pop()!;

  // The finished upload does not stand in the way of the next match.
  await page.getByRole("link", { name: "Matches", exact: true }).click();
  await page.getByRole("link", { name: "New match" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New match" })).toBeVisible();
  await page.goto(`/matches/${matchId}?view=film`);

  // The original goes away once the playback copy exists.
  await expect
    .poll(() => storedKeys(`users/${user.id}/`))
    .toEqual([`users/${user.id}/matches/${matchId}/playback.mp4`]);
  const video = page.locator("video");
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Next rally" }).click();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);

  await page.getByRole("tab", { name: "Highlights" }).click();
  await page.getByRole("button", { name: "Create video" }).click();
  const download = page.getByRole("button", { name: /^Download/ });
  await expect(download).toBeVisible({ timeout: 20_000 });
  await checkPage(page);
  const saving = page.waitForEvent("download");
  await download.click();
  expect((await saving).suggestedFilename()).toMatch(/^highlights-.*\.mp4$/);

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("dialog").getByRole("checkbox", { name: /Include the video/ }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
  const link = await page.getByRole("dialog").getByLabel("Your link").inputValue();
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(link);
  await expect
    .poll(() => visitor.locator("video").evaluate((element: HTMLVideoElement) => element.readyState))
    .toBeGreaterThan(0);
  await visitor.context().close();

  const deleted = await page.request.delete(`/api/matches/${matchId}`, {
    headers: { origin: process.env.NEXT_PUBLIC_APP_URL! },
  });
  expect(deleted.status()).toBe(200);
  expect(await storedKeys(`users/${user.id}/`)).toEqual([]);
  const balance = await admin().from("credit_grants").select("remaining").eq("user_id", user.id).single();
  expect(balance.data).toEqual({ remaining: 0 });
});
