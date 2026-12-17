/**
 * ADR-007 T06b (GOZS-1554) · Recarga caliente de /studio sin esqueleto.
 *
 * Dogfood `t06r2-20261216T020834` (candidato 2 de la sección 7): con snapshot del mismo `userId`
 * en `gozs-studio-snapshot-v1`, cada recarga pintaba `studio-loading-skeleton` ~200 ms porque la
 * lectura de la Cache API arrancaba en un efecto, después de hidratar todo el árbol.
 *
 * Cada vuelta del bucle es una recarga: `vi.resetModules()` vuelve a evaluar los módulos de Studio
 * como lo hace una página nueva (estado de módulo vacío, stores nuevos), con la misma Cache API.
 * Entre la evaluación del chunk y la hidratación el navegador completa la lectura de la Cache API que
 * arrancó el módulo; acá se espera esa misma promesa. El directorio tiene que estar en el primer render síncrono, sin `await` de por
 * medio, y el esqueleto no se tiene que montar nunca, ni siquiera después de que responda `sync_studio`.
 */

import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

const mocks = vi.hoisted(() => {
  let cookieUserId: string | null = null;
  const rpcsInvocadas: string[] = [];
  const query = () => {
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    for (const m of ["select", "eq", "in", "order", "limit", "not"]) chain[m] = self;
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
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
      rpcsInvocadas.push(nombre);
      if (nombre === "sync_studio") return { data: { sin_cambios: true, versiones: {}, bloques: {} }, error: null };
      return { data: null, error: null };
    }),
    from: vi.fn(() => query()),
  };
  return {
    client,
    rpcsInvocadas,
    getCookieUserId: () => cookieUserId,
    setCookieUserId: (id: string | null) => {
      cookieUserId = id;
    },
  };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: mocks.client }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return { ...actual, leerUsuarioIdDesdeCookieSupabase: vi.fn(() => mocks.getCookieUserId()) };
});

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

const COACH_ID = "00000000-0000-4000-8000-00000000c154";
const ALUMNO_ID = "11111111-1111-4111-8111-111111111154";

const snapshot = {
  esquema: 1,
  userId: COACH_ID,
  guardadoEn: 1_700_000_000_000,
  versiones: { perfil: "vp-1", staff: "vs-1", planes_membresia: "vpm-1", directorio: "vd-1" },
  perfil: { user_id: COACH_ID, rol: "ENTRENADOR", nombre_completo: "Coach Caliente", acceso_financiero: false },
  staff: [{ id: COACH_ID, nombre_completo: "Coach Caliente" }],
  planes_membresia: [],
  contadores: { todos: 1, activos: 1, nuevos: 0, al_dia: 1, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
  directorio_p1: {
    filas: [
      {
        id: ALUMNO_ID,
        nombre_completo: "Bruno Directorio",
        email: "bruno@test.dev",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        estado_cuenta: "ACTIVO",
        profesor_asignado_id: COACH_ID,
        cuota: "AL_DIA",
      },
    ],
    siguiente: null,
  },
};

/**
 * Página nueva: módulos de Studio evaluados de cero, con la Cache API del navegador tal cual quedó.
 * Entre la evaluación del chunk y la hidratación el navegador termina la lectura que arrancó el módulo:
 * acá se espera esa misma lectura (misma promesa, deduplicada por `userId` y generación).
 */
async function cargarModulosDeStudio() {
  vi.resetModules();
  const provider = await import("@/components/coach/studio-local-first-provider");
  const datos = await import("@/components/coach/studio-datos");
  const cache = await import("@/lib/studio-snapshot-cache");
  await cache.precargarSnapshotStudio(mocks.getCookieUserId());
  return { ...provider, ...datos };
}

describe("ADR-007 T06b (GOZS-1554) · Recarga caliente de /studio desde gozs-studio-snapshot-v1", () => {
  beforeEach(() => {
    mocks.setCookieUserId(COACH_ID);
    mocks.rpcsInvocadas.length = 0;
    (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
  });

  it("GIVEN un coach con snapshot propio WHEN recarga /studio 5 veces seguidas THEN studio-loading-skeleton no se monta nunca y el directorio está en el primer render", async () => {
    const cache = await import("@/lib/studio-snapshot-cache");
    expect(await cache.guardarSnapshotStudio(snapshot as Parameters<typeof cache.guardarSnapshotStudio>[0])).toBe(true);

    for (let recarga = 1; recarga <= 5; recarga++) {
      const { StudioLocalFirstProvider, ConDatosStudio, useDatosStudio } = await cargarModulosDeStudio();

      let montajesEsqueleto = 0;
      function Esqueleto() {
        montajesEsqueleto += 1;
        return <div data-testid="studio-loading-skeleton">cargando</div>;
      }
      function Directorio() {
        const d = useDatosStudio();
        return (
          <ul data-testid="directorio">
            {(d?.semillaDirectorio?.pagina.filas ?? []).map((f) => (
              <li key={f.id}>{f.nombre_completo}</li>
            ))}
          </ul>
        );
      }

      const vista = render(
        <StudioLocalFirstProvider>
          <ConDatosStudio respaldo={<Esqueleto />}>
            <Directorio />
          </ConDatosStudio>
        </StudioLocalFirstProvider>,
      );

      // Primer render síncrono: sin `await`, el directorio ya está y el esqueleto no apareció.
      expect(vista.queryByTestId("directorio")?.textContent ?? "", `recarga ${recarga}`).toContain("Bruno Directorio");
      expect(vista.queryByTestId("studio-loading-skeleton"), `recarga ${recarga}`).toBeNull();
      expect(montajesEsqueleto, `recarga ${recarga}: el esqueleto se montó`).toBe(0);

      // `sync_studio` revalida en segundo plano y tampoco trae el esqueleto de vuelta.
      await vi.waitFor(() => expect(mocks.rpcsInvocadas).toContain("sync_studio"));
      await vi.waitFor(() => expect(vista.queryByTestId("directorio")?.textContent ?? "").toContain("Bruno Directorio"));
      expect(montajesEsqueleto, `recarga ${recarga}: el esqueleto se montó tras sync_studio`).toBe(0);

      vista.unmount();
      mocks.rpcsInvocadas.length = 0;
    }
  });
});
