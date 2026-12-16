/**
 * ADR-007 T06 (GOZS-1544) · Escenario Trampa R-01 (commit `test:` primero).
 *
 * En una PC compartida del gimnasio, Coach A (`ADMIN` con finanzas) cierra sesión
 * (o vence su token con `SIGNED_OUT` mientras un `sync_studio` sigue en vuelo) y entra
 * Coach B (`ENTRENADOR` sin `acceso_financiero` global).
 *
 * Verifica:
 * 1. Cambiar de Coach A a Coach B purga `gozs-studio-snapshot-v1` y `leerSnapshotStudio("coach-B")` retorna `null`.
 * 2. Un `SIGNED_OUT` durante un `sync_studio` en vuelo invalida la escritura tardía por generación monotónica.
 * 3. Al montar `StudioLocalFirstProvider` con cookie de Coach B (o tras `SIGNED_OUT`), cualquier
 *    respuesta tardía de `sync_studio` de Coach A se descarta y **0 datos de Coach A** llegan a
 *    `useCoachStudioStore`.
 * 4. `cerrarSesion()` y `resetStores()` purgan `gozs-studio-snapshot-v1` explícitamente antes de redirigir a `/login`.
 */

import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

const mocks = vi.hoisted(() => {
  const authListeners: Array<(event: string, session: { user?: { id?: string } | null } | null) => void> = [];
  let cookieUserId: string | null = null;
  let syncHandler: ((args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>) | null = null;

  const client = {
    auth: {
      onAuthStateChange: vi.fn((cb: (event: string, session: { user?: { id?: string } | null } | null) => void) => {
        authListeners.push(cb);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      getUser: vi.fn(async () => ({ data: { user: cookieUserId ? { id: cookieUserId } : null }, error: null })),
      getSession: vi.fn(async () => ({
        data: { session: cookieUserId ? { user: { id: cookieUserId } } : null },
        error: null,
      })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    rpc: vi.fn(async (nombre: string, args?: Record<string, unknown>) => {
      if (nombre === "sync_studio" && syncHandler) {
        return syncHandler(args);
      }
      return { data: null, error: null };
    }),
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        order: vi.fn(() => ({
          limit: vi.fn(async () => ({ data: [], error: null, count: 0 })),
        })),
        limit: vi.fn(async () => ({ data: [], error: null, count: 0 })),
      })),
    })),
  };

  return {
    authListeners,
    client,
    getCookieUserId: () => cookieUserId,
    setCookieUserId: (id: string | null) => {
      cookieUserId = id;
    },
    setSyncHandler: (fn: typeof syncHandler) => {
      syncHandler = fn;
    },
    emitAuth: (event: string, session: { user?: { id?: string } | null } | null) => {
      for (const cb of [...authListeners]) cb(event, session);
    },
  };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: mocks.client }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return {
    ...actual,
    leerUsuarioIdDesdeCookieSupabase: vi.fn(() => mocks.getCookieUserId()),
  };
});

import {
  guardarSnapshotStudio,
  leerSnapshotStudio,
  NOMBRE_CACHE_STUDIO,
  obtenerGeneracionSnapshotStudio,
  olvidarVigiliaSnapshotStudio,
  purgarSnapshotStudio,
  vigilarSesionSnapshotStudio,
  type StudioSnapshotGuardado,
} from "@/lib/studio-snapshot-cache";
import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { cerrarSesion, resetStores } from "@/lib/session-scope";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import { useDatosStudioSinSuspender } from "@/components/coach/studio-datos";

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

const COACH_A = "00000000-0000-4000-8000-00000000000a";
const COACH_B = "00000000-0000-4000-8000-00000000000b";

const snapshotCoachA: StudioSnapshotGuardado = {
  esquema: 1,
  userId: COACH_A,
  guardadoEn: 1_700_000_000_000,
  versiones: { perfil: "v1-a", staff: "v1-a", planes_membresia: "v1-a", directorio: "v1-a", catalogo: "v1-cat" },
  perfil: {
    user_id: COACH_A,
    rol: "ADMIN",
    nombre_completo: "Coach A Admin",
    acceso_financiero: true,
  },
  staff: [{ id: COACH_A, nombre_completo: "Coach A Admin" }],
  planes_membresia: [{ id: "pm-a-1", nombre: "Plan VIP A", precio: 95000, activo: true }],
  contadores: {
    todos: 42,
    activos: 37,
    nuevos: 3,
    al_dia: 30,
    pendiente: 2,
    debe: 5,
    inactivos: 4,
    baja: 1,
  },
  directorio_p1: {
    filas: [
      {
        id: "alumno-privado-a",
        nombre_completo: "Alumno Secreto A",
        email: "secreto-a@test.dev",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        profesor_asignado_id: COACH_A,
        cuota: "VENCIDA",
      },
    ],
    siguiente: null,
  },
};

