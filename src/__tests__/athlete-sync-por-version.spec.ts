import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1442 (T-12, ADR-006): al abrir /athlete, `cargarPlanAlumno` y `cargarClasesAlumno` comparten
 * 1 viaje a `rpc/sync_alumno`. El cliente manda la versión que guardó de cada bloque y aplica solo los
 * bloques que volvieron. Sin la RPC desplegada (PGRST202) se usan las lecturas de siempre.
 */

const A = "00000000-0000-4000-8000-00000000a442";
const B = "00000000-0000-4000-8000-00000000b442";
const PLAN_ID = "00000000-0000-4000-8000-000000001442";
const DIA_ID = "00000000-0000-4000-8000-00000000d442";
const EJ_1 = "00000000-0000-4000-8000-00000000e441";
const EJ_2 = "00000000-0000-4000-8000-00000000e442";
const ER_1 = "00000000-0000-4000-8000-00000000f441";
const ER_2 = "00000000-0000-4000-8000-00000000f442";
const CLASE = "00000000-0000-4000-8000-00000000c442";
const SESION_REMOTA = "00000000-0000-4000-8000-000000005442";

type Pedido = { tipo: "rpc" | "from"; nombre: string; args?: unknown };

const mocks = vi.hoisted(() => ({
  pedidos: [] as Pedido[],
  usuario: "" as string,
  respuestaSync: null as null | ((args: unknown) => { data: unknown; error: unknown }),
  fetchPlanAlumno: vi.fn(),
  fetchSesionesRecientesAlumno: vi.fn(),
  fetchSesionEnCursoAlumno: vi.fn(),
}));

function crearCliente() {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: mocks.usuario } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: mocks.usuario } } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    },
    from(tabla: string) {
      mocks.pedidos.push({ tipo: "from", nombre: tabla });
      const resultado = Promise.resolve({ data: [], error: null });
      const chain: any = new Proxy(
        {},
        {
          get: (_t, k) => {
            if (k === "then") return (ok: any, ko: any) => resultado.then(ok, ko);
            if (k === "maybeSingle" || k === "single") return async () => ({ data: null, error: null });
            return () => chain;
          },
        },
      );
      return chain;
    },
    rpc: vi.fn(async (nombre: string, args?: unknown) => {
      mocks.pedidos.push({ tipo: "rpc", nombre, args });
      if (nombre === "sync_alumno" && mocks.respuestaSync) return mocks.respuestaSync(args);
      if (nombre === "sync_alumno") {
        return { data: null, error: { code: "PGRST202", message: "Could not find the function public.sync_alumno" } };
      }
      return { data: [{ usadas_semana: 0, limite_semanal: 2, racha_semanas: 0, asistencias: [] }], error: null };
    }),
    channel: vi.fn(() => ({ on() { return this; }, subscribe() { return this; } })),
    removeChannel: vi.fn(),
  };
}

const clienteRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clienteRef.current?.[k as string] }),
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

import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { resetSyncAlumno } from "@/lib/athlete/sync-alumno";

const ahoraIso = () => new Date().toISOString();

