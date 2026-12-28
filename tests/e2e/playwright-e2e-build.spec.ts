import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlaywrightConfig } from "../../playwright.config";
import {
  applyPlaywrightWorkerEnvDefaults,
  ensureStubBuildForStartServer,
  hasMatchingStubBuild,
  resolveAvailableE2EPorts,
  shouldEnsureStubBuild,
  vidrioDelBuild,
  type E2EEnv,
} from "./e2e-build-guard";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createFakeRepoWithBuild(options: {
  routesOrigin?: string;
  middlewareOrigin?: string;
  includeBuildId?: boolean;
  middlewareAtRoot?: boolean;
}): string {
  const repoDir = mkdtempSync(path.join(tmpdir(), "gozs-1127-e2e-build-"));
  tempDirs.push(repoDir);

  const nextDir = path.join(repoDir, ".next");
  mkdirSync(path.join(nextDir, "server", "src"), { recursive: true });

  if (options.includeBuildId !== false) {
    writeFileSync(path.join(nextDir, "BUILD_ID"), "test-build-id\n", "utf8");
  }
  if (options.routesOrigin !== undefined) {
    writeFileSync(
      path.join(nextDir, "routes-manifest.json"),
      JSON.stringify({
        headers: [
          {
            source: "/:path*",
            headers: [
              {
                key: "Content-Security-Policy",
                value: `connect-src 'self' https://*.supabase.co ${options.routesOrigin} wss://localhost`,
              },
            ],
          },
        ],
      }),
      "utf8",
    );
  }
  if (options.middlewareOrigin !== undefined) {
    const mwPath = options.middlewareAtRoot
      ? path.join(nextDir, "server", "middleware.js")
      : path.join(nextDir, "server", "src", "middleware.js");
    writeFileSync(mwPath, `const url = "${options.middlewareOrigin}".trim();\n`, "utf8");
  }

  return repoDir;
}

