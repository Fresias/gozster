import * as fs from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/layout";
import { ServiceWorkerRegister } from "@/components/pwa/service-worker-register";

const ROOT_DIR = path.resolve(__dirname, "../..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");

const ORIGEN_SW = "https://gozster.app";
const CACHE_DOCS = "gozs-shell-docs-v2";
const CACHE_FIJOS = "gozs-shell-fijos-v2";

type LlamadaRed = { ruta: string; modo?: string; init?: { cache?: string } };

/** Respuesta same-origin (`type: "basic"`) con `redirected`/`url` controlables, clonable N veces. */
function respuestaSw(cuerpo: string, { status = 200, redirected = false, url = "" } = {}): Response {
  const r = new Response(cuerpo, { status, headers: { "content-type": "text/html" } });
  Object.defineProperty(r, "type", { value: "basic" });
  Object.defineProperty(r, "redirected", { value: redirected });
  Object.defineProperty(r, "url", { value: url });
  r.clone = () => respuestaSw(cuerpo, { status, redirected, url });
  return r;
}

const htmlShell = (build: string, chunks: string[]) =>
  `<html><head><meta name="gozs-build" content="${build}"/>${chunks
    .map((c) => `<script src="/_next/static/chunks/${c}.js"></script>`)
    .join("")}</head><body>${build}</body></html>`;

async function textoDe(r: Response | null | undefined): Promise<string> {
  if (!r) throw new Error("sin respuesta");
  return r.text();
}

/**
 * Cache Storage, fetch y eventos del SW simulados en memoria (adaptado de la referencia T-10,
 * `codigo/referencia/sw.prueba.mjs`). No reemplaza el E2E en navegador.
 */
function crearEntornoSw() {
  const almacenes = new Map<string, Map<string, Response>>();
  const clave = (r: Request | string | { url: string }) => {
    if (typeof r === "string") return r.startsWith("http") ? new URL(r).pathname + new URL(r).search : r;
    const u = new URL(r.url);
    return u.pathname + u.search;
  };
  const tienda = (nombre: string) => {
    if (!almacenes.has(nombre)) almacenes.set(nombre, new Map());
    return almacenes.get(nombre)!;
  };
  const red = {
    rutas: new Map<string, Response>(),
    fallan: new Set<string>(),
    pedidos: [] as string[],
    llamadas: [] as LlamadaRed[],
    caida: false,
    colgada: false,
  };
  const fetchMock = vi.fn(async (r: Request | string | { url: string; mode?: string }, init?: { cache?: string }) => {
    const url = typeof r === "string" ? new URL(r, ORIGEN_SW) : new URL(r.url);
    red.pedidos.push(url.pathname);
    red.llamadas.push({ ruta: url.pathname, modo: typeof r === "string" ? undefined : (r as { mode?: string }).mode, init });
    if (red.colgada) return new Promise<Response>(() => {});
    if (red.caida || red.fallan.has(url.pathname)) throw new TypeError("Failed to fetch");
    const def = red.rutas.get(url.pathname);
    if (!def) return respuestaSw("", { status: 404 });
    return def.clone();
  });
  const abrir = async (nombre: string) => {
    const m = tienda(nombre);
    return {
      match: async (r: Request | string) => m.get(clave(r))?.clone(),
      put: async (r: Request | string, res: Response) => void m.set(clave(r), res),
      add: async (u: string) => {
        const res = await fetchMock(u);
        if (!res || !res.ok) throw new Error(`Failed to fetch ${u}`);
        m.set(clave(u), res);
      },
      keys: async () => [...m.keys()].map((k) => ({ url: ORIGEN_SW + k })),
      delete: async (r: Request | string) => m.delete(clave(r)),
    };
  };
  const cachesMock = {
    open: vi.fn(abrir),
    keys: vi.fn(async () => [...almacenes.keys()]),
    delete: vi.fn(async (n: string) => almacenes.delete(n)),
    has: vi.fn(async (n: string) => almacenes.has(n)),
    match: vi.fn(async (r: Request | string) => {
      for (const m of almacenes.values()) if (m.has(clave(r))) return m.get(clave(r))!.clone();
      return undefined;
    }),
  };
  const oyentes = new Map<string, (event: any) => void>();
  const mensajes: unknown[] = [];
  const self = {
    location: { origin: ORIGEN_SW },
    addEventListener: (t: string, f: (event: any) => void) => void oyentes.set(t, f),
    skipWaiting: vi.fn(async () => undefined),
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => [{ url: `${ORIGEN_SW}/athlete`, postMessage: (m: unknown) => mensajes.push(m) }]),
      openWindow: vi.fn(async () => undefined),
    },
    registration: { showNotification: vi.fn(async () => undefined) },
  };
  const ctx = vm.createContext({
    self,
    caches: cachesMock,
    fetch: fetchMock,
    URL,
    Response,
    Request,
    Headers,
    Promise,
    clients: self.clients,
    console,
  });
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf-8"), ctx);

  const navegarSinEsperarFondo = (ruta: string, { modo = "navigate" }: { modo?: string } = {}) => {
    const pendientes: Promise<unknown>[] = [];
    let respuesta: Promise<Response> | null = null;
    oyentes.get("fetch")!({
      request: { url: ORIGEN_SW + ruta, method: "GET", mode: modo },
      respondWith: (p: Promise<Response>) => (respuesta = Promise.resolve(p)),
      waitUntil: (p: Promise<unknown>) => pendientes.push(Promise.resolve(p).catch(() => {})),
    });
    return { respuesta: respuesta as Promise<Response> | null, pendientes };
  };
  const navegar = async (ruta: string, opciones: { modo?: string } = {}) => {
    const { respuesta, pendientes } = navegarSinEsperarFondo(ruta, opciones);
    const r = respuesta ? await respuesta : null;
    for (let i = 0; i < pendientes.length; i++) await pendientes[i];
    return r;
  };
  const disparar = async (tipo: string, extra: Record<string, unknown> = {}) => {
    const pendientes: Promise<unknown>[] = [];
    oyentes.get(tipo)!({ ...extra, waitUntil: (p: Promise<unknown>) => pendientes.push(Promise.resolve(p)) });
    for (let i = 0; i < pendientes.length; i++) await pendientes[i];
  };
  return { almacenes, red, oyentes, mensajes, self, navegar, navegarSinEsperarFondo, disparar };
}


