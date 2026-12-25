import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1403 · Bloque 5 (Top 3 quick wins de /athlete sin migración SQL):
 * - 5.1a Paralelización en cargarPlanAlumno: fetchPlanAlumno, fetchSesionesRecientesAlumno,
 *   fetchSesionEnCursoAlumno y cargarLogrosRacha salen en paralelo.
 * - 5.1b Paralelización en activarYSincronizarAlAbrir (consentimientos_datos + alumno_historial_dolor)
 *   y eliminación de doble lectura de alumno_historial_dolor al montar AthleteShell + dedup in-flight.
 * - 5.2 Eliminación de GET /auth/v1/user duplicado y waterfalls en cargarMiProgreso (join ejercicios)
 *   y cargarHistorialSesiones (1 select anidado registro_sesiones -> registro_series).
 * - 5.3 Desacoplo de cascada serial en cargarClasesAlumno (rpc/resumen_clases_alumno en paralelo
 *   con el lote de 4 tablas + frescura compartida entre /athlete, /athlete/clases y /athlete/progreso).
 */

const ALUMNO_ID = "00000000-0000-4000-8000-00000000a501";
const SESION_ID = "00000000-0000-4000-8000-000000005501";
const PLAN_ID = "00000000-0000-4000-8000-00000000b501";
const DIA_ID = "00000000-0000-4000-8000-00000000d501";
const EJ_ID = "00000000-0000-4000-8000-00000000e501";

type QueryRecord = { tabla: string; select?: string; eq?: Record<string, unknown> };

const mocks = vi.hoisted(() => ({
  queries: [] as QueryRecord[],
  rpcs: [] as string[],
  tableData: {} as Record<string, unknown[]>,
  rpcData: {} as Record<string, unknown>,
  tableDeferred: {} as Record<string, Promise<{ data: unknown[]; error: null }>>,
  getUserSpy: null as any,
  fetchPlanAlumno: vi.fn(),
  fetchSesionesRecientesAlumno: vi.fn(),
  fetchSesionEnCursoAlumno: vi.fn(),
}));

function buildClient() {
  mocks.getUserSpy = vi.fn(async () => ({ data: { user: { id: ALUMNO_ID } }, error: null }));
  return {
    auth: {
      getUser: mocks.getUserSpy,
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: ALUMNO_ID } } },
        error: null,
      })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from(tabla: string) {
      const rec: QueryRecord = { tabla };
      mocks.queries.push(rec);
      const resolve = () => {
        if (mocks.tableDeferred[tabla]) return mocks.tableDeferred[tabla]!;
        return Promise.resolve({ data: mocks.tableData[tabla] ?? [], error: null });
      };
      const chain: any = {
        select(cols?: string) {
          rec.select = cols;
          return chain;
        },
        eq: (col: string, val: unknown) => {
          (rec.eq ??= {})[col] = val;
          return chain;
        },
        neq: () => chain,
        gte: () => chain,
        lt: () => chain,
        in: () => chain,
        is: () => chain,
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          const r = await resolve();
          return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
        },
        single: async () => {
          const r = await resolve();
          return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
        },
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => resolve().then(ok, ko),
      };
      return chain;
    },
    rpc: vi.fn(async (nombre: string) => {
      mocks.rpcs.push(nombre);
      if (nombre in mocks.rpcData) return { data: mocks.rpcData[nombre], error: null };
      return { data: { reservadas_semana: 1, limite_semanal: 3 }, error: null };
    }),
    channel: vi.fn(() => ({
      on() {
        return this;
      },
      subscribe() {
        return this;
      },
    })),
    removeChannel: vi.fn(),
  };
}

const clientRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/athlete",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clientRef.current?.[k as string] }),
}));

vi.mock("@/lib/supabase/browser", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/browser")>()),
  createClient: () => clientRef.current,
}));

vi.mock("@/services/sesion-alumno-service", async (orig) => ({
  ...(await orig<typeof import("@/services/sesion-alumno-service")>()),
  fetchSesionesRecientesAlumno: (...args: unknown[]) => mocks.fetchSesionesRecientesAlumno(...args),
  fetchSesionEnCursoAlumno: (...args: unknown[]) => mocks.fetchSesionEnCursoAlumno(...args),
}));

vi.mock("@/services/plan-alumno-service", async (orig) => {
  const real = await orig<typeof import("@/services/plan-alumno-service")>();
  return {
    ...real,
    fetchPlanAlumno: (...args: unknown[]) => mocks.fetchPlanAlumno(...args),
  };
});

