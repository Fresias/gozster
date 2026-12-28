import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type E2EEnv = Record<string, string | undefined>;

const E2E_BUILD_CHECKED_ENV = "__GOZSTER_E2E_BUILD_CHECKED";
const E2E_PORTS_RESOLVED_ENV = "__GOZSTER_E2E_PORTS_RESOLVED";
const DEFAULT_E2E_ANON_KEY = "e2e-anon-key";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsExactOrigin(content: string, origin: string): boolean {
  const pattern = new RegExp(`${escapeRegex(origin)}(?![A-Za-z0-9.:-])`);
  return pattern.test(content);
}

/**
 * Verifica que `.next` exista y haya sido compilado contra `stubOrigin`.
 * Next.js inlina `NEXT_PUBLIC_SUPABASE_URL` en tiempo de build tanto en el middleware
 * como en los chunks del cliente y en la CSP de `routes-manifest.json`; pasarla solo
 * en `next start` no sobreescribe un build compilado contra otro entorno.
 */
export function hasMatchingStubBuild(nextDir: string, stubOrigin: string): boolean {
  const buildIdPath = path.join(nextDir, "BUILD_ID");
  const routesManifestPath = path.join(nextDir, "routes-manifest.json");
  const middlewareCandidates = [
    path.join(nextDir, "server", "src", "middleware.js"),
    path.join(nextDir, "server", "middleware.js"),
  ];
  const middlewarePath = middlewareCandidates.find((candidate) => existsSync(candidate));

  if (!existsSync(buildIdPath) || !existsSync(routesManifestPath) || !middlewarePath) {
    return false;
  }

  try {
    const routesManifest = readFileSync(routesManifestPath, "utf8");
    if (!containsExactOrigin(routesManifest, stubOrigin)) return false;

    const middlewareBundle = readFileSync(middlewarePath, "utf8");
    if (containsExactOrigin(middlewareBundle, stubOrigin)) return true;
    // Next 16 (Turbopack): `server/middleware.js` es un cargador mínimo; el código del proxy vive en `server/chunks`.
    const chunksDir = path.join(nextDir, "server", "chunks");
    if (!existsSync(chunksDir)) return false;
    return readdirSync(chunksDir).some(
      (f) => f.endsWith(".js") && containsExactOrigin(readFileSync(path.join(chunksDir, f), "utf8"), stubOrigin),
    );
  } catch {
    return false;
  }
}

/** El vidrio de Studio se decide al compilar: la suite corre en el modo que pide la misma variable. */
export function vidrioPedido(env: E2EEnv = process.env): boolean {
  return env.NEXT_PUBLIC_STUDIO_GLASS === "on";
}

/**
 * Modo del vidrio con el que se compiló `.next`, leído del armazón prerenderizado de Studio
 * (`data-glass` en `.theme-studio`). Devuelve null si no se puede saber.
 */
export function vidrioDelBuild(nextDir: string): boolean | null {
  const armazon = path.join(nextDir, "server", "app", "studio.html");
  if (!existsSync(armazon)) return null;
  const modo = /data-glass="(on|off)"/.exec(readFileSync(armazon, "utf8"))?.[1];
  return modo ? modo === "on" : null;
}

export function shouldEnsureStubBuild(env: E2EEnv = process.env, argv: string[] = process.argv): boolean {
  if (env.VITEST) return false;
  if (env.TEST_WORKER_INDEX !== undefined) return false;
  if (String(env.E2E_SERVER ?? "").trim().toLowerCase() !== "start") return false;

  const args = argv.slice(2);
  if (args.includes("--list") || args.includes("--help") || args.includes("-h") || args.includes("--version")) {
    return false;
  }
  return argv.some((arg) => /playwright/i.test(arg));
}

/**
 * Evita que el descubrimiento de tests de Playwright en CI falle al importar fixtures
 * que referencian `@/lib/supabase/browser` cuando el job no exporta `NEXT_PUBLIC_SUPABASE_*`.
 */
export function applyPlaywrightWorkerEnvDefaults(stubOrigin: string, env: E2EEnv = process.env): void {
  if (env.VITEST) return;
  if (!env.NEXT_PUBLIC_SUPABASE_URL?.trim()) {
    env.NEXT_PUBLIC_SUPABASE_URL = stubOrigin;
  }
  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) {
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY = DEFAULT_E2E_ANON_KEY;
  }
}

