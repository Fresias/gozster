import { defineConfig, devices } from "@playwright/test";

// GOZS-1883: E2E contra el Supabase local con datos reales (docs/operations/entorno-local.md, GOZS-1884).
// Requiere `node scripts/entorno-local.mjs up` + `reset`. Corre: npx playwright test -c playwright.real.config.ts
const PORT = Number(process.env.E2E_REAL_PORT ?? 3200);

export default defineConfig({
  testDir: "./tests/e2e-real",
  testMatch: "**/*.real.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", grepInvert: /@mobile\b/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", grep: /@mobile\b/, use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `node scripts/entorno-local.mjs dev -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: true,
    timeout: 240_000,
    env: { E2E_DISABLE_DEV_INDICATORS: "1" },
  },
});
