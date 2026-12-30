import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { site } from "@/config/site";
import { admin, checkPage, expect, mailCount, newEmail, readMail, signIn, test } from "./helpers";

async function enterBirthDate(page: Page, year: number) {
  await page.getByLabel("Month").selectOption({ label: "June" });
  await page.getByLabel("Day").fill("15");
  await page.getByLabel("Year").fill(String(year));
  await page.getByRole("button", { name: "Continue" }).click();
}

test("someone under 13 cannot sign up and leaves nothing behind", async ({ page, context }) => {
  await page.goto("/signup");
  await enterBirthDate(page, new Date().getFullYear() - 10);
  await expect(page.getByRole("heading", { name: "We cannot create an account for you" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await checkPage(page);
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("signs up with an emailed code, signs out, and signs in with the emailed link", async ({ page }) => {
  const email = newEmail();
  await page.goto("/signup?next=/trends");
  await enterBirthDate(page, 2000);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByText("Accept the terms to continue.")).toBeVisible();
  expect(await mailCount(email)).toBe(0);

  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("Code").fill((await readMail(email)).code);
  await page.getByRole("button", { name: "Continue" }).click();
  // The signup address ends in /trends as well, so wait for the page itself.
  await expect(page.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();

  const { data } = await admin().auth.admin.listUsers({ perPage: 1000 });
  const user = data.users.find((entry) => entry.email === email)!;
  const profile = await admin()
    .from("profiles")
    .select("age_confirmed_at,terms_accepted_at,terms_version")
    .eq("id", user.id)
    .single();
  expect(profile.data).toEqual({
    age_confirmed_at: expect.any(String),
    terms_accepted_at: expect.any(String),
    terms_version: site.termsVersion,
  });
  // The date itself must not have been kept anywhere on the account.
  expect(JSON.stringify(user)).not.toMatch(/2000|birth/i);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/matches");
  await expect(page).toHaveURL(/\/login\?next=%2Fmatches/);

  const before = await mailCount(email);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: /code/i }).click();
  await expect.poll(() => mailCount(email)).toBeGreaterThan(before);
  await page.goto((await readMail(email)).link);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/matches$/);
});

test("a stranger who signs up with someone's address gives neither a password nor consent", async ({ page }) => {
  const email = newEmail();
  const password = "a-stranger-chose-this-1";
  const stranger = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false } },
  );
  const signup = await stranger.auth.signUp({
    email,
    password,
    options: {
      data: { age_confirmed: true, terms_version: "forged" },
      emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/callback?next=/matches`,
    },
  });
  expect(signup.error).toBeNull();

  // The owner confirms with that first email and is still asked for age and terms.
  await page.goto((await readMail(email)).link);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/welcome/);

  const attempt = await stranger.auth.signInWithPassword({ email, password });
  expect(attempt.error?.code).toBe("invalid_credentials");
  expect(attempt.data.session).toBeNull();
});

test("the login page does not reveal who has an account", async ({ page }) => {
  const email = newEmail();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: /code/i }).click();
  await expect(page.getByText("If there is an account for")).toBeVisible();
  expect(await mailCount(email)).toBe(0);
});

test("an account without a recorded age is asked before it can use anything", async ({ page }) => {
  const db = admin();
  const email = newEmail();
  // What a Google sign-in looks like: a confirmed account with no age or terms.
  const { data } = await db.auth.admin.createUser({ email, email_confirm: true });
  const link = await db.auth.admin.generateLink({ type: "magiclink", email });
  await page.goto(`/auth/callback?next=/matches&type=email&token_hash=${link.data.properties!.hashed_token}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/welcome/);
  await checkPage(page);

  const blocked = await page.request.post("/api/matches", {
    headers: { origin: process.env.NEXT_PUBLIC_APP_URL! },
    data: {
      source_type: "youtube",
      youtube_url: "https://youtu.be/dQw4w9WgXcQ",
      window_start: 0,
      window_end: 300,
      rights_confirmed: true,
      trial: true,
    },
  });
  expect(blocked.status()).toBe(403);
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/welcome/);

  await enterBirthDate(page, new Date().getFullYear() - 9);
  await expect(page).toHaveURL(/\/not-eligible/);
  expect((await db.auth.admin.getUserById(data.user!.id)).data.user).toBeNull();
  const kept = await db.from("deleted_accounts").select("id").eq("id", data.user!.id);
  expect(kept.data).toEqual([]);
});

test("saves the profile and deletes the account", async ({ page }) => {
  const user = await signIn(page, { next: "/settings" });
  await checkPage(page);
  await page.getByLabel(/name/i).fill("Sam");
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(async () => (await admin().from("profiles").select("display_name").eq("id", user.id).single()).data)
    .toEqual({ display_name: "Sam" });

  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete account" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect((await admin().auth.admin.getUserById(user.id)).data.user).toBeNull();
  await page.goto("/matches");
  await expect(page).toHaveURL(/\/login/);
});