function defaultProbePortSync(preferredPort: number, avoidPort = 0): number {
  // Sondea si `preferredPort` se puede enlazar en dual-stack y en 127.0.0.1 (detecta EADDRINUSE
  // de otros agentes en paralelo y EACCES por excludedportrange de Hyper-V/WinNAT en Windows).
  const script = `
    const net = require("node:net");
    const preferred = Number(process.argv[1]);
    const avoid = Number(process.argv[2]);
    const tryBind = (port, host) => new Promise((resolve) => {
      const srv = net.createServer();
      srv.unref();
      srv.once("error", () => resolve(null));
      srv.listen(host ? { port, host, exclusive: true } : { port, exclusive: true }, () => {
        const addr = srv.address();
        const bound = typeof addr === "object" && addr ? addr.port : port;
        srv.close(() => resolve(bound));
      });
    });
    (async () => {
      const a = await tryBind(preferred, undefined);
      const b = a !== null ? await tryBind(preferred, "127.0.0.1") : null;
      if (a === preferred && b === preferred && preferred !== avoid) {
        process.stdout.write(String(preferred));
        return;
      }
      for (let i = 0; i < 10; i++) {
        const free = await tryBind(0, "127.0.0.1");
        if (free && free !== avoid) {
          const check = await tryBind(free, undefined);
          if (check === free) {
            process.stdout.write(String(free));
            return;
          }
        }
      }
      process.stdout.write(String(preferred));
    })();
  `;
  try {
    const out = execFileSync(process.execPath, ["-e", script, String(preferredPort), String(avoidPort)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const parsed = Number(out);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : preferredPort;
  } catch {
    return preferredPort;
  }
}

export interface ResolvePortsOptions {
  defaultStubPort: number;
  defaultAppPort: number;
  env?: E2EEnv;
  argv?: string[];
  probePort?: (preferredPort: number, avoidPort?: number) => number;
}

/**
 * En Windows con múltiples agentes en paralelo o rangos excluidos de Hyper-V, evita choques
 * sobre 54321/3100 reasignando automáticamente un puerto libre cuando el usuario no fijó uno.
 */
export function resolveAvailableE2EPorts(options: ResolvePortsOptions): { stubPort: number; appPort: number; reassigned: boolean } {
  const {
    defaultStubPort,
    defaultAppPort,
    env = process.env,
    argv = process.argv,
    probePort = defaultProbePortSync,
  } = options;

  if (!shouldEnsureStubBuild(env, argv) || env.CI || env[E2E_PORTS_RESOLVED_ENV]) {
    return { stubPort: defaultStubPort, appPort: defaultAppPort, reassigned: false };
  }

  let stubPort = defaultStubPort;
  let appPort = defaultAppPort;
  let reassigned = false;

  if (!env.E2E_STUB_URL?.trim() && !env.STUB_PORT?.trim()) {
    const chosen = probePort(defaultStubPort, 0);
    if (chosen !== defaultStubPort) {
      stubPort = chosen;
      env.E2E_STUB_URL = `http://localhost:${chosen}`;
      reassigned = true;
      console.log(`[e2e] Puerto stub ${defaultStubPort} ocupado o excluido; usando ${env.E2E_STUB_URL}`);
    }
  }

  if (!env.E2E_APP_URL?.trim() && !env.APP_PORT?.trim()) {
    const chosen = probePort(defaultAppPort, stubPort);
    if (chosen !== defaultAppPort) {
      appPort = chosen;
      env.E2E_APP_URL = `http://localhost:${chosen}`;
      reassigned = true;
      console.log(`[e2e] Puerto app ${defaultAppPort} ocupado o excluido; usando ${env.E2E_APP_URL}`);
    }
  }

  env[E2E_PORTS_RESOLVED_ENV] = "1";
  return { stubPort, appPort, reassigned };
}

export interface EnsureStubBuildOptions {
  stubOrigin: string;
  repoRoot?: string;
  env?: E2EEnv;
  argv?: string[];
  runBuild?: (args: { nextBin: string; cwd: string; env: E2EEnv }) => void;
}

export interface EnsureStubBuildResult {
  rebuilt: boolean;
  reason: "skipped-context" | "already-checked" | "up-to-date" | "rebuilt-for-stub";
}

function defaultRunBuild({ nextBin, cwd, env }: { nextBin: string; cwd: string; env: E2EEnv }): void {
  execFileSync(process.execPath, [nextBin, "build"], {
    cwd,
    env: env as NodeJS.ProcessEnv,
    stdio: "inherit",
  });
}

export function ensureStubBuildForStartServer(options: EnsureStubBuildOptions): EnsureStubBuildResult {
  const {
    stubOrigin,
    repoRoot = process.cwd(),
    env = process.env,
    argv = process.argv,
    runBuild = defaultRunBuild,
  } = options;

  if (!shouldEnsureStubBuild(env, argv)) {
    return { rebuilt: false, reason: "skipped-context" };
  }

  if (env[E2E_BUILD_CHECKED_ENV] === stubOrigin) {
    return { rebuilt: false, reason: "already-checked" };
  }

  const nextDir = path.join(repoRoot, ".next");
  // Un build del otro modo del vidrio se recompila: si no, la suite probaría lo que no es sin avisar.
  const modo = vidrioDelBuild(nextDir);
  const mismoVidrio = modo === null || modo === vidrioPedido(env);
  if (hasMatchingStubBuild(nextDir, stubOrigin) && mismoVidrio) {
    env[E2E_BUILD_CHECKED_ENV] = stubOrigin;
    return { rebuilt: false, reason: "up-to-date" };
  }

  const nextBin = path.join(repoRoot, "node_modules", "next", "dist", "bin", "next");
  console.log(`[e2e] .next ausente o compilado para otro Supabase u otro modo del vidrio; recompilando para ${stubOrigin}...`);
  runBuild({
    nextBin,
    cwd: repoRoot,
    env: {
      ...env,
      NEXT_PUBLIC_SUPABASE_URL: stubOrigin,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: DEFAULT_E2E_ANON_KEY,
    },
  });

  env[E2E_BUILD_CHECKED_ENV] = stubOrigin;
  return { rebuilt: true, reason: "rebuilt-for-stub" };
}
