import { defineConfig, devices } from "@playwright/test";
import { localEnv } from "./scripts/local";

const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${port}`;

// Test files read these too. Playwright's worker processes inherit them and skip this step.
if (process.env.NEXT_PUBLIC_APP_URL !== baseURL) Object.assign(process.env, localEnv(baseURL));

// Use a preinstalled browser when its build does not match this Playwright version.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  // Traces and videos would record sign-in codes, so they stay off.
  use: { baseURL, trace: "off", video: "off", launchOptions: { executablePath } },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "phone",
      use: { ...devices["Pixel 7"], viewport: { width: 375, height: 812 } },
    },
  ],
  webServer: {
    command: `npm run build && npm run start -- --port ${port}`,
    // A static file, so readiness does not depend on any page.
    url: `${baseURL}/icon.svg`,
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
