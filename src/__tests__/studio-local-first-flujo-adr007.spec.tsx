/**
 * ADR-007 T06 (GOZS-1544) · Cobertura completa de Alcance y Gherkin:
 * 1. Hidratación local-first desde Cache API (`gozs-studio-snapshot-v1`) sin spinners + SWR `sync_studio`.
 * 2. Primera visita sin snapshot muestra esqueleto mínimo (`studio-loading-skeleton`) hasta el primer `sync_studio`.
 * 3. Revalidación al volver el foco (`useAlVolverFocoVentana` en `use-volver-foco.ts`).
 * 4. Coordinación de catálogo con `versiones.catalogo` (0 request separado de versión cuando coincide).
 * 5. Shell estático (`ensureStatic`, 0 `force-dynamic` en `src/app/`, archivos servidor eliminados).
 * 6. Mutaciones optimistas + rollback determinista + aviso claro + actualización de snapshot local
 *    (registrar cobro, actualizar perfil/estado de alumno, editar serie/plan).
 * 7. Prefetch por intención (`onPointerDown` / `onMouseEnter`) en tabs de `StudioRail` y ficha de alumno.
 */

import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const mocks = vi.hoisted(() => {
  let cookieUserId: string | null = null;
  let syncHandler: ((args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>) | null = null;
  let fromHandler: ((tabla: string) => unknown) | null = null;
  const tablasConsultadas: string[] = [];
  const rpcsInvocadas: Array<{ nombre: string; args: unknown }> = [];

  const defaultQuery = (tabla: string) => {
    tablasConsultadas.push(tabla);
    if (fromHandler) return fromHandler(tabla);
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    chain.select = self;
    chain.update = self;
    chain.upsert = self;
    chain.delete = self;
    chain.eq = self;
    chain.not = self;
    chain.in = self;
    chain.order = self;
    chain.limit = self;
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
    rpc: vi.fn(async (nombre: string, args?: Record<string, unknown>) => {
      rpcsInvocadas.push({ nombre, args });
      if (nombre === "sync_studio" && syncHandler) return syncHandler(args);
      if (nombre === "registrar_pago" && syncHandler) return syncHandler(args);
      return { data: null, error: null };
    }),
    from: vi.fn((tabla: string) => defaultQuery(tabla)),
  };

  return {
    client,
    tablasConsultadas,
    rpcsInvocadas,
    getCookieUserId: () => cookieUserId,
    setCookieUserId: (id: string | null) => {
      cookieUserId = id;
    },
    setSyncHandler: (fn: typeof syncHandler) => {
      syncHandler = fn;
    },
    setFromHandler: (fn: typeof fromHandler) => {
      fromHandler = fn;
    },
  };
});

// El grupo de botones de vidrio (WebGL + roving focus nativo) no corre en el DOM de prueba: se
// reemplaza por botones planos que reciben las mismas props, para ejercitar el cableado real de
// `Destino` (onMouseEnter / onPointerDown → onIntencion) en StudioRail.
vi.mock("@/components/liquid-glass/glass-button-group", () => ({
  GlassButtonGroup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  GlassButtonGroupItem: ({ reveal: _reveal, children, ...rest }: Record<string, unknown> & { children?: React.ReactNode }) => (
    <button type="button" {...rest}>
      {children}
    </button>
  ),
}));
vi.mock("@/components/liquid-glass/glass-dropdown-menu", () => {
  const Pasa = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return {
    GlassDropdownMenu: Pasa,
    GlassDropdownMenuContent: () => null,
    GlassDropdownMenuItem: () => null,
    GlassDropdownMenuSeparator: () => null,
    GlassDropdownMenuTrigger: Pasa,
  };
});
vi.mock("@/components/liquid-glass/glass-button", () => ({
  GlassButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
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
  olvidarVigiliaSnapshotStudio,
  purgarSnapshotStudio,
  type StudioSnapshotGuardado,
} from "@/lib/studio-snapshot-cache";
import {
  guardarCatalogo,
  olvidarVigiliaCatalogo,
  purgarCatalogoGuardado,
} from "@/lib/catalogo-ejercicios-cache";
import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { ConDatosStudio, useDatosStudio, useDatosStudioSinSuspender } from "@/components/coach/studio-datos";
import { rangoPeriodo } from "@/lib/kpis-negocio";
import { resetearHidratacionStudio } from "@/lib/studio-hidratacion";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import {
  adelantarFichaAlumno,
  olvidarIntencionStudio,
  pedirEnLaIntencion,
  programarIntencionHover,
} from "@/lib/intencion-studio";
import { RielVidrio } from "@/components/coach/glass/vidrio/armazon";
import type { StudioRailDestino } from "@/components/coach/glass/tipos";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { editarPlanOptimista, editarSerieEnRutina } from "@/store/acciones-rutina-studio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { DataTable } from "@/components/ui/data-table";
import type { Ejercicio, EjercicioEnRutina, Perfil, PlanEntrenamiento } from "@/types/database.types";
import { correrIdlePendientes, desinstalarIdleManual, instalarIdleManual, precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { olvidarSyncStudioUnificado, VENTANA_UNIFICACION_MS } from "@/lib/sync-studio-unificado";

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

const COACH_ID = "00000000-0000-4000-8000-00000000c001";
const ALUMNO_ID = "11111111-1111-4111-8111-111111111101";
const PLAN_ID = "22222222-2222-4222-8222-222222222201";
const SERIE_ID = "33333333-3333-4333-8333-333333333301";
const COBRO_ID = "44444444-4444-4444-8444-444444444401";
const CONTRATACION_ID = "55555555-5555-4555-8555-555555555501";

const snapshotBase: StudioSnapshotGuardado = {
  esquema: 1,
  userId: COACH_ID,
  guardadoEn: 1_700_000_000_000,
  versiones: {
    perfil: "vp-1",
    staff: "vs-1",
    planes_membresia: "vpm-1",
    directorio: "vd-1",
    catalogo: "vcat-1",
  },
  perfil: {
    user_id: COACH_ID,
    rol: "ADMIN",
    nombre_completo: "Coach Local First",
    acceso_financiero: true,
  },
  staff: [{ id: COACH_ID, nombre_completo: "Coach Local First" }],
  planes_membresia: [],
  contadores: {
    todos: 1,
    activos: 1,
    nuevos: 0,
    al_dia: 0,
    pendiente: 0,
    debe: 1,
    inactivos: 0,
    baja: 0,
  },
  directorio_p1: {
    filas: [
      {
        id: ALUMNO_ID,
        nombre_completo: "Ana Previa",
        email: "ana@test.dev",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        estado_cuenta: "ACTIVO",
        profesor_asignado_id: COACH_ID,
        cuota: "VENCIDA",
        plan_activo: { id: PLAN_ID, nombre: "Plan Inicial" },
      },
    ],
    siguiente: null,
  },
};

function VistaConsumidora() {
  const datos = useDatosStudio();
  const sinSuspender = useDatosStudioSinSuspender();
  return (
    <div data-testid="vista-consumidora">
      <span>{datos?.coachName ?? ""}</span>
      <span>{datos?.dataset.alumnos[0]?.nombre_completo ?? ""}</span>
      <span data-testid="en-proveedor">{String(sinSuspender.enProveedor)}</span>
    </div>
  );
}

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});
afterEach(() => desinstalarIdleManual());

describe("ADR-007 T06 · Flujo Local-First, SWR, Catálogo, Shell Estático, Mutaciones Optimistas y Prefetch", () => {
  beforeEach(async () => {
    // GOZS-1664: el unificador guarda la última respuesta por cliente; cada test arranca limpio.
    olvidarSyncStudioUnificado();
    mocks.tablasConsultadas.length = 0;
    mocks.rpcsInvocadas.length = 0;
    mocks.setCookieUserId(COACH_ID);
    mocks.setSyncHandler(null);
    mocks.setFromHandler(null);
    mocks.client.rpc.mockClear();
    mocks.client.from.mockClear();
    (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
    olvidarVigiliaSnapshotStudio();
    olvidarVigiliaCatalogo();
    olvidarIntencionStudio();
    await purgarSnapshotStudio();
    await purgarCatalogoGuardado();
    resetearHidratacionStudio();
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  });

  it("GIVEN un coach con snapshot previo en gozs-studio-snapshot-v1 WHEN recarga /studio THEN pinta UI útil de inmediato sin esperar a sync_studio y revalida en background", async () => {
    await guardarSnapshotStudio(snapshotBase);

    // Catálogo guardado con la misma versión que `snapshotBase.versiones.catalogo`
    const ejercicioCache = {
      id: "ej-1",
      nombre: "Sentadilla",
      grupo_muscular: "Piernas",
    } as unknown as Ejercicio;
    await guardarCatalogo(COACH_ID, "vcat-1", [ejercicioCache]);

    let resolverSync!: (v: { data: unknown; error: null }) => void;
    const syncPendiente = new Promise<{ data: unknown; error: null }>((res) => {
      resolverSync = res;
    });
    mocks.setSyncHandler(() => syncPendiente);

    // Stub mínimo de `window` y `document` para probar `useAlVolverFocoVentana` en entorno Node
    const winListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    vi.stubGlobal("window", {
      addEventListener: (ev: string, fn: () => void) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        winListeners.get(ev)?.delete(fn);
      },
      dispatchEvent: (ev: Event) => {
        winListeners.get(ev.type)?.forEach((fn) => fn());
        return true;
      },
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (ev: string, fn: () => void) => {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        docListeners.get(ev)?.delete(fn);
      },
    });

    instalarIdleManual();
    const vista = render(
      <StudioLocalFirstProvider cooldownFocoMs={0}>
        <ConDatosStudio respaldo={<div data-testid="studio-loading-skeleton">cargando</div>}>
          <VistaConsumidora />
        </ConDatosStudio>
      </StudioLocalFirstProvider>,
    );

    try {
      // Antes de que resuelva `sync_studio`, la UI real ya apareció desde Cache API (0 spinners)
      await vi.waitFor(() => {
        expect(vista.queryByTestId("vista-consumidora")).not.toBeNull();
      });
      expect(vista.queryByTestId("studio-loading-skeleton")).toBeNull();
      expect(vista.container.textContent).toContain("Coach Local First");
      expect(vista.container.textContent).toContain("Ana Previa");
      // ADR-007 T07 (GOZS-1545): el catálogo ya no está en el primer paint; la copia local entra en
      // idle y solo después de que termine el `sync_studio` del arranque (un solo viaje).
      expect(useCoachStudioStore.getState().ejercicios).toEqual([]);
      await correrIdlePendientes();
      expect(useCoachStudioStore.getState().ejercicios).toEqual([]);

      // Se envió 1 sola RPC `sync_studio` con las versiones guardadas y 0 requests separados a `ejercicios`
      // GOZS-1560 (OPT-02): más las claves de los bloques del Inicio (null: el snapshot no los tiene).
      expect(mocks.rpcsInvocadas).toEqual([
        {
          nombre: "sync_studio",
          args: {
            p_versiones: {
              ...snapshotBase.versiones,
              dolor_activo: null,
              clases_hoy: null,
              estancados: null,
              kpis_mes: null,
              // Inicio · «Entrenando ahora» y «Actividad» (20261231266000): dos bloques más en el mismo viaje.
              entrenando_ahora: null,
              actividad: null,
              kpis_rango: rangoPeriodo("mes"),
            },
          },
        },
      ]);
      expect(mocks.tablasConsultadas.filter((t) => t === "ejercicios")).toHaveLength(0);

      // Resuelve revalidación en background con sin_cambios: true
      resolverSync({
        data: { sin_cambios: true, versiones: snapshotBase.versiones, bloques: {} },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
      await correrIdlePendientes();
      await vi.waitFor(() => {
        expect(useCoachStudioStore.getState().ejercicios.map((e) => e.id)).toEqual(["ej-1"]);
      });

      // Al volver el foco a la pestaña (`useAlVolverFocoVentana` de `use-volver-foco.ts`), revalida en background
      mocks.setSyncHandler(async () => ({
        data: { sin_cambios: true, versiones: snapshotBase.versiones, bloques: {} },
        error: null,
      }));
      // GOZS-1664: un foco dentro de la ventana de unificación reusa la respuesta del arranque.
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
      await Promise.resolve();
      expect(mocks.rpcsInvocadas.filter((r) => r.nombre === "sync_studio")).toHaveLength(1);
      // Pasada la ventana, el foco sí revalida.
      const ahoraReal = Date.now();
      const reloj = vi.spyOn(Date, "now").mockReturnValue(ahoraReal + VENTANA_UNIFICACION_MS);
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => {
        expect(mocks.rpcsInvocadas.filter((r) => r.nombre === "sync_studio")).toHaveLength(2);
      });
      reloj.mockRestore();
      // Sigue con 0 requests separados a `ejercicios` porque `versiones.catalogo` coincide
      expect(mocks.tablasConsultadas.filter((t) => t === "ejercicios")).toHaveLength(0);
    } finally {
      vista.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("GIVEN primera visita sin snapshot previo WHEN monta StudioLocalFirstProvider THEN muestra esqueleto mínimo y al resolver sync_studio pinta UI y persiste en Cache API", async () => {
    let resolverSync!: (v: { data: unknown; error: null }) => void;
    mocks.setSyncHandler(
      () =>
        new Promise((res) => {
          resolverSync = res;
        }),
    );

    const vista = render(
      <StudioLocalFirstProvider>
        <ConDatosStudio respaldo={<div data-testid="studio-loading-skeleton">cargando</div>}>
          <VistaConsumidora />
        </ConDatosStudio>
      </StudioLocalFirstProvider>,
    );

    // GOZS-1554: mientras se lee la Cache API va un marcador neutro; sin snapshot, entra el esqueleto.
    expect(vista.queryByTestId("studio-carga-local")).not.toBeNull();
    expect(vista.queryByTestId("vista-consumidora")).toBeNull();
    await vi.waitFor(() => {
      expect(vista.queryByTestId("studio-loading-skeleton")).not.toBeNull();
    });
    expect(vista.queryByTestId("studio-carga-local")).toBeNull();
    expect(vista.queryByTestId("vista-consumidora")).toBeNull();

    await vi.waitFor(() => {
      expect(mocks.rpcsInvocadas.some((r) => r.nombre === "sync_studio")).toBe(true);
    });

    resolverSync({
      data: {
        sin_cambios: false,
        versiones: snapshotBase.versiones,
        bloques: {
          perfil: snapshotBase.perfil,
          staff: snapshotBase.staff,
          planes_membresia: [],
          contadores: snapshotBase.contadores,
          directorio_p1: snapshotBase.directorio_p1,
        },
      },
      error: null,
    });

    await vi.waitFor(() => {
      expect(vista.queryByTestId("vista-consumidora")).not.toBeNull();
    });
    expect(vista.queryByTestId("studio-loading-skeleton")).toBeNull();
    expect(vista.container.textContent).toContain("Ana Previa");

    const guardado = await leerSnapshotStudio(COACH_ID);
    expect(guardado?.userId).toBe(COACH_ID);
    expect(guardado?.perfil.nombre_completo).toBe("Coach Local First");
    vista.unmount();
  });

  it("GIVEN shell estático ADR-007 T06 THEN layout declara ensureStatic, hay 0 force-dynamic en src/app/ y no existen archivos servidor retirados", () => {
    const raiz = path.resolve(__dirname, "../..");
    const layout = fs.readFileSync(path.join(raiz, "src/app/(coach)/studio/layout.tsx"), "utf8");
    expect(layout).toContain('export const ensureStatic = "shell"');
    expect(layout).toContain("StudioLocalFirstProvider");

    expect(fs.existsSync(path.join(raiz, "src/components/coach/studio-datos-servidor.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(raiz, "src/components/coach/alumnos-directorio-servidor.ts"))).toBe(false);

    // Verificar 0 ocurrencias de `force-dynamic` en todo `src/app/`
    const appDir = path.join(raiz, "src/app");
    const hallazgos: string[] = [];
    const recorrer = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) recorrer(full);
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
          if (fs.readFileSync(full, "utf8").includes("force-dynamic")) {
            hallazgos.push(path.relative(raiz, full));
          }
        }
      }
    };
    recorrer(appDir);
    expect(hallazgos).toEqual([]);
  });

  it("GIVEN fallo de red en mutación optimista (registrar cobro, editar perfil/estado alumno, editar serie/plan) WHEN falla la RPC THEN revierte al estado exacto previo y muestra aviso claro", async () => {
    publicarIdentidadValidada(mocks.client as any, COACH_ID);
    await guardarSnapshotStudio(snapshotBase);

    // 1. Registrar cobro: optimista + rollback determinista ante fallo de RPC
    const cobroInicial: CobroItem = {
      id: COBRO_ID,
      alumnoId: ALUMNO_ID,
      alumnoNombre: "Ana Previa",
      alumnoEmail: "ana@test.dev",
      alumnoTelefono: null,
      contratacionId: CONTRATACION_ID,
      servicioNombre: "Funcional",
      actividad: "FUNCIONAL",
      monto: 50000,
      diaVencimiento: 10,
      fechaVencimiento: "2026-12-10",
      estado: "VENCIDO",
    };
    useCobrosStore.setState({ cobros: [cobroInicial], pagosHistorial: [], error: null, aviso: null });

    let rechazarCobro!: (err: unknown) => void;
    mocks.setSyncHandler(
      () =>
        new Promise((_res, rej) => {
          rechazarCobro = rej;
        }),
    );

    const promesaCobro = useCobrosStore.getState().registrarPago({
      contratacionId: CONTRATACION_ID,
      cobroId: COBRO_ID,
      monto: 50000,
      medioPago: "TRANSFERENCIA",
    });

    // Estado optimista visible ANTES de que responda la RPC
    expect(useCobrosStore.getState().cobros[0]?.estado).toBe("PAGADO");
    expect(useCobrosStore.getState().pagosHistorial).toHaveLength(1);

    await vi.waitFor(() => {
      expect(typeof rechazarCobro).toBe("function");
    });
    rechazarCobro(new Error("Sin señal al registrar cobro"));
    await expect(promesaCobro).rejects.toThrow("Sin señal al registrar cobro");

    // Rollback exacto al estado previo + aviso claro
    expect(useCobrosStore.getState().cobros).toEqual([cobroInicial]);
    expect(useCobrosStore.getState().pagosHistorial).toEqual([]);
    expect(useCobrosStore.getState().error).toContain("Sin señal");

    // Tras éxito, actualiza snapshot local (`cuota: "AL_DIA"`)
    mocks.setSyncHandler(async () => ({
      data: { id: COBRO_ID, estado: "PAGADO", monto: 50000, fecha_vencimiento: "2027-01-10", notas: null },
      error: null,
    }));
    await useCobrosStore.getState().registrarPago({
      contratacionId: CONTRATACION_ID,
      cobroId: COBRO_ID,
      monto: 50000,
      medioPago: "TRANSFERENCIA",
      fechaPago: "2026-01-15",
    });
    // La fecha elegida llega a la base, no solo a la pantalla.
    expect(mocks.rpcsInvocadas.filter((r) => r.nombre === "registrar_pago").at(-1)?.args).toMatchObject({ p_fecha_pago: "2026-01-15" });
    await vi.waitFor(async () => {
      const snap = await leerSnapshotStudio(COACH_ID);
      expect((snap?.directorio_p1.filas[0] as { cuota?: string })?.cuota).toBe("AL_DIA");
    });

    // 2. Actualizar perfil/estado de alumno: optimista + rollback exacto + aviso claro
    const alumnoInicial = {
      id: ALUMNO_ID,
      nombre_completo: "Ana Previa",
      email: "ana@test.dev",
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      estado_cuenta: "ACTIVO",
      profesor_asignado_id: COACH_ID,
    } as unknown as Perfil;
    useCoachStudioStore.setState({
      currentUserId: COACH_ID,
      isLiveDatabase: true,
      alumnos: [alumnoInicial],
      toast: null,
    });

    // GOZS-1656 (OPT-08): la edición de perfil es 1 RPC transaccional.
    let resolverPerfil!: (v: { data: unknown; error: unknown }) => void;
    const rpcOriginal = mocks.client.rpc.getMockImplementation()!;
    mocks.client.rpc.mockImplementation(async (nombre: string, args?: Record<string, unknown>) =>
      nombre === "actualizar_perfil_alumno"
        ? new Promise((res) => {
            resolverPerfil = res;
          })
        : rpcOriginal(nombre, args),
    );

    const promesaPerfil = useCoachStudioStore.getState().actualizarPerfilAlumno(ALUMNO_ID, {
      perfil: { nombre_completo: "Ana Editada" },
    });
    expect(useCoachStudioStore.getState().alumnos[0]?.nombre_completo).toBe("Ana Editada");

    resolverPerfil({ data: null, error: { message: "network timeout" } });
    const resPerfil = await promesaPerfil;
    mocks.client.rpc.mockImplementation(rpcOriginal);
    expect(resPerfil.ok).toBe(false);
    expect(useCoachStudioStore.getState().alumnos).toEqual([alumnoInicial]);
    expect(useCoachStudioStore.getState().toast?.type).toBe("warning");

    // 3. Editar serie / plan: optimista + rollback exacto + aviso claro + snapshot en éxito
    const serieInicial = {
      id: SERIE_ID,
      dia_id: "dia-1",
      ejercicio_id: "ej-1",
      series: 3,
      repeticiones: "10",
      orden: 1,
    } as unknown as EjercicioEnRutina;
    const planInicial = {
      id: PLAN_ID,
      alumno_id: ALUMNO_ID,
      profesor_id: COACH_ID,
      nombre: "Plan Inicial",
      estado: "ACTIVO",
    } as unknown as PlanEntrenamiento;
    useCoachStudioStore.setState({
      ejerciciosEnRutina: [serieInicial],
      planes: [planInicial],
      toast: null,
    });

    let resolverSerie!: (v: { data: unknown; error: unknown }) => void;
    mocks.setFromHandler(() => ({
      update: () => ({
        eq: () => ({
          select: () =>
            new Promise((res) => {
              resolverSerie = res;
            }),
        }),
      }),
    }));

    const promesaSerie = editarSerieEnRutina(SERIE_ID, { series: 5, repeticiones: "6-8" });
    expect(useCoachStudioStore.getState().ejerciciosEnRutina[0]?.series).toBe(5);
    resolverSerie({ data: null, error: { message: "connection reset" } });
    const resSerie = await promesaSerie;
    expect(resSerie.ok).toBe(false);
    expect(useCoachStudioStore.getState().ejerciciosEnRutina).toEqual([serieInicial]);
    expect(useCoachStudioStore.getState().toast?.type).toBe("warning");

    // Editar plan con éxito actualiza snapshot local `plan_activo.nombre`
    mocks.setFromHandler(() => ({
      update: () => ({
        eq: () => ({
          select: async () => ({ data: [{ ...planInicial, nombre: "Plan Hipertrofia" }], error: null }),
        }),
      }),
    }));
    const resPlan = await editarPlanOptimista(PLAN_ID, { nombre: "Plan Hipertrofia" });
    expect(resPlan.ok).toBe(true);
    await vi.waitFor(async () => {
      const snap = await leerSnapshotStudio(COACH_ID);
      expect((snap?.directorio_p1.filas[0] as { plan_activo?: { nombre: string } })?.plan_activo?.nombre).toBe(
        "Plan Hipertrofia",
      );
    });
  });

  it("GIVEN dos mutaciones optimistas concurrentes sobre ítems distintos WHEN una falla y la otra confirma THEN el rollback solo revierte el ítem fallido", async () => {
    publicarIdentidadValidada(mocks.client as any, COACH_ID);

    // 1. Cobros de dos filas en vuelo a la vez: el 1 falla y el 2 confirma (en ese orden y al revés).
    const C1 = "11111111-1111-4111-8111-111111111111";
    const C2 = "22222222-2222-4222-8222-222222222222";
    const base: Omit<CobroItem, "id" | "alumnoId" | "contratacionId"> = {
      alumnoNombre: "Ana Previa",
      alumnoEmail: "ana@test.dev",
      alumnoTelefono: null,
      servicioNombre: "Funcional",
      actividad: "FUNCIONAL",
      monto: 100,
      diaVencimiento: 10,
      fechaVencimiento: "2026-12-10",
      estado: "VENCIDO",
    };
    const pendientes: Record<string, { res: (v: { data: unknown; error: unknown }) => void }> = {};
    mocks.setSyncHandler(
      (args) =>
        new Promise((res) => {
          pendientes[String(args?.p_cobro_id)] = { res };
        }),
    );
    const estadoDe = (id: string) => useCobrosStore.getState().cobros.find((c) => c.id === id)?.estado;
    const confirmar = (id: string) =>
      pendientes[id]!.res({
        data: { id, estado: "PAGADO", monto: 100, fecha_vencimiento: "2027-01-10", notas: null },
        error: null,
      });

    for (const ordenFallaPrimero of [true, false]) {
      for (const k of Object.keys(pendientes)) delete pendientes[k];
      useCobrosStore.setState({
        cobros: [
          { ...base, id: C1, alumnoId: "a1", contratacionId: "k1" },
          { ...base, id: C2, alumnoId: "a2", contratacionId: "k2" },
        ],
        pagosHistorial: [],
        error: null,
        aviso: null,
      });
      const p1 = useCobrosStore.getState().registrarPago({ contratacionId: "k1", cobroId: C1, monto: 100, medioPago: "EFECTIVO" });
      const p2 = useCobrosStore.getState().registrarPago({ contratacionId: "k2", cobroId: C2, monto: 100, medioPago: "EFECTIVO" });
      await vi.waitFor(() => expect(pendientes[C1] && pendientes[C2]).toBeTruthy());
      if (ordenFallaPrimero) {
        pendientes[C1]!.res({ data: null, error: { message: "sin red" } });
        await expect(p1).rejects.toThrow("sin red");
        confirmar(C2);
        await p2;
      } else {
        confirmar(C2);
        await p2;
        pendientes[C1]!.res({ data: null, error: { message: "sin red" } });
        await expect(p1).rejects.toThrow("sin red");
      }
      expect(estadoDe(C1)).toBe("VENCIDO");
      expect(estadoDe(C2)).toBe("PAGADO");
      expect(useCobrosStore.getState().pagosHistorial).toHaveLength(1);
    }

    // 2. Perfil de dos alumnos editado a la vez: la edición de A falla y la de B confirma.
    const ALUMNO_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const ALUMNO_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const alumno = (id: string, nombre: string) =>
      ({ id, nombre_completo: nombre, rol: "ALUMNO", estado_cuenta: "ACTIVO", profesor_asignado_id: COACH_ID }) as unknown as Perfil;
    useCoachStudioStore.setState({
      currentUserId: COACH_ID,
      isLiveDatabase: true,
      alumnos: [alumno(ALUMNO_A, "Ana Previa"), alumno(ALUMNO_B, "Beto Previo")],
      toast: null,
    });
    const perfiles: Record<string, (v: { data: unknown; error: unknown }) => void> = {};
    const rpcOriginal = mocks.client.rpc.getMockImplementation()!;
    mocks.client.rpc.mockImplementation(async (nombre: string, args?: Record<string, unknown>) =>
      nombre === "actualizar_perfil_alumno"
        ? new Promise((res) => {
            perfiles[args!.p_alumno_id as string] = res;
          })
        : rpcOriginal(nombre, args),
    );
    const pA = useCoachStudioStore.getState().actualizarPerfilAlumno(ALUMNO_A, { perfil: { nombre_completo: "Ana Editada" } });
    const pB = useCoachStudioStore.getState().actualizarPerfilAlumno(ALUMNO_B, { perfil: { nombre_completo: "Beto Editado" } });
    await vi.waitFor(() => expect(perfiles[ALUMNO_A] && perfiles[ALUMNO_B]).toBeTruthy());
    perfiles[ALUMNO_B]!({ data: { perfil: { id: ALUMNO_B, nombre_completo: "Beto Editado" } }, error: null });
    expect((await pB).ok).toBe(true);
    perfiles[ALUMNO_A]!({ data: null, error: { message: "connection reset" } });
    expect((await pA).ok).toBe(false);
    const nombres = useCoachStudioStore.getState().alumnos.map((a) => a.nombre_completo);
    expect(nombres).toEqual(["Ana Previa", "Beto Editado"]);
    mocks.client.rpc.mockImplementation(rpcOriginal);
  });

  it("GIVEN tabs de StudioRail y filas de alumnos WHEN ocurre onMouseEnter u onPointerDown THEN dispara prefetch por intención", () => {
    // Tab de StudioRail renderizada: el evento real llega a `onIntencion` y termina en `router.prefetch`.
    const router = { prefetch: vi.fn() };
    const intencionTab = (href: string) => (e?: React.SyntheticEvent) => {
      if (e?.type === "mouseenter") programarIntencionHover(href, "/studio", router);
      else pedirEnLaIntencion(href, "/studio", router);
    };
    olvidarIntencionStudio();
    const vistaRiel = render(
      <RielVidrio
        grupos={[
          {
            rotulo: "Principal",
            destinos: [
              {
                id: "rutinas",
                etiqueta: "Rutinas",
                icono: null,
                "data-testid": "tab-rutinas",
                onSelect: () => {},
                onIntencion: intencionTab("/studio/rutinas"),
              } as StudioRailDestino,
              {
                id: "agenda",
                etiqueta: "Agenda",
                icono: null,
                "data-testid": "tab-agenda",
                onSelect: () => {},
                onIntencion: intencionTab("/studio/agenda"),
              } as StudioRailDestino,
            ],
          },
        ]}
        cuenta={{ iniciales: "CO", nombre: "Coach", estado: "Sincronizado", onCerrarSesion: () => {} }}
        fijo={false}
        onFijoChange={() => {}}
        puedeFijar={false}
      />,
    );
    fireEvent.mouseEnter(vistaRiel.getByTestId("tab-rutinas"), { type: "mouseenter" });
    expect(router.prefetch).toHaveBeenCalledWith("/studio/rutinas", { kind: "full" });
    router.prefetch.mockClear();
    fireEvent.pointerDown(vistaRiel.getByTestId("tab-agenda"));
    expect(router.prefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });
    vistaRiel.unmount();
    olvidarIntencionStudio();

    // Prefetch de ficha de alumno al señalar/presionar fila de DataTable (onMouseEnter + onPointerDown).
    // GOZS-1665: la carga sale por lote (`cargarFichasAlumnosLazy`), con el alumno señalado primero.
    const cargarFichaSpy = vi.fn(async (_ids: readonly string[]) => {});
    useCoachStudioStore.setState({ isLiveDatabase: true, cargarFichasAlumnosLazy: cargarFichaSpy });
    const vistaTabla = render(
      <DataTable
        columns={[{ id: "nombre", header: "Alumno", accessorKey: "nombre" }]}
        data={[{ id: ALUMNO_ID, nombre: "Ana Previa" }]}
        onRowPointerDown={(row) => adelantarFichaAlumno(row.id)}
        onRowMouseEnter={(row) => adelantarFichaAlumno(row.id)}
        rowTestId={(row) => `fila-${row.id}`}
      />,
    );
    const fila = vistaTabla.container.querySelector(`[data-testid="fila-${ALUMNO_ID}"]`) as HTMLElement;
    expect(fila).not.toBeNull();
    fireEvent.mouseEnter(fila);
    expect(cargarFichaSpy).toHaveBeenCalledWith([ALUMNO_ID]);
    olvidarIntencionStudio();
    cargarFichaSpy.mockClear();
    fireEvent.pointerDown(fila);
    expect(cargarFichaSpy).toHaveBeenCalledWith([ALUMNO_ID]);
    vistaTabla.unmount();
  });
});