import { render } from "@/test-utils/no-demo-literals";
import { AthleteShell, activarYSincronizarAlAbrir } from "@/components/athlete/athlete-shell";
import { obtenerIdentidadAlumno, olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const lecturas = (tabla: string) => mocks.queries.filter((q) => q.tabla === tabla).length;

function crearPlanValido() {
  return {
    alumnos: [{ id: ALUMNO_ID, nombre_completo: "Atleta Tanda 2", nivel_vista_alumno: "SIMPLE" as const, onboarding_completado: true }],
    planes: [{ id: PLAN_ID, alumno_id: ALUMNO_ID, nombre: "Plan Tanda 2", estado: "ACTIVO" as const }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      { id: "er-1", dia_id: DIA_ID, ejercicio_id: EJ_ID, orden: 1, series: 3, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: 8, es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
    ],
    ejercicios: [{ id: EJ_ID, nombre: "Sentadilla", musculos_principales: ["Piernas"] }],
  };
}

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  mocks.queries.length = 0;
  mocks.rpcs.length = 0;
  mocks.tableData = {};
  mocks.rpcData = {};
  mocks.tableDeferred = {};
  clientRef.current = buildClient();
  olvidarIdentidadAlumno();
  setStorageUser(null);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  useAthleteStore.getState().resetSessionToDefaults();
  useAthleteStore.setState({
    planAlumno: null,
    sesionesCompletadas: [],
    fechasSesionesServidor: [],
    historialSesiones: [],
    miProgreso: null,
    miProgresoError: null,
    historialError: null,
    consentimientoDatosCargado: false,
    consentimientoDatosPendiente: null,
  });
});

afterEach(() => {
  setStorageUser(null);
  olvidarIdentidadAlumno();
  vi.restoreAllMocks();
});