const syncRespCoachB = {
  sin_cambios: false,
  versiones: { perfil: "v1-b", staff: "v1-b", planes_membresia: "v1-b", directorio: "v1-b", catalogo: "v1-cat" },
  bloques: {
    perfil: {
      user_id: COACH_B,
      rol: "ENTRENADOR",
      nombre_completo: "Coach B Entrenador",
      acceso_financiero: false,
    },
    staff: [{ id: COACH_B, nombre_completo: "Coach B Entrenador" }],
    planes_membresia: [],
    contadores: { todos: 1, activos: 1, nuevos: 0, al_dia: 1, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
    directorio_p1: {
      filas: [
        {
          id: "alumno-b-1",
          nombre_completo: "Alumno Propio B",
          email: "b@test.dev",
          rol: "ALUMNO",
          estado_membresia: "ACTIVA",
          profesor_asignado_id: COACH_B,
          cuota: null,
        },
      ],
      siguiente: null,
    },
  },
};

describe("ADR-007 T06 · Aislamiento multi-cuenta de snapshot Studio (R-01)", () => {
  beforeEach(async () => {
    mocks.authListeners.length = 0;
    mocks.setCookieUserId(null);
    mocks.setSyncHandler(null);
    mocks.client.rpc.mockClear();
    mocks.client.auth.onAuthStateChange.mockClear();
    (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
    olvidarVigiliaSnapshotStudio();
    await purgarSnapshotStudio();
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
    useRestoDatasetStudio.setState({ resto: null });
  });

  it("ESCENARIO TRAMPA: cambiar de Coach A a Coach B purga el snapshot de A y nunca expone sus datos", async () => {
    const okGuardar = await guardarSnapshotStudio(snapshotCoachA);
    expect(okGuardar).toBe(true);

    const leidoPorB = await leerSnapshotStudio(COACH_B);
    expect(leidoPorB).toBeNull();

    const cache = await caches.open(NOMBRE_CACHE_STUDIO);
    const keys = await cache.keys();
    expect(keys).toHaveLength(0);
  });

  it("ESCENARIO TRAMPA: un SIGNED_OUT durante un sync en vuelo invalida la escritura tardía", async () => {
    const authRef: { cb: ((event: string, session: { user?: { id?: string } | null } | null) => void) | null } = {
      cb: null,
    };
    vigilarSesionSnapshotStudio(
      {
        auth: {
          onAuthStateChange: (cb) => {
            authRef.cb = cb;
          },
        },
      },
      COACH_A,
    );

    const genAntesDelLogout = obtenerGeneracionSnapshotStudio();
    authRef.cb?.("SIGNED_OUT", null);

    const escrito = await guardarSnapshotStudio(snapshotCoachA, genAntesDelLogout);
    expect(escrito).toBe(false);
    expect(await leerSnapshotStudio(COACH_A)).toBeNull();
  });

  it("ESCENARIO TRAMPA: al montar con cookie de Coach B (o tras SIGNED_OUT con sync_studio de Coach A en vuelo), 0 datos de Coach A llegan a useCoachStudioStore", async () => {
    // 1. Coach A dejó su snapshot en Cache API y un sync_studio en vuelo.
    await guardarSnapshotStudio(snapshotCoachA);

    let resolverSyncTardioA!: (v: { data: unknown; error: null }) => void;
    const promesaSyncA = new Promise<{ data: unknown; error: null }>((resolve) => {
      resolverSyncTardioA = resolve;
    });

    mocks.setCookieUserId(COACH_A);
    mocks.setSyncHandler(() => promesaSyncA);

    const vistaA = render(
      <StudioLocalFirstProvider>
        <div>contenido</div>
      </StudioLocalFirstProvider>,
    );

    await vi.waitFor(() => {
      expect(useCoachStudioStore.getState().currentUserId).toBe(COACH_A);
    });

    // Ocurre SIGNED_OUT mientras sync_studio de Coach A sigue en vuelo.
    mocks.emitAuth("SIGNED_OUT", null);

    // Llega la respuesta tardía de Coach A: DEBE descartarse por generación monotónica.
    resolverSyncTardioA({
      data: {
        sin_cambios: false,
        versiones: { perfil: "v2-a", directorio: "v2-a" },
        bloques: {
          perfil: snapshotCoachA.perfil,
          staff: snapshotCoachA.staff,
          planes_membresia: snapshotCoachA.planes_membresia,
          contadores: snapshotCoachA.contadores,
          directorio_p1: snapshotCoachA.directorio_p1,
        },
      },
      error: null,
    });
    await Promise.resolve();
    await Promise.resolve();
    vistaA.unmount();

    // Ningún dato de Coach A debe quedar en Cache API ni en useCoachStudioStore.
    expect(await leerSnapshotStudio(COACH_A)).toBeNull();
    expect(useCoachStudioStore.getState().alumnos.some((a) => a.id === "alumno-privado-a")).toBe(false);

    // 2. Ahora entra Coach B en el mismo navegador: 0 datos de Coach A llegan al store.
    await guardarSnapshotStudio(snapshotCoachA); // incluso si quedara un rastro de A en disco
    mocks.setCookieUserId(COACH_B);
    mocks.setSyncHandler(async () => ({ data: syncRespCoachB, error: null }));

    const vistaB = render(
      <StudioLocalFirstProvider>
        <div>contenido B</div>
      </StudioLocalFirstProvider>,
    );

    await vi.waitFor(() => {
      expect(useCoachStudioStore.getState().currentUserId).toBe(COACH_B);
    });
    vistaB.unmount();

    const estadoB = useCoachStudioStore.getState();
    expect(estadoB.alumnos.map((a) => a.id)).toEqual(["alumno-b-1"]);
    expect(estadoB.alumnos.some((a) => a.id === "alumno-privado-a")).toBe(false);
    expect(estadoB.currentUserRol).toBe("ENTRENADOR");
    expect(useRestoDatasetStudio.getState().resto?.accesoFinanciero).toBe(false);
  });

  it("ESCENARIO TRAMPA: resetStores() y cerrarSesion() purgan gozs-studio-snapshot-v1 antes de redirigir a /login", async () => {
    await guardarSnapshotStudio(snapshotCoachA);
    const genAntes = obtenerGeneracionSnapshotStudio();

    resetStores();
    expect(obtenerGeneracionSnapshotStudio()).toBeGreaterThan(genAntes);
    await vi.waitFor(async () => {
      expect(await caches.has(NOMBRE_CACHE_STUDIO)).toBe(false);
    });

    // Repetir con cerrarSesion(): debe purgar snapshot ANTES de window.location.replace("/login").
    await guardarSnapshotStudio(snapshotCoachA);
    const orden: string[] = [];
    const deleteSpy = vi.spyOn(caches, "delete").mockImplementation(async (name) => {
      if (name === NOMBRE_CACHE_STUDIO) orden.push("purge-snapshot");
      return true;
    });
    const replaceSpy = vi.fn((url: string) => {
      orden.push(`redirect:${url}`);
    });
    vi.stubGlobal("window", { location: { replace: replaceSpy } });
    try {
      await cerrarSesion();
      expect(deleteSpy).toHaveBeenCalledWith(NOMBRE_CACHE_STUDIO);
      expect(replaceSpy).toHaveBeenCalledWith("/login");
      expect(orden.indexOf("purge-snapshot")).toBeGreaterThanOrEqual(0);
      expect(orden.indexOf("purge-snapshot")).toBeLessThan(orden.indexOf("redirect:/login"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("ESCENARIO TRAMPA: USER_CHANGE en la misma pestaña recrea la promesa y re-sincroniza para Coach B (consumidor no suspensivo)", async () => {
    await guardarSnapshotStudio(snapshotCoachA);
    mocks.setCookieUserId(COACH_A);
    mocks.setSyncHandler(async () => ({
      data: { sin_cambios: true, versiones: snapshotCoachA.versiones, bloques: {} },
      error: null,
    }));
    const promesas: Array<Promise<{ userId: string | null }> | null> = [];
    function Sonda() {
      const { datos, promesa } = useDatosStudioSinSuspender();
      promesas.push(promesa);
      return <div data-testid="sonda">{datos?.coachName ?? "sin-datos"}</div>;
    }
    const v = render(
      <StudioLocalFirstProvider>
        <Sonda />
      </StudioLocalFirstProvider>,
    );
    await vi.waitFor(() => expect(v.getByTestId("sonda").textContent).toBe("Coach A Admin"));
    const llamadasAntes = mocks.client.rpc.mock.calls.filter(([n]) => n === "sync_studio").length;
    const promesasAntes = promesas.length;

    // Coach B inicia sesión en otra pestaña: Supabase emite SIGNED_IN con B en esta pestaña.
    mocks.setCookieUserId(COACH_B);
    mocks.setSyncHandler(async () => ({ data: syncRespCoachB, error: null }));
    React.act(() => mocks.emitAuth("SIGNED_IN", { user: { id: COACH_B } }));

    // La promesa que ven los consumidores tras el cambio ya no es la resuelta con Coach A.
    const promesaTrasCambio = promesas.slice(promesasAntes).find((p) => p !== null) ?? null;
    expect(promesaTrasCambio).not.toBeNull();
    await expect(promesaTrasCambio!.then((d) => d.userId)).resolves.toBe(COACH_B);

    // Se re-sincroniza para B sin recargar y se pintan sus datos; nunca los de A.
    await vi.waitFor(() => expect(v.getByTestId("sonda").textContent).toBe("Coach B Entrenador"));
    const llamadasDespues = mocks.client.rpc.mock.calls.filter(([n]) => n === "sync_studio").length;
    expect(llamadasDespues).toBe(llamadasAntes + 1);
    expect(useCoachStudioStore.getState().currentUserId).not.toBe(COACH_A);
    expect(v.container.textContent).not.toContain("Coach A Admin");
    v.unmount();
  });
});
