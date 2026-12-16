/**
 * ADR-007 T06b (GOZS-1554) · Volver a Cobros y Auditoría sin `_rsc` ni esqueleto, e intención en las
 * 5 pestañas del riel.
 *
 * Dogfood `t06r2-20261216T020834`: la segunda visita a Cobros y a Auditoría tardaba ~700 ms, con
 * esqueleto y un `_rsc` nuevo, porque sus páginas eran Server Components que leían Supabase con
 * cookies (ruta dinámica: el router no la guarda, `staleTimes.dynamic = 0`). Ahora la página es
 * armazón estático, los datos los lee el navegador y la segunda visita pinta los de la primera.
 */

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

const mocks = vi.hoisted(() => {
  let cookieUserId: string | null = null;
  const rpcs: string[] = [];
  const tablas: string[] = [];
  const query = (tabla: string) => {
    tablas.push(tabla);
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    for (const m of ["select", "eq", "neq", "in", "gte", "lte", "lt", "gt", "or", "order", "limit", "range", "is", "not"]) {
      chain[m] = self;
    }
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.single = async () => ({ data: null, error: null });
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(ok);
    return chain;
  };
  const client = {
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getUser: vi.fn(async () => ({ data: { user: cookieUserId ? { id: cookieUserId } : null }, error: null })),
      getSession: vi.fn(async () => ({
        data: { session: cookieUserId ? { user: { id: cookieUserId } } : null },
        error: null,
      })),
    },
    rpc: vi.fn(async (nombre: string) => {
      rpcs.push(nombre);
      if (nombre === "sync_studio") return { data: { sin_cambios: true, versiones: {}, bloques: {} }, error: null };
      if (nombre === "vista_pagos") return { data: { filas: [], cursor: null }, error: null };
      if (nombre === "vista_auditoria") {
        return {
          data: {
            filas: [
              {
                id: "a1",
                entidad: "contrataciones",
                entidad_id: "c1",
                accion: "EXTENSION_EXCEPCIONAL",
                motivo: "Lesion documentada GOZS-1554",
                valores_anteriores: { estado: "VIGENTE" },
                valores_nuevos: { estado: "VIGENTE" },
                created_at: "2026-12-10T15:00:00Z",
                autor_nombre: "Profe Auditada",
              },
            ],
            siguiente: null,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    }),
    from: vi.fn((tabla: string) => query(tabla)),
  };
  const routerPrefetch = vi.fn();
  return {
    pathname: "/studio",
    client,
    rpcs,
    tablas,
    routerPrefetch,
    createClientServidor: vi.fn(),
    getCookieUserId: () => cookieUserId,
    setCookieUserId: (id: string | null) => {
      cookieUserId = id;
    },
  };
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: mocks.routerPrefetch }),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: mocks.client }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: (...a: unknown[]) => mocks.createClientServidor(...a) }));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return { ...actual, leerUsuarioIdDesdeCookieSupabase: vi.fn(() => mocks.getCookieUserId()) };
});

// El riel de vidrio se reemplaza por uno que solo guarda los destinos que le pasa el armazón real.
const rielCapturado = vi.hoisted(() => ({ grupos: [] as Array<{ destinos: Array<Record<string, unknown>> }> }));
vi.mock("@/components/coach/glass/studio-rail", () => ({
  StudioRail: ({ grupos }: { grupos: typeof rielCapturado.grupos }) => {
    rielCapturado.grupos = grupos;
    return null;
  },
}));

import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { CobrosStudioCliente } from "@/components/coach/secciones/cobros-studio";
import { AuditoriaStudio } from "@/components/coach/secciones/auditoria-studio";
import { olvidarSeccionesCacheadas } from "@/components/coach/secciones/use-seccion-cacheada";
import { StudioShell } from "@/components/coach/studio-shell";
import { precargarVidrio, ProveedorVidrio } from "@/components/coach/glass";
import { guardarSnapshotStudio, olvidarVigiliaSnapshotStudio, precargarSnapshotStudio, purgarSnapshotStudio } from "@/lib/studio-snapshot-cache";
import { olvidarIntencionStudio } from "@/lib/intencion-studio";
import { SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { resetearHidratacionStudio } from "@/lib/studio-hidratacion";
import { resolverPaginaServidor } from "@/__tests__/helpers/pagina-servidor";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";

(globalThis as unknown as { React: typeof React }).React = React;

function crearCacheStorageMemoria() {
  const buckets = new Map<string, Map<string, Response>>();
  return {
    open: async (name: string) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const map = buckets.get(name)!;
      return {
        match: async (k: string) => map.get(k)?.clone() ?? undefined,
        put: async (k: string, resp: Response) => {
          map.set(k, resp.clone());
        },
        delete: async (k: string) => map.delete(k),
        keys: async () => [...map.keys()].map((u) => new Request(`https://gozster.local${u}`)),
      };
    },
    delete: async (name: string) => buckets.delete(name),
    has: async (name: string) => buckets.has(name),
    keys: async () => [...buckets.keys()],
  } as unknown as CacheStorage;
}