describe("GOZS-1127: detección y reparación del build .next para E2E_SERVER=start", () => {
  it("GIVEN .next compilado contra Supabase real WHEN hasMatchingStubBuild(..., localhost:54321) THEN devuelve false", () => {
    const repo = createFakeRepoWithBuild({
      routesOrigin: "https://ejemplo-real.supabase.co",
      middlewareOrigin: "https://ejemplo-real.supabase.co",
    });

    expect(hasMatchingStubBuild(path.join(repo, ".next"), "http://localhost:54321")).toBe(false);
  });

  it("GIVEN .next compilado contra http://localhost:54321 WHEN hasMatchingStubBuild THEN devuelve true y rechaza prefijos parciales", () => {
    const repo = createFakeRepoWithBuild({
      routesOrigin: "http://localhost:54321",
      middlewareOrigin: "http://localhost:54321",
    });

    expect(hasMatchingStubBuild(path.join(repo, ".next"), "http://localhost:54321")).toBe(true);
    expect(hasMatchingStubBuild(path.join(repo, ".next"), "http://localhost:5432")).toBe(false);
    expect(hasMatchingStubBuild(path.join(repo, ".next"), "http://localhost:54399")).toBe(false);
  });

  it("GIVEN .next sin BUILD_ID o sin middleware WHEN hasMatchingStubBuild THEN devuelve false", () => {
    const sinBuildId = createFakeRepoWithBuild({
      routesOrigin: "http://localhost:54321",
      middlewareOrigin: "http://localhost:54321",
      includeBuildId: false,
    });
    const sinMiddleware = createFakeRepoWithBuild({
      routesOrigin: "http://localhost:54321",
    });

    expect(hasMatchingStubBuild(path.join(sinBuildId, ".next"), "http://localhost:54321")).toBe(false);
    expect(hasMatchingStubBuild(path.join(sinMiddleware, ".next"), "http://localhost:54321")).toBe(false);
  });

  it("shouldEnsureStubBuild solo activa en CLI principal de Playwright con E2E_SERVER=start (nunca en Vitest, workers ni --list)", () => {
    const pwArgv = ["node", "C:\\repo\\node_modules\\playwright\\cli.js", "test", "--grep", "@smoke"];

    expect(shouldEnsureStubBuild({ E2E_SERVER: "start" }, pwArgv)).toBe(true);
    expect(shouldEnsureStubBuild({ E2E_SERVER: "start", VITEST: "true" }, pwArgv)).toBe(false);
    expect(shouldEnsureStubBuild({ E2E_SERVER: "start", TEST_WORKER_INDEX: "0" }, pwArgv)).toBe(false);
    expect(shouldEnsureStubBuild({}, pwArgv)).toBe(false);
    expect(shouldEnsureStubBuild({ E2E_SERVER: "start" }, [...pwArgv, "--list"])).toBe(false);
    expect(shouldEnsureStubBuild({ E2E_SERVER: "start" }, ["node", "script.js"])).toBe(false);
  });

  it("GIVEN .next apuntando a Supabase real WHEN ensureStubBuildForStartServer THEN recompila con el stub y no repite en llamadas siguientes", () => {
    const repo = createFakeRepoWithBuild({
      routesOrigin: "https://ejemplo-real.supabase.co",
      middlewareOrigin: "https://ejemplo-real.supabase.co",
    });
    const env: E2EEnv = {
      E2E_SERVER: "start",
      NEXT_PUBLIC_SUPABASE_URL: "https://ejemplo-real.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "real-anon-key",
    };
    const pwArgv = ["node", "node_modules/playwright/cli.js", "test", "--project", "desktop", "--grep", "@smoke"];
    const runBuild = vi.fn();

    const first = ensureStubBuildForStartServer({
      stubOrigin: "http://localhost:54321",
      repoRoot: repo,
      env,
      argv: pwArgv,
      runBuild,
    });

    expect(first).toEqual({ rebuilt: true, reason: "rebuilt-for-stub" });
    expect(runBuild).toHaveBeenCalledTimes(1);
    const call = runBuild.mock.calls[0]?.[0];
    expect(call?.cwd).toBe(repo);
    expect(call?.env.NEXT_PUBLIC_SUPABASE_URL).toBe("http://localhost:54321");
    expect(call?.env.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe("e2e-anon-key");

    const second = ensureStubBuildForStartServer({
      stubOrigin: "http://localhost:54321",
      repoRoot: repo,
      env,
      argv: pwArgv,
      runBuild,
    });
    expect(second).toEqual({ rebuilt: false, reason: "already-checked" });
    expect(runBuild).toHaveBeenCalledTimes(1);
  });

  it("GIVEN .next ya compilado para el stub (CI o corridas 2 y 3) WHEN ensureStubBuildForStartServer THEN no recompila", () => {
    const repo = createFakeRepoWithBuild({
      routesOrigin: "http://localhost:54321",
      middlewareOrigin: "http://localhost:54321",
    });
    const env: E2EEnv = { E2E_SERVER: "start" };
    const pwArgv = ["node", "node_modules/playwright/cli.js", "test", "--grep", "@smoke"];
    const runBuild = vi.fn();

    const res = ensureStubBuildForStartServer({
      stubOrigin: "http://localhost:54321",
      repoRoot: repo,
      env,
      argv: pwArgv,
      runBuild,
    });

    expect(res).toEqual({ rebuilt: false, reason: "up-to-date" });
    expect(runBuild).not.toHaveBeenCalled();
  });

  it("GIVEN .next del otro modo del vidrio WHEN ensureStubBuildForStartServer THEN recompila; con el mismo modo, no", () => {
    const argv = ["node", "/repo/node_modules/@playwright/test/cli.js", "test"];
    const correr = (compilado: "on" | "off" | null, pedido: string | undefined) => {
      const repo = createFakeRepoWithBuild({
        routesOrigin: "http://localhost:54321",
        middlewareOrigin: "http://localhost:54321",
      });
      if (compilado) {
        mkdirSync(path.join(repo, ".next", "server", "app"), { recursive: true });
        writeFileSync(path.join(repo, ".next", "server", "app", "studio.html"), `<div data-glass="${compilado}">`, "utf8");
      }
      const runBuild = vi.fn();
      const env: E2EEnv = { E2E_SERVER: "start", NEXT_PUBLIC_STUDIO_GLASS: pedido };
      const { reason } = ensureStubBuildForStartServer({ stubOrigin: "http://localhost:54321", repoRoot: repo, env, argv, runBuild });
      return { reason, modo: vidrioDelBuild(path.join(repo, ".next")), builds: runBuild.mock.calls.map(([a]) => a.env.NEXT_PUBLIC_STUDIO_GLASS) };
    };
    expect(correr("off", "on")).toEqual({ reason: "rebuilt-for-stub", modo: false, builds: ["on"] });
    expect(correr("on", undefined)).toEqual({ reason: "rebuilt-for-stub", modo: true, builds: [undefined] });
    expect(correr("on", "on")).toEqual({ reason: "up-to-date", modo: true, builds: [] });
    expect(correr("off", undefined)).toEqual({ reason: "up-to-date", modo: false, builds: [] });
    // Sin armazón prerenderizado no se puede saber: no se recompila por las dudas.
    expect(correr(null, "on")).toEqual({ reason: "up-to-date", modo: null, builds: [] });
  });

  it("applyPlaywrightWorkerEnvDefaults inyecta NEXT_PUBLIC_SUPABASE_* solo fuera de Vitest cuando faltan (fix descubrimiento CI)", () => {
    const ciEnv: E2EEnv = {};
    applyPlaywrightWorkerEnvDefaults("http://localhost:54321", ciEnv);
    expect(ciEnv.NEXT_PUBLIC_SUPABASE_URL).toBe("http://localhost:54321");
    expect(ciEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe("e2e-anon-key");

    const vitestEnv: E2EEnv = { VITEST: "true" };
    applyPlaywrightWorkerEnvDefaults("http://localhost:54321", vitestEnv);
    expect(vitestEnv.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
    expect(vitestEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBeUndefined();
  });

  it("createPlaywrightConfig desactiva reuseExistingServer cuando E2E_SERVER=start", () => {
    const startCfg = createPlaywrightConfig({ E2E_SERVER: "start" });
    const startServers = Array.isArray(startCfg.webServer) ? startCfg.webServer : [];
    expect(startServers).toHaveLength(2);
    expect(startServers[0]?.reuseExistingServer).toBe(false);
    expect(startServers[1]?.reuseExistingServer).toBe(false);

    const devCfg = createPlaywrightConfig({});
    const devServers = Array.isArray(devCfg.webServer) ? devCfg.webServer : [];
    expect(devServers[0]?.reuseExistingServer).toBe(true);
    expect(devServers[1]?.reuseExistingServer).toBe(true);
  });

  it("resolveAvailableE2EPorts reasigna puertos ocupados/excluidos en Windows sin pisar overrides explícitos", () => {
    const pwArgv = ["node", "node_modules/playwright/cli.js", "test", "--grep", "@smoke"];
    const envBusy: E2EEnv = { E2E_SERVER: "start" };
    const resBusy = resolveAvailableE2EPorts({
      defaultStubPort: 54321,
      defaultAppPort: 3100,
      env: envBusy,
      argv: pwArgv,
      probePort: (port) => (port === 54321 ? 54991 : 3191),
    });
    expect(resBusy).toEqual({ stubPort: 54991, appPort: 3191, reassigned: true });
    expect(envBusy.E2E_STUB_URL).toBe("http://localhost:54991");
    expect(envBusy.E2E_APP_URL).toBe("http://localhost:3191");

    const envExplicit: E2EEnv = {
      E2E_SERVER: "start",
      E2E_STUB_URL: "http://localhost:54399",
      E2E_APP_URL: "http://localhost:3199",
    };
    const probeSpy = vi.fn(() => 55555);
    const resExplicit = resolveAvailableE2EPorts({
      defaultStubPort: 54321,
      defaultAppPort: 3100,
      env: envExplicit,
      argv: pwArgv,
      probePort: probeSpy,
    });
    expect(resExplicit.reassigned).toBe(false);
    expect(probeSpy).not.toHaveBeenCalled();
    expect(envExplicit.E2E_STUB_URL).toBe("http://localhost:54399");
    expect(envExplicit.E2E_APP_URL).toBe("http://localhost:3199");
  });
});

describe("GOZS-1547: devIndicators en E2E y CSP ws/wss según esquema de Supabase", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function loadNextConfig(env: Record<string, string>) {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) {
      vi.stubEnv(k, v);
    }
    return (await import("../../next.config")).default;
  }

  async function extractConnectSrc(env: Record<string, string>): Promise<string> {
    const cfg = await loadNextConfig(env);
    const rules = (await cfg.headers?.()) ?? [];
    const csp = rules[0]?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const connectDirective = csp
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("connect-src "));
    return connectDirective ?? "";
  }

  it("createPlaywrightConfig inyecta E2E_DISABLE_DEV_INDICATORS=1 en el webServer de Next", () => {
    const devCfg = createPlaywrightConfig({});
    const devServers = Array.isArray(devCfg.webServer) ? devCfg.webServer : [];
    expect(devServers[1]?.env?.E2E_DISABLE_DEV_INDICATORS).toBe("1");

    const startCfg = createPlaywrightConfig({ E2E_SERVER: "start" });
    const startServers = Array.isArray(startCfg.webServer) ? startCfg.webServer : [];
    expect(startServers[1]?.env?.E2E_DISABLE_DEV_INDICATORS).toBe("1");
  });

  it("next.config desactiva devIndicators solo cuando E2E_DISABLE_DEV_INDICATORS=1", async () => {
    const disabled = await loadNextConfig({ E2E_DISABLE_DEV_INDICATORS: "1" });
    expect(disabled.devIndicators).toBe(false);

    const normal = await loadNextConfig({ E2E_DISABLE_DEV_INDICATORS: "" });
    expect(normal.devIndicators).toBeUndefined();
  });

  it("next.config emite ws:// para NEXT_PUBLIC_SUPABASE_URL http:// en producción (stub E2E_SERVER=start)", async () => {
    const connectSrc = await extractConnectSrc({
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
    });

    expect(connectSrc).toContain("http://localhost:54321");
    expect(connectSrc).toContain("ws://localhost:54321");
    expect(connectSrc).not.toContain("wss://localhost:54321");
  });

  it("next.config conserva estrictamente wss:// (sin ws://) cuando NEXT_PUBLIC_SUPABASE_URL usa https:// en producción", async () => {
    const connectSrc = await extractConnectSrc({
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: "https://ccchaswmjffcrgorqlpv.supabase.co",
    });

    expect(connectSrc).toContain("https://ccchaswmjffcrgorqlpv.supabase.co");
    expect(connectSrc).toContain("wss://ccchaswmjffcrgorqlpv.supabase.co");
    expect(connectSrc).not.toMatch(/\bws:\/\//);
  });
});
