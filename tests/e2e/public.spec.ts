import { checkPage, expect, test } from "./helpers";

for (const path of [
  "/",
  "/pricing",
  "/sample",
  "/terms",
  "/privacy",
  "/acceptable-use",
  "/login",
  "/signup",
  "/not-eligible",
]) {
  test(`${path} is accessible and fits the screen`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await checkPage(page);
  });
}

test("an unknown address gets a 404 with security headers and the site's own font", async ({ page }) => {
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  const headers = response!.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-powered-by"]).toBeUndefined();
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  const fontLoaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some((font) => font.status === "loaded");
  });
  expect(fontLoaded).toBe(true);
  await checkPage(page);
});

test("the landing page leads to the sample and the prices", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: /sample/i }).first().click();
  await expect(page).toHaveURL(/\/sample/);
  await page.goto("/pricing");
  for (const price of ["$0", "$19", "$39", "$9"]) {
    await expect(page.getByRole("main")).toContainText(price);
  }
});

test("the sample report plays and opens every section without an account", async ({ page }) => {
  await page.goto("/sample");
  await expect(page.getByRole("main")).toContainText(/sample/i);
  await page.getByRole("tab", { name: "Film" }).click();
  await page.getByRole("button", { name: "Next rally" }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  for (const section of ["Stats", "Court", "Momentum", "Notes", "Highlights", "Film", "Advice"]) {
    await page.getByRole("tab", { name: section }).click();
    await expect(page.getByRole("tab", { name: section })).toHaveAttribute("aria-selected", "true");
    await checkPage(page);
  }
});
