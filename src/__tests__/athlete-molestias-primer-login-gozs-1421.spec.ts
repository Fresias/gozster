/**
 * GOZS-1421 · Una lectura de molestias en el primer login.
 *
 * En un dispositivo sin estado local, `activarYSincronizarAlAbrir` le da un uuid nuevo a la sesión por
 * defecto (`repararSesionesNoUuid`) y leía sus molestias, mientras `cargarPlanAlumno` (Inicio) todavía
 * decidía la sesión efectiva y las leía otra vez al terminar: dos `sesion_id` distintos por login.
 * Ahora la activación cede la lectura a la carga del plan en curso.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


const ALUMNO_ID = "00000000-0000-4000-8000-00000000a501";
const PLAN_ID = "00000000-0000-4000-8000-00000000b501";
const DIA_ID = "00000000-0000-4000-8000-00000000d501";
const EJ_ID = "00000000-0000-4000-8000-00000000e501";

type QueryRecord = { tabla: string; select?: string; eq?: Record<string, unknown> };

const mocks = vi.hoisted(() => ({
  queries: [] as QueryRecord[],
  rpcs: [] as string[],
  tableData: {} as Record<string, unknown[]>,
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

import { activarYSincronizarAlAbrir } from "@/components/athlete/athlete-shell";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { setStorageUser } from "@/lib/user-storage";
import { repararSesionesNoUuid, useAthleteStore } from "@/store/use-athlete-store";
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

const REMOTA_ID = "00000000-0000-4000-8000-00000000c501";
function sesionEnCursoRemota() {
  return {
    id: REMOTA_ID,
    dia_id: DIA_ID,
    dia_sugerido_id: null,
    motivo_cambio_dia: null,
    fecha: new Date().toISOString(),
    series: [],
  };
}

async function primerLogin(sesionRemota: ReturnType<typeof sesionEnCursoRemota> | null) {
  // Primer login: sin usuario activo ni sesión local (la sesión por defecto, id no uuid).
  expect(useAthleteStore.getState().currentSession.id).not.toMatch(/^[0-9a-f-]{36}$/);
  let resolverPlan!: (v: unknown) => void;
  mocks.fetchPlanAlumno.mockImplementation(() => new Promise((r) => { resolverPlan = r; }));
  mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
  mocks.fetchSesionEnCursoAlumno.mockResolvedValue(sesionRemota);
  useAthleteStore.setState({ cargarLogrosRacha: vi.fn(async () => {}) });

  // Mismo orden que al montar /athlete: el efecto de InicioMisDias (hijo) corre antes que el de AthleteShell.
  const plan = useAthleteStore.getState().cargarPlanAlumno({ cooldownMs: 30_000 });
  await activarYSincronizarAlAbrir(repararSesionesNoUuid);
  resolverPlan(crearPlanValido());
  await plan;
  // La lectura del final de la carga se registra en el `finally`, antes de que `plan` resuelva.
  return mocks.queries.filter((q) => q.tabla === "alumno_historial_dolor");
}

describe("GOZS-1421 · alumno_historial_dolor se lee 1 sola vez en el primer login", () => {
  it("trampa: con sesión por defecto local y EN_CURSO remota, la única lectura es la de la remota", async () => {
    const dolor = await primerLogin(sesionEnCursoRemota());

    expect(useAthleteStore.getState().currentSession.id).toBe(REMOTA_ID);
    expect(dolor).toHaveLength(1);
    expect(dolor[0]!.eq?.sesion_id).toBe(REMOTA_ID);
  });

  it("sin sesión remota, la única lectura es la de la sesión local efectiva (la que armó el plan)", async () => {
    const dolor = await primerLogin(null);

    const efectiva = useAthleteStore.getState().currentSession.id;
    expect(efectiva).toMatch(/^[0-9a-f-]{36}$/);
    expect(dolor).toHaveLength(1);
    expect(dolor[0]!.eq?.sesion_id).toBe(efectiva);
  });

  // OPT-01 (GOZS-1652): en cualquier ruta la activación pide la carga del plan (1 pedido a
  // sync_alumno) y es esa carga la que lee las molestias al final; sin el bloque `dolor`, la lectura suelta.
  it("sin carga de plan en curso (otra ruta), la activación carga el plan y lee 1 vez las molestias de la sesión efectiva", async () => {
    const SESION_ID = "00000000-0000-4000-8000-000000005501";
    setStorageUser(ALUMNO_ID);
    mocks.fetchPlanAlumno.mockResolvedValue(crearPlanValido());
    mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
    mocks.fetchSesionEnCursoAlumno.mockResolvedValue(null);
    useAthleteStore.setState((s) => ({ currentSession: { ...s.currentSession, id: SESION_ID, studentId: ALUMNO_ID } }));

    await activarYSincronizarAlAbrir();
    await vi.waitFor(() => expect(mocks.queries.some((q) => q.tabla === "alumno_historial_dolor")).toBe(true));

    const dolor = mocks.queries.filter((q) => q.tabla === "alumno_historial_dolor");
    expect(dolor).toHaveLength(1);
    expect(dolor[0]!.eq?.sesion_id).toBe(useAthleteStore.getState().currentSession.id);
  });
});
