import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";
import { recordAgentsMdState } from "./tests/e2e/agents-md-guard";
import {
  applyPlaywrightWorkerEnvDefaults,
  ensureStubBuildForStartServer,
  resolveAvailableE2EPorts,
} from "./tests/e2e/e2e-build-guard";

const DEFAULT_APP_PORT = 3100;
const DEFAULT_STUB_PORT = 54321;

function parseValidPort(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

export function resolveEndpoint(
  urlRaw: string | undefined,
  portRaw: string | undefined,
  defaultPort: number,
): { port: number; origin: string } {
  const trimmedUrl = urlRaw?.trim();
  if (trimmedUrl) {
    try {
      const parsed = new URL(trimmedUrl);
      const explicitPort = parseValidPort(parsed.port);
      const port = explicitPort ?? (parsed.protocol === "https:" ? 443 : 80);
      return { port, origin: parsed.origin };
    } catch {
      const numeric = parseValidPort(trimmedUrl);
      if (numeric !== null) {
        return { port: numeric, origin: `http://localhost:${numeric}` };
      }
    }
  }
  const port = parseValidPort(portRaw) ?? defaultPort;
  return { port, origin: `http://localhost:${port}` };
}

export type PlaywrightEnv = Record<string, string | undefined>;

export function resolveStubEndpoint(env: PlaywrightEnv = process.env): { port: number; origin: string } {
  return resolveEndpoint(env.E2E_STUB_URL, env.STUB_PORT, DEFAULT_STUB_PORT);
}

export function resolveAppEndpoint(env: PlaywrightEnv = process.env): { port: number; origin: string } {
  return resolveEndpoint(env.E2E_APP_URL, env.APP_PORT, DEFAULT_APP_PORT);
}

export function createPlaywrightConfig(env: PlaywrightEnv = process.env): PlaywrightTestConfig {
  const app = resolveAppEndpoint(env);
  const stub = resolveStubEndpoint(env);
  const useStartServer = String(env.E2E_SERVER ?? "").trim().toLowerCase() === "start";
  // Con E2E_SERVER=start siempre levantamos stub + next start propios para no reutilizar
  // un servidor huérfano o un build compilado contra otro Supabase en Windows (GOZS-1127).
  const reuseExistingServer = !env.CI && !useStartServer;

  // E2E (GOZS-196 / GOZS-995): la app corre contra un stub local de Supabase (tests/e2e/supabase-stub.mjs),
  // así el middleware y el SSR pasan el RBAC sin credenciales reales ni tocar producción.
  // Con E2E_SERVER=start se reutiliza `.next` ya generado por `npm run build` evitando la compilación en frío de `next dev`.
  return defineConfig({
    testDir: "./tests/e2e",
    testMatch: "**/*.e2e.ts",
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 90_000,
    reporter: [["list"]],
    // L-005: si `next dev` le agrega su bloque a AGENTS.md, el teardown lo deja como estaba (tests/e2e/agents-md-guard.ts).
    globalTeardown: "./tests/e2e/agents-md-teardown.ts",
    use: {
      baseURL: app.origin,
      trace: "retain-on-failure",
    },
    projects: [
      { name: "desktop", grepInvert: /@mobile\b|@demo\b/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
      { name: "mobile", grep: /@mobile\b|@multi-viewport\b/, use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
      // Recorrido de demo del Coach Studio (GOZS-206) y suite de regresión visual multi-viewport (GOZS-388)
      { name: "desktop-1366", grep: /@demo\b|@multi-viewport\b/, use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } },
      { name: "tablet", grep: /@demo\b|@multi-viewport\b/, use: { ...devices["iPad (gen 7)"], defaultBrowserType: "chromium", viewport: { width: 768, height: 1024 } } },
      // GOZS-1384: transiciones de vista en WebKit con emulación de iPhone (`npx playwright install webkit`).
      // bypassCSP: WebKit no acepta ws://localhost del stub bajo `connect-src http://localhost:…` (en producción es wss://).
      { name: "webkit-iphone", grep: /@webkit\b/, use: { ...devices["iPhone 13"], bypassCSP: true } },
      // GOZS-1385: las mismas transiciones en Safari de escritorio. `@safari-escritorio` marca lo que solo tiene
      // sentido con pantalla ancha (panel de la Agenda, directorio en tabla); `@webkit` corre en los dos WebKit.
      {
        name: "webkit-desktop",
        grep: /@webkit\b|@safari-escritorio\b/,
        use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 }, bypassCSP: true },
      },
    ],
    webServer: [
      {
        command: "node tests/e2e/supabase-stub.mjs",
        url: `${stub.origin}/health`,
        reuseExistingServer,
        env: { STUB_PORT: String(stub.port) },
      },
      {
        command: useStartServer ? `npx next start -p ${app.port}` : `npx next dev -p ${app.port}`,
        url: `${app.origin}/login`,
        // Sharding (GOZS-1287): cada shard corre `next start` sobre su propia copia de `.next`.
        cwd: env.E2E_NEXT_DIR?.trim() || undefined,
        reuseExistingServer,
        timeout: useStartServer ? 60_000 : 180_000,
        env: {
          NEXT_PUBLIC_SUPABASE_URL: stub.origin,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "e2e-anon-key",
          E2E_DISABLE_DEV_INDICATORS: "1",
        },
      },
    ],
  });
}

resolveAvailableE2EPorts({
  defaultStubPort: DEFAULT_STUB_PORT,
  defaultAppPort: DEFAULT_APP_PORT,
});
const defaultStub = resolveStubEndpoint(process.env);
applyPlaywrightWorkerEnvDefaults(defaultStub.origin, process.env);
ensureStubBuildForStartServer({
  stubOrigin: defaultStub.origin,
  repoRoot: process.env.E2E_NEXT_DIR?.trim() || (typeof __dirname !== "undefined" ? __dirname : process.cwd()),
});

// Antes de que arranque ningún servidor: anotar si AGENTS.md estaba limpio (lo usa el teardown global).
recordAgentsMdState(typeof __dirname !== "undefined" ? __dirname : process.cwd());

export default createPlaywrightConfig(process.env);