const COACH_ID = "00000000-0000-4000-8000-0000000c1554";

const snapshot = {
  esquema: 1,
  userId: COACH_ID,
  guardadoEn: 1_700_000_000_000,
  versiones: { perfil: "vp-1" },
  perfil: { user_id: COACH_ID, rol: "ADMIN", nombre_completo: "Coach Vuelve", acceso_financiero: true },
  staff: [],
  planes_membresia: [],
  contadores: { todos: 0, activos: 0, nuevos: 0, al_dia: 0, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
  directorio_p1: { filas: [], siguiente: null },
};

/**
 * El proveedor vive en el layout y no se desmonta al cambiar de pestaña: se monta una vez y solo
 * cambia la sección (otra `key` = la sección se monta de cero, como al volver a la ruta).
 */
function conProveedor(seccion: React.ReactNode) {
  return <StudioLocalFirstProvider>{seccion}</StudioLocalFirstProvider>;
}

function OtraPestana() {
  return <div data-testid="otra-pestana">Inicio</div>;
}

describe("ADR-007 T06b (GOZS-1554) · Volver a Cobros y Auditoría", () => {
  beforeEach(async () => {
    mocks.setCookieUserId(COACH_ID);
    mocks.rpcs.length = 0;
    mocks.tablas.length = 0;
    mocks.createClientServidor.mockReset();
    (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
    olvidarVigiliaSnapshotStudio();
    await purgarSnapshotStudio();
    olvidarSeccionesCacheadas();
    resetearHidratacionStudio();
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
    await guardarSnapshotStudio(snapshot as Parameters<typeof guardarSnapshotStudio>[0]);
    await precargarSnapshotStudio(COACH_ID);
  });

  it.each([
    ["cobros", () => import("@/app/(coach)/studio/cobros/page")],
    ["auditoria", () => import("@/app/(coach)/studio/auditoria/page")],
  ])("GIVEN la página /studio/%s THEN es armazón estático: no lee Supabase en el servidor (la ruta no pide _rsc al volver)", async (ruta, cargar) => {
    // GOZS-1559: la página pinta lo suyo con la URL de su ruta (`SeccionCliente`).
    mocks.pathname = `/studio/${ruta}`;
    const { default: Pagina } = (await cargar()) as unknown as { default: (p?: unknown) => unknown };
    const elemento = await resolverPaginaServidor(Pagina({ searchParams: Promise.resolve({}) }));
    expect(mocks.createClientServidor).not.toHaveBeenCalled();
    // El HTML que sale de la página no trae datos de nadie: solo el marcador de carga local.
    const html = renderToStaticMarkup(<StudioLocalFirstProvider>{elemento as React.ReactElement}</StudioLocalFirstProvider>);
    expect(html).toContain('data-testid="studio-carga-local"');
    expect(html).not.toContain('data-testid="studio-loading-skeleton"');
    expect(html).not.toContain("Coach Vuelve");
  });

  it.each([
    ["Cobros", (k: string) => <CobrosStudioCliente key={k} />, "cobros-kpis", "vista_pagos", "Cobros"],
    ["Auditoría", (k: string) => <AuditoriaStudio key={k} />, "auditoria-cambios-panel", "vista_auditoria", "Historial de cambios"],
  ] as const)(
    "GIVEN un coach que ya visitó %s WHEN vuelve a esa pestaña THEN el contenido está en el primer render, sin esqueleto ni otra pestaña, y dentro de la ventana de frescura no relee (GOZS-1559)",
    async (_nombre, seccion, contenido, rpc, titulo) => {
      const vista = render(conProveedor(seccion("visita-1")));
      // Primera visita de la sesión: el armazón de la sección (su h1 y la estructura) hasta que llegan
      // los datos del navegador; no el esqueleto genérico de Studio (GOZS-1567).
      const armazon = vista.queryByTestId("seccion-armazon-cargando");
      expect(armazon).not.toBeNull();
      expect(armazon?.querySelector("h1")?.textContent).toBe(titulo);
      expect(vista.queryByTestId("studio-loading-skeleton")).toBeNull();
      await vi.waitFor(() => expect(vista.queryByTestId(contenido)).not.toBeNull());
      expect(mocks.rpcs).toContain(rpc);

      vista.rerender(conProveedor(<OtraPestana />));
      expect(vista.queryByTestId("otra-pestana")).not.toBeNull();

      mocks.rpcs.length = 0;
      vista.rerender(conProveedor(seccion("visita-2")));
      // Segunda visita: en el render síncrono, sin `await`, ya está el contenido, sin esqueleto
      // ni marcador de carga, y sin restos de la pestaña anterior.
      expect(vista.queryByTestId(contenido)).not.toBeNull();
      expect(vista.queryByTestId("studio-loading-skeleton")).toBeNull();
      expect(vista.queryByTestId("studio-carga-local")).toBeNull();
      expect(vista.queryByTestId("otra-pestana")).toBeNull();
      // GOZS-1559: la lectura de la primera visita sigue fresca, así que la vuelta no relee.
      await Promise.resolve();
      expect(mocks.rpcs).not.toContain(rpc);

      // Vencida la ventana de frescura, la vuelta revalida desde el navegador (no `_rsc`) sin esqueleto.
      vista.rerender(conProveedor(<OtraPestana />));
      const ahora = Date.now();
      const reloj = vi.spyOn(Date, "now").mockReturnValue(ahora + SECCION_STUDIO_FRESCURA_MS + 1);
      try {
        vista.rerender(conProveedor(seccion("visita-3")));
        expect(vista.queryByTestId(contenido)).not.toBeNull();
        await vi.waitFor(() => expect(mocks.rpcs).toContain(rpc));
        expect(vista.queryByTestId(contenido)).not.toBeNull();
        expect(vista.queryByTestId("studio-loading-skeleton")).toBeNull();
      } finally {
        reloj.mockRestore();
      }
      expect(mocks.createClientServidor).not.toHaveBeenCalled();
      vista.unmount();
    },
  );

  it("TRAMPA R-01 · GIVEN Coach A visitó Auditoría WHEN cierra sesión y entra Coach B THEN B no ve el historial guardado de A", async () => {
    const vista = render(conProveedor(<AuditoriaStudio key="a" />));
    await vi.waitFor(() => expect(vista.container.textContent).toContain("Profe Auditada"));
    vista.unmount();

    // SIGNED_OUT / cerrarSesion(): avanza la generación de `gozs-studio-snapshot-v1`.
    await purgarSnapshotStudio();
    const B = "00000000-0000-4000-8000-0000000c0b0b";
    mocks.setCookieUserId(B);
    const rpcOriginal = mocks.client.rpc.getMockImplementation()!;
    mocks.client.rpc.mockImplementation(async (nombre: string) => {
      mocks.rpcs.push(nombre);
      return { data: nombre === "vista_auditoria" ? { filas: [], siguiente: null } : null, error: null };
    });
    try {
      const b = render(conProveedor(<AuditoriaStudio key="b" />));
      await vi.waitFor(() => expect(mocks.rpcs).toContain("vista_auditoria"));
      expect(b.container.textContent).not.toContain("Profe Auditada");
      b.unmount();
    } finally {
      mocks.client.rpc.mockImplementation(rpcOriginal);
    }
  });
});

describe("ADR-007 T06b (GOZS-1554) · Intención en las 5 pestañas de studio-rail", () => {
  beforeEach(async () => {
    mocks.routerPrefetch.mockClear();
    olvidarIntencionStudio();
    // Con el vidrio prendido el armazón lee su módulo con `React.use`: ya cargado, no suspende.
    await precargarVidrio();
  });

  it.each([
    ["inicio", "/studio/agenda", "/studio"],
    ["rutinas", "/studio", "/studio/rutinas"],
    ["agenda", "/studio", "/studio/agenda"],
    ["cobros", "/studio", "/studio/cobros"],
    ["auditoria", "/studio", "/studio/auditoria"],
  ])("GIVEN el puntero sobre la pestaña %s WHEN hay hover o pointerdown THEN se precarga su ruta", async (id, desde, ruta) => {
    // El armazón está en otra sección: una pestaña no se precarga a sí misma.
    mocks.pathname = desde;
    renderToStaticMarkup(
      <ProveedorVidrio activo>
        <StudioShell>
          <div />
        </StudioShell>
      </ProveedorVidrio>,
    );
    const destino = rielCapturado.grupos.flatMap((g) => g.destinos).find((d) => d.id === id);
    expect(destino, `pestaña ${id}`).toBeDefined();
    const onIntencion = destino!.onIntencion as ((e?: { type: string }) => void) | undefined;
    expect(typeof onIntencion, `pestaña ${id} sin onIntencion`).toBe("function");

    // pointerdown: precarga inmediata.
    onIntencion!({ type: "pointerdown" });
    expect(mocks.routerPrefetch).toHaveBeenCalledWith(ruta, { kind: "full" });

    // hover (mouseenter): mismo destino, tras el micro-delay en Agenda.
    olvidarIntencionStudio();
    mocks.routerPrefetch.mockClear();
    vi.useFakeTimers();
    try {
      onIntencion!({ type: "mouseenter" });
      vi.advanceTimersByTime(200);
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.routerPrefetch).toHaveBeenCalledWith(ruta, { kind: "full" });
  });
});