function plan(series = 3, conEr2 = true) {
  return {
    alumnos: [{ id: mocks.usuario, nombre_completo: "Alumna", nivel_vista_alumno: "SIMPLE", onboarding_completado: true }],
    planes: [{ id: PLAN_ID, alumno_id: mocks.usuario, nombre: "Plan", estado: "ACTIVO" }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      { id: ER_1, dia_id: DIA_ID, ejercicio_id: EJ_1, orden: 1, series, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: "8", es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
      ...(conEr2
        ? [{ id: ER_2, dia_id: DIA_ID, ejercicio_id: EJ_2, orden: 2, series: 3, repeticiones: "10", descanso_segundos: 90, rpe_objetivo: "8", es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" }]
        : []),
    ],
    ejercicios: [
      { id: EJ_1, nombre: "Sentadilla", musculos_principales: ["Piernas"] },
      { id: EJ_2, nombre: "Press", musculos_principales: ["Pecho"] },
    ],
  };
}

const bloqueClases = (version = "c1") => ({
  version,
  resumen: { usadas_semana: 1, limite_semanal: 2, racha_semanas: 1, asistencias: [] },
  clases: [{ id: CLASE, actividad: "FUNCIONAL", inicio: new Date(Date.now() + 3_600_000).toISOString(), duracion_minutos: 60, capacidad: 20, estado: "PROGRAMADA", motivo_cancelacion: null, nota: null, horario_id: null }],
  reservas: [{ id: "00000000-0000-4000-8000-000000006442", clase_id: CLASE, alumno_id: mocks.usuario, estado: "ANOTADO", created_at: ahoraIso(), updated_at: ahoraIso() }],
  contrataciones: [],
  actividades: [],
  planesMembresia: [],
});

const respuestaCompleta = (over: Record<string, unknown> = {}) => ({
  plan: { version: "p1", ...plan() },
  sesiones: { version: "s1", recientes: [], enCurso: [] },
  clases: bloqueClases(),
  racha: { version: "r1", diamantes: 2 },
  // OPT-01 (GOZS-1652): el servidor con la migración también devuelve estos bloques; sin ellos el
  // cliente usa las lecturas de siempre (eso lo cubre opt01-arranque-un-pedido.spec.ts).
  consentimiento: { version: "c1", vigente: null },
  chat: { version: "ch1", conversacion: null, mensajes: [], noLeidos: 0 },
  ...over,
});

const sinCambios = (v: string) => ({ version: v, sinCambios: true });

/** Abre la app como lo hace Inicio: plan con cooldown y clases, en paralelo. */
async function abrir() {
  await Promise.all([
    useAthleteStore.getState().cargarPlanAlumno({ cooldownMs: 30_000 }),
    useClasesStore.getState().cargarClasesAlumno(),
  ]);
}

/** Simula un arranque en frío con lo persistido: sin cachés en memoria (cooldown y frescura). */
async function reabrir() {
  olvidarIdentidadAlumno();
  mocks.pedidos.length = 0;
  // Cooldown (30 s) y frescura (60 s) viven en memoria: se vencen adelantando el reloj.
  vi.setSystemTime(Date.now() + 120_000);
  await abrir();
}

/**
 * Pedidos de los datos de Inicio (plan, sesiones, clases, racha). Las molestias de la sesión activa
 * (`alumno_historial_dolor`, GOZS-1403/1421) son otra lectura, fuera de `sync_alumno` y de T-12: se
 * cuentan aparte en `lecturasMolestias()`.
 */
const pedidosDeDatos = () =>
  mocks.pedidos.map((p) => `${p.tipo}:${p.nombre}`).filter((p) => p !== "from:alumno_historial_dolor");
const lecturasMolestias = () => mocks.pedidos.filter((p) => p.nombre === "alumno_historial_dolor").length;
const versionesEnviadas = () =>
  (mocks.pedidos.find((p) => p.nombre === "sync_alumno")?.args as { p_versiones?: Record<string, unknown> } | undefined)
    ?.p_versiones ?? null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.clearAllMocks();
  mocks.pedidos.length = 0;
  mocks.usuario = A;
  mocks.respuestaSync = null;
  mocks.fetchPlanAlumno.mockImplementation(async () => plan());
  mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
  mocks.fetchSesionEnCursoAlumno.mockResolvedValue(null);
  clienteRef.current = crearCliente();
  olvidarIdentidadAlumno();
  resetSyncAlumno();
  setStorageUser(A);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  useAthleteStore.getState().resetSessionToDefaults();
  useAthleteStore.setState({ planAlumno: null, sesionesCompletadas: [], fechasSesionesServidor: [], diamantesRacha: 0, versionesSync: null });
});

afterEach(() => {
  vi.useRealTimers();
  setStorageUser(null);
  olvidarIdentidadAlumno();
});

describe("GOZS-1442 · apertura con sync_alumno", () => {
  it("primera apertura: 1 request de datos (rpc/sync_alumno) y se aplican los 4 bloques", async () => {
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    expect(pedidosDeDatos()).toEqual(["rpc:sync_alumno"]);
    expect(lecturasMolestias()).toBeLessThanOrEqual(1);
    expect(useAthleteStore.getState().planAlumno?.ejerciciosEnRutina).toHaveLength(2);
    expect(useAthleteStore.getState().diamantesRacha).toBe(2);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE]);
    expect(useClasesStore.getState().resumenClases?.limite_semanal).toBe(2);
    expect(mocks.fetchPlanAlumno).not.toHaveBeenCalled();
  });

  it("GIVEN no hubo cambios WHEN abre THEN 1 request, manda sus versiones y todos los bloques vuelven sinCambios", async () => {
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    mocks.respuestaSync = () => ({
      data: {
        plan: sinCambios("p1"),
        sesiones: sinCambios("s1"),
        clases: sinCambios("c1"),
        racha: sinCambios("r1"),
        consentimiento: sinCambios("c1"),
        chat: sinCambios("ch1"),
      },
      error: null,
    });
    await reabrir();
    expect(pedidosDeDatos()).toEqual(["rpc:sync_alumno"]);
    expect(lecturasMolestias()).toBeLessThanOrEqual(1);
    expect(versionesEnviadas()).toMatchObject({ plan: "p1", sesiones: "s1", clases: "c1", racha: "r1" });
    expect(versionesEnviadas()?.rango).toMatchObject({ desde: expect.any(String), hasta: expect.any(String) });
    // Lo guardado sigue a la vista.
    expect(useAthleteStore.getState().planAlumno?.ejerciciosEnRutina).toHaveLength(2);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE]);
    expect(useClasesStore.getState().errorCargaClases).toBe(false);
    expect(useAthleteStore.getState().errorPlan).toBe(false);
  });

  it("GIVEN el coach editó un ejercicio WHEN abre THEN vuelve el bloque plan con el cambio y los demás sin cambios", async () => {
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    mocks.respuestaSync = () => ({
      data: { plan: { version: "p2", ...plan(5) }, sesiones: sinCambios("s1"), clases: sinCambios("c1"), racha: sinCambios("r1") },
      error: null,
    });
    await reabrir();
    expect(useAthleteStore.getState().planAlumno?.ejerciciosEnRutina.find((e) => e.id === ER_1)?.series).toBe(5);
    expect(useAthleteStore.getState().versionesSync?.plan).toBe("p2");
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE]);
  });

  it("GIVEN el coach quitó un ejercicio WHEN abre THEN el ejercicio desaparece", async () => {
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    mocks.respuestaSync = () => ({
      data: { plan: { version: "p3", ...plan(3, false) }, sesiones: sinCambios("s1"), clases: sinCambios("c1"), racha: sinCambios("r1") },
      error: null,
    });
    await reabrir();
    expect(useAthleteStore.getState().planAlumno?.ejerciciosEnRutina.map((e) => e.id)).toEqual([ER_1]);
  });

  it("GIVEN la RPC no está desplegada (PGRST202) WHEN abre THEN funciona con las lecturas actuales", async () => {
    await abrir();
    expect(pedidosDeDatos()[0]).toBe("rpc:sync_alumno");
    expect(mocks.fetchPlanAlumno).toHaveBeenCalledWith(A);
    expect(pedidosDeDatos()).toEqual(expect.arrayContaining(["from:clases", "from:reservas", "rpc:resumen_clases_alumno"]));
    expect(useAthleteStore.getState().planAlumno?.ejerciciosEnRutina).toHaveLength(2);
    expect(useAthleteStore.getState().errorPlan).toBe(false);
  });

  it("una respuesta sin el bloque de clases (p. ej. rango inválido) cae a las lecturas de clases, sin perder el plan", async () => {
    const { clases: _omitido, ...sinClases } = respuestaCompleta();
    mocks.respuestaSync = () => ({ data: sinClases, error: null });
    await abrir();
    expect(mocks.fetchPlanAlumno).not.toHaveBeenCalled();
    expect(pedidosDeDatos()).toEqual(expect.arrayContaining(["rpc:sync_alumno", "from:clases"]));
  });

  it("TRAMPA: series registradas sin señal y todavía en la cola no se pisan con la sesión del servidor", async () => {
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    // El alumno arranca el día y completa 2 series sin señal: quedan en la cola.
    const st = useAthleteStore.getState();
    expect(st.loadStudentSession(A, DIA_ID)).toBe(true);
    const sesion = useAthleteStore.getState().currentSession;
    const completadas = {
      ...sesion,
      ejercicios: sesion.ejercicios.map((ej, i) =>
        i === 0
          ? { ...ej, series: ej.series.map((s, j) => (j < 2 ? { ...s, completada: true, peso_kg: 80 + j, reps_hechas: 8, completedAt: new Date().toISOString() } : s)) }
          : ej,
      ),
    };
    useAthleteStore.setState({ currentSession: completadas, sessionStartedAt: Date.now() });
    useOfflineQueueStore.setState({
      pendingEvents: [{ id: "ev-1", action: "SET_COMPLETED", payload: { sesionId: completadas.id }, timestamp: Date.now() } as any],
    });
    const antes = useAthleteStore.getState().currentSession.ejercicios[0]!.series.map((s) => [s.completada, s.peso_kg]);

    // Vuelve la señal: sync_alumno responde antes de que la cola suba, con la sesión del servidor sin esas series.
    mocks.respuestaSync = () => ({
      data: {
        plan: sinCambios("p1"),
        sesiones: {
          version: "s2",
          recientes: [],
          enCurso: [{ id: SESION_REMOTA, dia_id: DIA_ID, dia_sugerido_id: null, motivo_cambio_dia: null, fecha: ahoraIso(), estado: "EN_CURSO", updated_at: ahoraIso(), registro_series: [{ id: "00000000-0000-4000-8000-000000007442", sesion_id: SESION_REMOTA, ejercicio_id: EJ_1, numero_serie: 1, peso_kg: 40, reps_hechas: 5, completada: true, created_at: ahoraIso(), updated_at: ahoraIso() }] }],
        },
        clases: sinCambios("c1"),
        racha: sinCambios("r1"),
      },
      error: null,
    });
    mocks.pedidos.length = 0;
    vi.setSystemTime(Date.now() + 60_000);
    await useAthleteStore.getState().cargarPlanAlumno();
    expect(pedidosDeDatos()).toEqual(["rpc:sync_alumno"]);
    const despues = useAthleteStore.getState().currentSession;
    expect(despues.id).toBe(completadas.id);
    expect(despues.ejercicios[0]!.series.map((s) => [s.completada, s.peso_kg])).toEqual(antes);
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(1);
  });

  it("TRAMPA: con dos alumnos en el mismo teléfono, el segundo no manda las versiones guardadas del primero", async () => {
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    expect(useAthleteStore.getState().versionesSync).toMatchObject({ plan: "p1", sesiones: "s1", racha: "r1" });

    // Inicia sesión B en el mismo teléfono; el estado en memoria de A todavía no se limpió.
    mocks.usuario = B;
    setStorageUser(B);
    olvidarIdentidadAlumno();
    mocks.pedidos.length = 0;
    vi.setSystemTime(Date.now() + 120_000);
    mocks.respuestaSync = () => ({ data: respuestaCompleta(), error: null });
    await abrir();
    const enviadas = versionesEnviadas();
    expect(enviadas).not.toBeNull();
    expect(enviadas?.plan ?? null).toBeNull();
    expect(enviadas?.sesiones ?? null).toBeNull();
    expect(enviadas?.racha ?? null).toBeNull();
    expect(enviadas?.clases ?? null).toBeNull();
  });
});