describe("GOZS-613: PWA manifest, metadata appleWebApp, ServiceWorkerRegister y sw.js offline", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("1. public/manifest.json", () => {
    it("declara display standalone, id, scope y los 3 íconos apuntando a archivos existentes en public/", () => {
      const manifestPath = path.join(PUBLIC_DIR, "manifest.json");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));

      expect(manifest.display).toBe("standalone");
      expect(manifest.id).toBe("/athlete");
      expect(manifest.scope).toBe("/");
      expect(manifest.start_url).toBe("/athlete");
      expect(Array.isArray(manifest.icons)).toBe(true);
      expect(manifest.icons).toHaveLength(3);

      expect(manifest.icons).toEqual(
        expect.arrayContaining([
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ]),
      );

      for (const icon of manifest.icons) {
        const filePath = path.join(PUBLIC_DIR, icon.src.replace(/^\//, ""));
        expect(fs.existsSync(filePath)).toBe(true);
      }
    });
  });

  describe("2. src/app/layout.tsx & ServiceWorkerRegister", () => {
    it("exporta metadata.appleWebApp (capable: true), other.apple-mobile-web-app-capable, icons.apple (/apple-touch-icon.png) y monta ServiceWorkerRegister", () => {
      expect(metadata.manifest).toBe("/manifest.json");
      expect(metadata.appleWebApp).toEqual({
        capable: true,
        title: "GOZSter",
        statusBarStyle: "black-translucent",
      });
      expect(metadata.other?.["apple-mobile-web-app-capable"]).toBe("yes");

      const icons = metadata.icons as {
        icon?: Array<{ url: string; sizes?: string; type?: string }>;
        apple?: Array<{ url: string; sizes?: string; type?: string }>;
      };
      expect(icons?.apple).toEqual([
        { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
      ]);
      expect(icons?.icon).toEqual([
        { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ]);
      expect(fs.existsSync(path.join(PUBLIC_DIR, "apple-touch-icon.png"))).toBe(true);

      const layoutSource = fs.readFileSync(
        path.join(ROOT_DIR, "src/app/layout.tsx"),
        "utf-8",
      );
      expect(layoutSource).toContain("ServiceWorkerRegister");
      expect(layoutSource).toContain("<ServiceWorkerRegister />");
    });

    it("GOZS-1441: emite <meta name=\"gozs-build\"> con NEXT_PUBLIC_GIT_COMMIT_SHA y, sin SHA, con sin-build", async () => {
      try {
        vi.resetModules();
        vi.stubEnv("NEXT_PUBLIC_GIT_COMMIT_SHA", "abc1234");
        const conSha = await import("@/app/layout");
        expect(conSha.metadata.other?.["gozs-build"]).toBe("abc1234");

        vi.resetModules();
        vi.stubEnv("NEXT_PUBLIC_GIT_COMMIT_SHA", "");
        const sinSha = await import("@/app/layout");
        expect(sinSha.metadata.other?.["gozs-build"]).toBe("sin-build");
        expect(sinSha.metadata.other?.["apple-mobile-web-app-capable"]).toBe("yes");
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    });

    async function runServiceWorkerRegisterMount(nodeEnv: string) {
      vi.stubEnv("NODE_ENV", nodeEnv);
      const registerMock = vi.fn().mockResolvedValue({ scope: "/" });
      const requestPermissionMock = vi.fn();
      // ADR-007 T07 (GOZS-1545): el componente carga el módulo con `import()`; se espía la misma
      // instancia que va a recibir (el registro de módulos puede haberse reiniciado entre tests).
      // GOZS-1593: el registro vive en `sw-registro`, fuera del módulo de push.
      const swRegistro = await import("@/lib/sw-registro");
      const registerSpy = vi.spyOn(swRegistro, "registerServiceWorker");

      const originalWindow = (globalThis as any).window;
      const originalNavigator = globalThis.navigator;
      const originalNotification = (globalThis as any).Notification;

      (globalThis as any).window = {};
      Object.defineProperty(globalThis, "navigator", {
        value: { serviceWorker: { register: registerMock } },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "Notification", {
        value: { permission: "default", requestPermission: requestPermissionMock },
        configurable: true,
        writable: true,
      });

      const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prevDispatcher = internals.H;
      const pendingEffects: Array<() => void> = [];
      internals.H = {
        useEffect: (cb: () => void) => {
          pendingEffects.push(cb);
        },
      };

      try {
        const rendered = ServiceWorkerRegister();
        expect(rendered).toBeNull();
        for (const runEffect of pendingEffects) {
          runEffect();
        }
        // ADR-007 T07 (GOZS-1545): el registro baja con `import()` diferido; se drena antes de verificar.
        for (let i = 0; i < 3; i++) {
          await Promise.resolve();
          await vi.dynamicImportSettled();
        }
        return { registerMock, requestPermissionMock, registerSpy };
      } finally {
        internals.H = prevDispatcher;
        vi.unstubAllEnvs();
        if (originalWindow === undefined) {
          delete (globalThis as any).window;
        } else {
          (globalThis as any).window = originalWindow;
        }
        Object.defineProperty(globalThis, "navigator", {
          value: originalNavigator,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(globalThis, "Notification", {
          value: originalNotification,
          configurable: true,
          writable: true,
        });
      }
    }

    it("ServiceWorkerRegister invoca registerServiceWorker() al montarse en producción sin pedir permisos de notificación", async () => {
      const { registerMock, requestPermissionMock, registerSpy } =
        await runServiceWorkerRegisterMount("production");

      expect(registerSpy).toHaveBeenCalledTimes(1);
      expect(registerMock).toHaveBeenCalledWith("/sw.js", { scope: "/" });
      expect(requestPermissionMock).not.toHaveBeenCalled();
    });

    it("ServiceWorkerRegister NO invoca registerServiceWorker() cuando NODE_ENV !== 'production'", async () => {
      const { registerMock, registerSpy } =
        await runServiceWorkerRegisterMount("development");

      expect(registerSpy).not.toHaveBeenCalled();
      expect(registerMock).not.toHaveBeenCalled();
    });
  });

  describe("3. public/sw.js (push, notificationclick y estrategia offline segura)", () => {
    it("conserva listeners push y notificationclick y registra install, activate, fetch y message", () => {
      const { oyentes } = crearEntornoSw();

      for (const tipo of ["install", "activate", "fetch", "push", "notificationclick", "message"]) {
        expect(oyentes.has(tipo)).toBe(true);
      }
    });

    it("en install pre-cachea íconos esenciales sin fallar si un asset opcional falla", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/manifest.json", respuestaSw("{}"));
      e.red.rutas.set("/icon-192.png", respuestaSw("png"));
      e.red.fallan.add("/apple-touch-icon.png");

      await e.disparar("install");

      const fijos = e.almacenes.get(CACHE_FIJOS);
      expect(fijos).toBeDefined();
      expect(fijos!.has("/manifest.json")).toBe(true);
      expect(fijos!.has("/icon-192.png")).toBe(true);
      expect(fijos!.has("/apple-touch-icon.png")).toBe(false);
      expect(e.self.skipWaiting).toHaveBeenCalledTimes(1);
    });

    it("en activate borra el caché fijo del SW anterior (gozs-shell-v1) y conserva los actuales y los de estáticos", async () => {
      const e = crearEntornoSw();
      for (const nombre of ["gozs-shell-v0", "gozs-shell-v1", CACHE_DOCS, CACHE_FIJOS, "gozs-static-b1", "unrelated-cache"]) {
        e.almacenes.set(nombre, new Map());
      }

      await e.disparar("activate");

      expect(e.almacenes.has("gozs-shell-v0")).toBe(false);
      expect(e.almacenes.has("gozs-shell-v1")).toBe(false);
      expect(e.almacenes.has(CACHE_DOCS)).toBe(true);
      expect(e.almacenes.has(CACHE_FIJOS)).toBe(true);
      expect(e.almacenes.has("gozs-static-b1")).toBe(true);
      expect(e.almacenes.has("unrelated-cache")).toBe(true);
      expect(e.self.clients.claim).toHaveBeenCalledTimes(1);
    });

    it("excluye del caché /api/, /auth/, /rest/, Supabase, POST y orígenes externos", () => {
      const { oyentes } = crearEntornoSw();
      const onFetch = oyentes.get("fetch")!;

      const excludedRequests = [
        { url: "https://gozster.app/api/health", method: "GET", mode: "cors" },
        { url: "https://gozster.app/auth/callback", method: "GET", mode: "navigate" },
        { url: "https://gozster.app/rest/v1/rutinas", method: "GET", mode: "cors" },
        { url: "https://gozster.app/supabase/storage", method: "GET", mode: "cors" },
        { url: "https://xyz.supabase.co/rest/v1/series", method: "GET", mode: "cors" },
        { url: "https://cdn.external.dev/icon-192.png", method: "GET", mode: "cors" },
        { url: "https://gozster.app/athlete", method: "POST", mode: "navigate" },
        { url: "https://gozster.app/_next/static/chunks/a.js", method: "POST", mode: "cors" },
      ];

      for (const req of excludedRequests) {
        const respondWith = vi.fn();
        onFetch({ request: req, respondWith, waitUntil: vi.fn() });
        expect(respondWith).not.toHaveBeenCalled();
      }
    });

    it("navegación a /athlete con documento guardado: responde desde caché sin esperar a la red", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");

      // La red queda colgada (Slow 3G): la respuesta igual sale del caché.
      e.red.colgada = true;
      const { respuesta } = e.navegarSinEsperarFondo("/athlete");
      const tope = new Promise<never>((_, rechazar) =>
        setTimeout(() => rechazar(new Error("la respuesta esperó a la red")), 1_000),
      );
      expect(await textoDe(await Promise.race([respuesta!, tope]))).toMatch(/b1/);
    });

    it("/_next/static/ se sirve de caché sin revalidar; .woff2 y PNG siguen stale-while-revalidate en el caché fijo", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["app"])));
      e.red.rutas.set("/_next/static/chunks/app.js", respuestaSw("APP"));
      e.red.rutas.set("/fonts/inter.woff2", respuestaSw("FONT"));
      e.red.rutas.set("/icon-512.png", respuestaSw("PNG"));
      await e.navegar("/athlete");
      e.red.pedidos.length = 0;

      expect(await textoDe(await e.navegar("/_next/static/chunks/app.js", { modo: "no-cors" }))).toBe("APP");
      expect(e.red.pedidos).toEqual([]);

      await e.navegar("/fonts/inter.woff2", { modo: "no-cors" });
      await e.navegar("/icon-512.png", { modo: "no-cors" });
      expect(e.almacenes.get(CACHE_FIJOS)?.has("/fonts/inter.woff2")).toBe(true);
      expect(e.almacenes.get(CACHE_FIJOS)?.has("/icon-512.png")).toBe(true);
    });
  });

  describe("4. GOZS-1441 (T-10): shell de /athlete desde caché con reemplazo atómico por build", () => {
    it("primera visita: primero red; guarda el documento y sus estáticos en el caché de su build", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a", "b"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      e.red.rutas.set("/_next/static/chunks/b.js", respuestaSw("B"));

      const r = await e.navegar("/athlete");

      expect(await textoDe(r)).toMatch(/b1/);
      expect([...e.almacenes.get("gozs-static-b1")!.keys()].sort()).toEqual([
        "/_next/static/chunks/a.js",
        "/_next/static/chunks/b.js",
      ]);
      expect(e.almacenes.get(CACHE_DOCS)!.has("/athlete")).toBe(true);
    });

    it("primera visita: un chunk que la página pide mientras el documento se guarda queda en el caché de su build y sobrevive a la limpieza", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      e.red.rutas.set("/_next/static/chunks/pestana.js", respuestaSw("PESTANA"));

      const primera = e.navegarSinEsperarFondo("/athlete");
      await primera.respuesta;
      // Prefetch de otra pestaña antes de que termine de guardarse el documento.
      await e.navegar("/_next/static/chunks/pestana.js", { modo: "no-cors" });
      for (let i = 0; i < primera.pendientes.length; i++) await primera.pendientes[i];

      e.red.caida = true;
      await e.navegar("/athlete"); // sirve del caché y limpia builds sin uso
      expect(e.almacenes.has("gozs-static-sin-build")).toBe(false);
      expect(await textoDe(await e.navegar("/_next/static/chunks/pestana.js", { modo: "no-cors" }))).toBe("PESTANA");
    });

    it("lo pedido por la página que el SW tomó sin documento guardado pasa al caché del build al guardar el primero", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      e.red.rutas.set("/_next/static/chunks/pestana.js", respuestaSw("PESTANA"));

      // La página de la primera carga (sin controlar) quedó tomada por clients.claim y hace prefetch.
      await e.navegar("/_next/static/chunks/pestana.js", { modo: "no-cors" });
      await e.navegar("/athlete");
      e.red.caida = true;
      await e.navegar("/athlete");

      expect(e.almacenes.has("gozs-static-sin-build")).toBe(false);
      expect(await textoDe(await e.navegar("/_next/static/chunks/pestana.js", { modo: "no-cors" }))).toBe("PESTANA");
    });

    it("apertura repetida: responde desde caché aunque la red esté caída y los estáticos no se vuelven a pedir", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");
      e.red.caida = true;
      e.red.pedidos.length = 0;

      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b1/);
      expect(await textoDe(await e.navegar("/_next/static/chunks/a.js", { modo: "no-cors" }))).toBe("A");
      // Solo el intento de revalidación del documento; ningún estático.
      expect(e.red.pedidos).toEqual(["/athlete"]);
    });

    it("deploy nuevo: la apertura sirve el shell viejo completo, guarda el nuevo y la siguiente (sin señal) ya es el nuevo", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");

      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", ["c"])));
      e.red.rutas.delete("/_next/static/chunks/a.js"); // Vercel ya no sirve los archivos del deploy viejo
      e.red.rutas.set("/_next/static/chunks/c.js", respuestaSw("C"));

      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b1/);
      expect(await textoDe(await e.navegar("/_next/static/chunks/a.js", { modo: "no-cors" }))).toBe("A");

      e.red.caida = true;
      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b2/);
      expect(await textoDe(await e.navegar("/_next/static/chunks/c.js", { modo: "no-cors" }))).toBe("C");
      expect(e.almacenes.has("gozs-static-b1")).toBe(false);
    });

    it("GOZS-1593 TRAMPA: deploy nuevo guardado completo → avisa a la página el build nuevo (sin recargarla)", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");
      e.mensajes.length = 0;

      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", ["c"])));
      e.red.rutas.set("/_next/static/chunks/c.js", respuestaSw("C"));
      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b1/);

      expect(e.mensajes).toEqual([{ type: "gozs:version-guardada", build: "b2" }]);
    });

    it("GOZS-1593: si el shell nuevo no se pudo guardar completo, no avisa versión nueva", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");
      e.mensajes.length = 0;

      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", ["c"]))); // c.js responde 404
      await e.navegar("/athlete");

      expect(e.mensajes).toEqual([]);
    });

    it("GOZS-1593: gozs:listo de una página de /athlete repite el build guardado (el aviso pudo llegar antes de montar)", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", [])));
      await e.navegar("/athlete");

      const pagina = vi.fn();
      await e.disparar("message", {
        data: { type: "gozs:listo" },
        source: { url: `${ORIGEN_SW}/athlete/historial`, postMessage: pagina },
      });
      expect(pagina).toHaveBeenCalledWith({ type: "gozs:version-guardada", build: "b2" });
    });

    it("TRAMPA: si un estático del shell nuevo no baja, el documento guardado no se reemplaza", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["a"])));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");

      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", ["c"]))); // c.js responde 404
      await e.navegar("/athlete");

      e.red.caida = true;
      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b1/);
      expect(await textoDe(await e.navegar("/_next/static/chunks/a.js", { modo: "no-cors" }))).toBe("A");
    });

    it("TRAMPA: revalidación redirigida a /login: no guarda el login como shell y avisa gozs:sin-sesion a la página", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");

      e.red.rutas.set(
        "/athlete",
        respuestaSw("<html>login</html>", { redirected: true, url: `${ORIGEN_SW}/login?redirectTo=%2Fathlete` }),
      );
      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b1/);
      expect(e.mensajes).toEqual([{ type: "gozs:sin-sesion" }]);

      e.red.caida = true;
      const offline = await textoDe(await e.navegar("/athlete"));
      expect(offline).toMatch(/b1/);
      expect(offline).not.toMatch(/login/);
    });

    it("TRAMPA: si la página no escuchaba cuando llegó el aviso, gozs:listo lo repite; una revalidación con sesión lo apaga", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");
      e.red.rutas.set(
        "/athlete",
        respuestaSw("<html>login</html>", { redirected: true, url: `${ORIGEN_SW}/login?redirectTo=%2Fathlete` }),
      );
      await e.navegar("/athlete");

      const pagina = vi.fn();
      await e.disparar("message", { data: { type: "gozs:listo" }, source: { postMessage: pagina } });
      expect(pagina).toHaveBeenCalledWith({ type: "gozs:sin-sesion" });

      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");
      const otraPagina = vi.fn();
      await e.disparar("message", { data: { type: "gozs:listo" }, source: { postMessage: otraPagina } });
      expect(otraPagina).not.toHaveBeenCalled();
    });

    it("la revalidación pide el documento con redirect: follow (no reutiliza el Request de navegación, que no sigue redirecciones)", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");
      e.red.llamadas.length = 0;

      await e.navegar("/athlete");

      const revalidacion = e.red.llamadas.find((l) => l.ruta === "/athlete");
      expect(revalidacion).toBeDefined();
      expect(revalidacion!.modo).not.toBe("navigate");
      expect(revalidacion!.init?.cache).toBe("no-store");
    });

    it("no intercepta /api, /auth, /rest, supabase, otros métodos ni las secciones de Studio o /login", async () => {
      const e = crearEntornoSw();
      // GOZS-1560 (T10b): el documento de /studio (Inicio) sí se sirve desde caché; las secciones no.
      for (const ruta of ["/api/x", "/auth/v1/user", "/rest/v1/perfiles", "/algo-supabase", "/studio/agenda", "/login"]) {
        expect(await e.navegar(ruta)).toBeNull();
      }
    });

    // GOZS-1560 (T10b): el documento de /studio se sirve desde caché como el de /athlete.
    it("GOZS-1560: navegación a /studio con documento guardado responde desde caché sin esperar a la red y revalida", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/studio", respuestaSw(htmlShell("s1", [])));
      // Primera visita: primero red, y queda guardado.
      expect(await textoDe(await e.navegar("/studio"))).toMatch(/s1/);

      e.red.colgada = true;
      const { respuesta } = e.navegarSinEsperarFondo("/studio");
      const tope = new Promise<never>((_, rechazar) =>
        setTimeout(() => rechazar(new Error("la respuesta esperó a la red")), 1_000),
      );
      expect(await textoDe(await Promise.race([respuesta!, tope]))).toMatch(/s1/);
      // La revalidación salió con un pedido nuevo (no el de navegación).
      expect(e.red.llamadas.filter((l) => l.ruta === "/studio" && l.init?.cache === "no-store").length).toBeGreaterThan(0);
    });

    it("GOZS-1560: /studio nunca responde con el armazón de /athlete (sin documento propio va a la red)", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      e.red.rutas.set("/studio", respuestaSw(htmlShell("s1", [])));
      await e.navegar("/athlete");
      e.red.pedidos.length = 0;
      expect(await textoDe(await e.navegar("/studio"))).toMatch(/s1/);
      expect(e.red.pedidos).toContain("/studio");
    });

    it("GOZS-1560 (R-01): tras cerrar sesión (cerrarSesion borra todos los cachés) /studio vuelve a ir a la red", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/studio", respuestaSw(htmlShell("s1", [])));
      await e.navegar("/studio");
      e.almacenes.clear();
      e.red.rutas.set("/studio", respuestaSw(htmlShell("s2", [])));
      e.red.pedidos.length = 0;
      expect(await textoDe(await e.navegar("/studio"))).toMatch(/s2/);
      expect(e.red.pedidos).toContain("/studio");
    });

    it("ruta interna sin documento propio usa el shell de /athlete sin señal", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");
      e.red.caida = true;

      expect(await textoDe(await e.navegar("/athlete/historial"))).toMatch(/b1/);
    });

    it("un estático compartido por dos builds queda en el caché del build nuevo y sobrevive a la limpieza del viejo", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", ["framework", "a"])));
      e.red.rutas.set("/_next/static/chunks/framework.js", respuestaSw("FW"));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");

      // Deploy nuevo: el chunk con el mismo hash se reutiliza; Vercel sigue sirviéndolo, pero no hace falta pedirlo.
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", ["framework", "c"])));
      e.red.rutas.set("/_next/static/chunks/c.js", respuestaSw("C"));
      await e.navegar("/athlete");

      e.red.caida = true;
      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b2/);
      expect(e.almacenes.has("gozs-static-b1")).toBe(false);
      expect(await textoDe(await e.navegar("/_next/static/chunks/framework.js", { modo: "no-cors" }))).toBe("FW");
    });

    it("sin <meta gozs-build> el documento cae en gozs-static-sin-build", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(`<html><head><script src="/_next/static/chunks/a.js"></script></head><body>local</body></html>`));
      e.red.rutas.set("/_next/static/chunks/a.js", respuestaSw("A"));
      await e.navegar("/athlete");

      expect(e.almacenes.get("gozs-static-sin-build")?.has("/_next/static/chunks/a.js")).toBe(true);
    });

    it("gozs:descartar-shell borra los documentos guardados y confirma por el puerto; la próxima navegación va a la red", async () => {
      const e = crearEntornoSw();
      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b1", [])));
      await e.navegar("/athlete");

      const confirmado = vi.fn();
      await e.disparar("message", { data: { type: "gozs:descartar-shell" }, ports: [{ postMessage: confirmado }] });

      expect(e.almacenes.has(CACHE_DOCS)).toBe(false);
      expect(confirmado).toHaveBeenCalledTimes(1);

      e.red.rutas.set("/athlete", respuestaSw(htmlShell("b2", [])));
      e.red.pedidos.length = 0;
      expect(await textoDe(await e.navegar("/athlete"))).toMatch(/b2/);
      expect(e.red.pedidos[0]).toBe("/athlete");
    });
  });
});