describe("GOZS-1403 · Bloque 5.1: Paralelización de arranque en /athlete y fin de doble lectura de molestias", () => {
  it("5.1a cargarPlanAlumno dispara fetchSesionesRecientesAlumno, fetchSesionEnCursoAlumno y cargarLogrosRacha en paralelo con fetchPlanAlumno", async () => {
    setStorageUser(ALUMNO_ID);
    let resolverPlan!: (v: unknown) => void;
    mocks.fetchPlanAlumno.mockImplementation(
      () => new Promise((r) => { resolverPlan = r; }),
    );
    mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
    mocks.fetchSesionEnCursoAlumno.mockResolvedValue(null);
    const logrosSpy = vi.fn(async () => {});
    const originalLogros = useAthleteStore.getState().cargarLogrosRacha;
    useAthleteStore.setState({ cargarLogrosRacha: logrosSpy });

    try {
      const carga = useAthleteStore.getState().cargarPlanAlumno();

      // Antes de resolver fetchPlanAlumno, los 3 auxiliares ya arrancaron en paralelo
      await vi.waitFor(() => {
        expect(mocks.fetchPlanAlumno).toHaveBeenCalledWith(ALUMNO_ID);
        expect(mocks.fetchSesionesRecientesAlumno).toHaveBeenCalledWith(ALUMNO_ID);
        expect(mocks.fetchSesionEnCursoAlumno).toHaveBeenCalledWith(ALUMNO_ID);
        expect(logrosSpy).toHaveBeenCalledWith(ALUMNO_ID);
      });

      resolverPlan(crearPlanValido());
      await carga;

      // No se duplicó ninguna llamada tras resolver el plan
      expect(mocks.fetchSesionesRecientesAlumno).toHaveBeenCalledTimes(1);
      expect(mocks.fetchSesionEnCursoAlumno).toHaveBeenCalledTimes(1);
      expect(logrosSpy).toHaveBeenCalledTimes(1);
    } finally {
      useAthleteStore.setState({ cargarLogrosRacha: originalLogros });
    }
  });

  it("5.1c cargarPlanAlumno con sesión EN_CURSO remota lee alumno_historial_dolor 1 sola vez, para la sesión hidratada", async () => {
    const REMOTA_ID = "00000000-0000-4000-8000-00000000c501";
    setStorageUser(ALUMNO_ID);
    mocks.fetchPlanAlumno.mockResolvedValue(crearPlanValido());
    mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
    mocks.fetchSesionEnCursoAlumno.mockResolvedValue({
      id: REMOTA_ID,
      dia_id: DIA_ID,
      dia_sugerido_id: null,
      motivo_cambio_dia: null,
      fecha: new Date().toISOString(),
      series: [
        {
          id: "00000000-0000-4000-8000-00000000f501",
          sesion_id: REMOTA_ID,
          ejercicio_id: EJ_ID,
          numero_serie: 1,
          peso_kg: 60,
          reps_hechas: 8,
          rpe_real: 8,
          completada: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    });
    const originalLogros = useAthleteStore.getState().cargarLogrosRacha;
    useAthleteStore.setState({ cargarLogrosRacha: vi.fn(async () => {}) });

    try {
      // Ambas lecturas (la previa y la de la sesión hidratada) se disparaban antes de que
      // cargarPlanAlumno resolviera: al terminar la promesa real, el conteo ya es definitivo.
      await useAthleteStore.getState().cargarPlanAlumno();

      expect(useAthleteStore.getState().currentSession.id).toBe(REMOTA_ID);
      const dolor = mocks.queries.filter((q) => q.tabla === "alumno_historial_dolor");
      expect(dolor).toHaveLength(1);
      expect(dolor[0]!.eq?.sesion_id).toBe(REMOTA_ID);
    } finally {
      useAthleteStore.setState({ cargarLogrosRacha: originalLogros });
    }
  });

  // OPT-01 (GOZS-1652): las dos lecturas salen de cargarPlanAlumno como respaldo cuando `sync_alumno`
  // no trae sus bloques (este mock de rpc no los trae). Siguen sin esperarse entre sí.
  it("5.1b sin bloques de sync_alumno, activarYSincronizarAlAbrir lee consentimientos_datos y alumno_historial_dolor sin esperarse y AthleteShell no lee molestias dos veces al montar", async () => {
    setStorageUser(ALUMNO_ID);
    mocks.fetchPlanAlumno.mockResolvedValue(crearPlanValido());
    mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
    mocks.fetchSesionEnCursoAlumno.mockResolvedValue(null);
    useAthleteStore.setState((s) => ({
      currentSession: { ...s.currentSession, id: SESION_ID, studentId: ALUMNO_ID },
    }));

    let resolverConsentimiento!: (v: { data: unknown[]; error: null }) => void;
    mocks.tableDeferred.consentimientos_datos = new Promise((r) => {
      resolverConsentimiento = r;
    });

    const promesa = activarYSincronizarAlAbrir();

    // Mientras consentimientos_datos sigue pendiente, alumno_historial_dolor ya salió en paralelo
    await vi.waitFor(() => {
      expect(lecturas("consentimientos_datos")).toBe(1);
      expect(lecturas("alumno_historial_dolor")).toBe(1);
    });

    resolverConsentimiento({ data: [], error: null });
    await promesa;

    // Al montar AthleteShell completo con la sesión activa, alumno_historial_dolor se lee como máximo 1 vez
    mocks.queries.length = 0;
    mocks.tableDeferred = {};
    olvidarIdentidadAlumno();
    const prevWindow = (globalThis as any).window;
    const prevDocument = (globalThis as any).document;
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true, userAgent: "vitest" },
      configurable: true,
    });
    (globalThis as any).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      location: { pathname: "/athlete", search: "" },
    };
    (globalThis as any).document = {
      visibilityState: "visible",
      addEventListener: () => {},
      removeEventListener: () => {},
      documentElement: { classList: { contains: () => false, add: () => {}, remove: () => {} } },
    };
    let vista: ReturnType<typeof render> | null = null;
    try {
      vista = render(
        React.createElement(AthleteShell, null, React.createElement("div", null, "contenido")),
      );
      // El plan recién cargado no se repite (cooldown) y las molestias no se vuelven a leer.
      await vi.waitFor(() => expect(useAthleteStore.getState().cargandoPlan).toBe(false));
      await Promise.resolve();
      expect(lecturas("alumno_historial_dolor")).toBeLessThanOrEqual(1);
    } finally {
      vista?.unmount();
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      if (prevNavDesc) Object.defineProperty(globalThis, "navigator", prevNavDesc);
    }

    // Llamadas concurrentes a cargarMolestiasDeSesion para la misma sesión se deduplican en 1 viaje
    mocks.queries.length = 0;
    let resolverDolor!: (v: { data: unknown[]; error: null }) => void;
    mocks.tableDeferred.alumno_historial_dolor = new Promise((r) => {
      resolverDolor = r;
    });
    const m1 = useAthleteStore.getState().cargarMolestiasDeSesion(SESION_ID);
    const m2 = useAthleteStore.getState().cargarMolestiasDeSesion(SESION_ID);
    expect(lecturas("alumno_historial_dolor")).toBe(1);
    resolverDolor({ data: [], error: null });
    await Promise.all([m1, m2]);
  });
});

