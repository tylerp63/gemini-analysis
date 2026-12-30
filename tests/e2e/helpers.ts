import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database";
import { site } from "@/config/site";

const MAILBOX = "http://127.0.0.1:54324";

/** Fails a test on page errors and on anything the Content Security Policy blocked. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (/Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text());
      });
      page.on("pageerror", (error) => problems.push(error.message));
      // Tests must not depend on YouTube. The app shows its own message when the player cannot load.
      await page.context().route(/youtube(-nocookie)?\.com|ytimg\.com/, (route) => route.abort());
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** The secret-key client, for test setup and for checking what was stored. */
export const admin = () =>
  createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  });

export const newEmail = () => `e2e-${randomUUID()}@example.test`;

/** Ids of the messages sent to an address by the local auth server. */
async function messageIds(email: string): Promise<string[]> {
  const response = await fetch(`${MAILBOX}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
  const { messages } = (await response.json()) as { messages: { ID: string }[] };
  return messages.map((message) => message.ID);
}

export const mailCount = async (email: string) => (await messageIds(email)).length;

export async function readMail(email: string): Promise<{ code: string; link: string }> {
  await expect.poll(() => mailCount(email), { message: "an email arrives" }).toBeGreaterThan(0);
  const [id] = await messageIds(email);
  const { HTML } = (await (await fetch(`${MAILBOX}/api/v1/message/${id}`)).json()) as { HTML: string };
  const code = /<strong>(\d+)<\/strong>/.exec(HTML)?.[1];
  const link = /href="([^"]+)"/.exec(HTML)?.[1]?.replaceAll("&amp;", "&");
  if (!code || !link) throw new Error("The email has no code or link.");
  return { code, link };
}

export interface TestUser {
  id: string;
  email: string;
}

/** Makes an account that has finished signing up, then signs in through a real email link. */
export async function signIn(page: Page, options: { credits?: number; next?: string } = {}): Promise<TestUser> {
  const db = admin();
  const email = newEmail();
  const created = await db.auth.admin.createUser({ email, email_confirm: true });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  const now = new Date().toISOString();
  const onboarded = await db
    .from("profiles")
    .update({ age_confirmed_at: now, terms_accepted_at: now, terms_version: site.termsVersion })
    .eq("id", id);
  if (onboarded.error) throw onboarded.error;
  if (options.credits) {
    const granted = await db.rpc("grant_credits", {
      p_user: id,
      p_kind: "purchase",
      p_amount: options.credits,
      p_expires: null,
      p_source_ref: `e2e:${id}`,
    });
    if (granted.error) throw granted.error;
  }
  const link = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw link.error;
  const next = options.next ?? "/matches";
  const query = new URLSearchParams({ next, token_hash: link.data.properties.hashed_token, type: "email" });
  await page.goto(`/auth/callback?${query}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((url) => url.pathname === new URL(next, "http://x").pathname);
  return { id, email };
}

/** Accessibility, sideways scrolling and the one main heading. */
export async function checkPage(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator("main")).toHaveCount(1);
  // After a move inside the app, the title can arrive a moment later than the content.
  await expect(page).toHaveTitle(/\S/);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`),
  ).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "sideways scrolling").toBeLessThanOrEqual(0);
}

/** Fills the new match form for a YouTube link, up to the button that starts the analysis. */
export async function fillYouTubeMatch(page: Page) {
  await page.goto("/matches/new");
  await page.getByLabel("Video link").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Use this video" }).click();
  await page.getByRole("textbox", { name: "Start" }).fill("10:00");
  await page.getByRole("textbox", { name: "End" }).fill("18:00");
  await page.getByLabel("Your jersey color").fill("white");
  await page.getByLabel("Your jersey number").fill("12");
  await page.getByRole("checkbox", { name: /I have the right/ }).check();
}
