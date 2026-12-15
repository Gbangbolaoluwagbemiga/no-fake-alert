import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against real Stellar testnet and the real API.
 *   pnpm --filter @nofakealert/web e2e                       # against http://localhost:3000
 *   E2E_BASE_URL=https://no-fake-alert.vercel.app pnpm ... e2e  # against production
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
});