describe("GOZS-1403 · Bloque 5.2: Sin GET /auth/v1/user duplicado ni waterfalls en Progreso e Historial", () => {
  it("cargarMiProgreso reutiliza identidad publicada (0 getUser extra) y hace 1 sola lectura agregada (OPT-13)", async () => {
    await obtenerIdentidadAlumno(clientRef.current);
    expect(mocks.getUserSpy).toHaveBeenCalledTimes(1);

    mocks.rpcData.mi_progreso_alumno = {
      version: "v-1403",
      sesiones_mes: 1,
      sesiones_mes_anterior: 0,
      volumen_mes_kg: 500,
      ejercicios: [
        {
          ejercicio_id: EJ_ID,
          nombre: "Sentadilla",
          a_peso_corporal: false,
          puntos: [{ fecha: "2026-12-05T10:00:00+00:00", peso_max_kg: 100, reps_max: 5, epley_max_kg: 116.67 }],
        },
      ],
    };

    await useAthleteStore.getState().cargarMiProgreso();

    expect(mocks.getUserSpy).toHaveBeenCalledTimes(1);
    expect(mocks.rpcs).toEqual(["mi_progreso_alumno"]);
    expect(mocks.queries).toHaveLength(0);
    expect(useAthleteStore.getState().miProgreso?.ejercicios[0]?.nombre).toBe("Sentadilla");
    expect(useAthleteStore.getState().miProgresoVersion).toBe("v-1403");
  });

  it("cargarHistorialSesiones reutiliza identidad (0 getUser extra) y resuelve sesiones + series en 1 sola RPC paginada (OPT-13)", async () => {
    await obtenerIdentidadAlumno(clientRef.current);
    expect(mocks.getUserSpy).toHaveBeenCalledTimes(1);

    const serie = (id: string, numero_serie: number, peso_kg: number) => ({
      id,
      sesion_id: SESION_ID,
      ejercicio_id: EJ_ID,
      ejercicio_nombre: "Sentadilla",
      numero_serie,
      peso_kg,
      reps_hechas: 5,
      rpe_real: 8,
      completada: true,
      set_type: "NORMAL",
      pain_reported: false,
      pain_notes: null,
      video_url: null,
      created_at: "2026-12-05T10:00:00Z",
      updated_at: "2026-12-05T10:00:00Z",
    });
    mocks.rpcData.historial_sesiones_alumno = {
      sesiones: [
        {
          id: SESION_ID,
          alumno_id: ALUMNO_ID,
          dia_id: DIA_ID,
          fecha: "2026-12-05T10:00:00Z",
          estado: "COMPLETADA",
          duracion_minutos: 45,
          volumen_total_kg: 1200,
          records: 1,
          series: [serie("sr-2", 2, 105), serie("sr-1", 1, 100)],
        },
      ],
      siguiente: null,
    };

    await useAthleteStore.getState().cargarHistorialSesiones();

    expect(mocks.getUserSpy).toHaveBeenCalledTimes(1);
    expect(mocks.rpcs).toEqual(["historial_sesiones_alumno"]);
    expect(mocks.queries).toHaveLength(0);
    const hist = useAthleteStore.getState().historialSesiones;
    expect(hist).toHaveLength(1);
    expect(hist[0]!.series.map((s) => s.numero_serie)).toEqual([1, 2]);
    expect(hist[0]!.series[0]!.ejercicioNombre).toBe("Sentadilla");
    expect(hist[0]!.records).toBe(1);
    expect(useAthleteStore.getState().historialHayMas).toBe(false);
  });
});

describe("GOZS-1403 · Bloque 5.3: cargarClasesAlumno paraleliza rpc/resumen_clases_alumno y comparte frescura", () => {
  it("dispara rpc/resumen_clases_alumno en paralelo con el lote de 4 tablas y comparte frescura entre /athlete, /athlete/clases y /athlete/progreso", async () => {
    let resolverClases!: (v: { data: unknown[]; error: null }) => void;
    mocks.tableDeferred.clases = new Promise((r) => {
      resolverClases = r;
    });

    const carga1 = useClasesStore.getState().cargarClasesAlumno();

    // Antes de que resuelva `clases`, el RPC resumen_clases_alumno ya se disparó en paralelo
    await vi.waitFor(() => {
      expect(lecturas("clases")).toBe(1);
      expect(lecturas("reservas")).toBe(1);
      expect(lecturas("contrataciones")).toBe(1);
      expect(lecturas("alumno_actividades")).toBe(1);
      expect(mocks.rpcs).toContain("resumen_clases_alumno");
    });

    resolverClases({ data: [], error: null });
    await carga1;

    // Navegar a /athlete/clases y /athlete/progreso dentro de la ventana fresca: 0 repeticiones
    await useClasesStore.getState().cargarClasesAlumno();
    await useClasesStore.getState().cargarClasesAlumno();
    expect(lecturas("clases")).toBe(1);
    expect(mocks.rpcs.filter((r) => r === "resumen_clases_alumno")).toHaveLength(1);
  });
});
