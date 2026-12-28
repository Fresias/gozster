import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const AUTH_UID = "f6691d62-5f7e-4aca-8fc6-d8cddf759b34";
const PLAN_ID = "11111111-1111-4111-8111-111111111101";
const DIA_ID = "22222222-2222-4222-8222-222222222201";
const ER_1_ID = "33333333-3333-4333-8333-333333333301";
const ER_2_ID = "33333333-3333-4333-8333-333333333302";
const ER_3_ID = "33333333-3333-4333-8333-333333333303";
const EJ_1_ID = "44444444-4444-4444-8444-444444444401";
const EJ_2_ID = "44444444-4444-4444-8444-444444444402";
const EJ_3_ID = "44444444-4444-4444-8444-444444444403";

type Fila = Record<string, unknown>;

const state = vi.hoisted(() => ({
  authUser: { id: "f6691d62-5f7e-4aca-8fc6-d8cddf759b34" } as { id: string } | null,
  sesionesDb: new Map<string, Fila>(),
  seriesDb: new Map<string, Fila>(),
  selectQueries: [] as Array<{ table: string; eqs: Array<[string, unknown]> }>,
  planOverride: null as unknown,
  rpcCalls: [] as string[],
}));

function buildSelectChain(table: string) {
  const eqs: Array<[string, unknown]> = [];
  const ins: Array<[string, unknown[]]> = [];
  const queryRecord = { table, eqs };
  state.selectQueries.push(queryRecord);

  const resolveRows = () => {
    if (table === "registro_sesiones") {
      let rows = Array.from(state.sesionesDb.values());
      for (const [col, val] of eqs) {
        rows = rows.filter((r) => r[col] === val);
      }
      // Adjuntar registro_series anidadas si alguien pidió select con registro_series(*)
      return rows.map((ses) => ({
        ...ses,
        registro_series: Array.from(state.seriesDb.values()).filter((sr) => sr.sesion_id === ses.id),
      }));
    }
    if (table === "registro_series") {
      let rows = Array.from(state.seriesDb.values());
      for (const [col, val] of eqs) {
        rows = rows.filter((r) => r[col] === val);
      }
      for (const [col, vals] of ins) {
        rows = rows.filter((r) => vals.includes(r[col]));
      }
      return rows.map((sr) => ({
        ...sr,
        ejercicios: { id: sr.ejercicio_id, nombre: `Ej ${String(sr.ejercicio_id).slice(-2)}` },
      }));
    }
    return [];
  };

  const chain: any = {
    select: () => chain,
    eq: (col: string, val: unknown) => {
      eqs.push([col, val]);
      return chain;
    },
    in: (col: string, vals: unknown[]) => {
      ins.push([col, vals]);
      return chain;
    },
    order: () => chain,
    limit: () => chain,
    maybeSingle: () => Promise.resolve({ data: resolveRows()[0] ?? null, error: null }),
    then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
      resolve({ data: resolveRows(), error: null }),
  };
  return chain;
}

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: state.authUser }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: state.authUser ? { user: state.authUser } : null }, error: null })),
    },
    // OPT-13: el historial llega por RPC y el servidor filtra por auth.uid(). Las demás RPC responden
    // como base sin desplegar (PGRST202) para que el envío use el respaldo de upserts.
    rpc: vi.fn(async (fn: string) => {
      state.rpcCalls.push(fn);
      if (fn !== "historial_sesiones_alumno") {
        return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
      }
      const uid = state.authUser?.id;
      const sesiones = Array.from(state.sesionesDb.values())
        .filter((ses) => uid && ses.alumno_id === uid)
        .map((ses) => ({
          ...ses,
          records: 0,
          series: Array.from(state.seriesDb.values())
            .filter((sr) => sr.sesion_id === ses.id)
            .map((sr) => ({ ...sr, ejercicio_nombre: null })),
        }));
      return { data: { sesiones, siguiente: null }, error: null };
    }),
    from: (table: string) => ({
      select: () => buildSelectChain(table),
      upsert: async (payload: Fila | Fila[], opts?: { ignoreDuplicates?: boolean }) => {
        const filas = Array.isArray(payload) ? payload : [payload];
        if (table === "registro_sesiones") {
          for (const f of filas) {
            const id = String(f.id);
            const prev = state.sesionesDb.get(id);
            if (!prev) {
              state.sesionesDb.set(id, {
                fecha: new Date().toISOString(),
                estado: "EN_CURSO",
                ...f,
              });
            } else if (!opts?.ignoreDuplicates) {
              state.sesionesDb.set(id, { ...prev, ...f });
            }
          }
        } else if (table === "registro_series") {
          const now = new Date().toISOString();
          for (const f of filas) {
            const key = `${f.sesion_id}:${f.ejercicio_id}:${f.numero_serie}`;
            state.seriesDb.set(key, {
              id: `row-${key}`,
              created_at: now,
              updated_at: now,
              ...f,
            });
          }
        }
        return { error: null };
      },
    }),
  },
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: state.authUser }, error: null })),
    },
  }),
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_ANON_KEY: "test-anon-key",
}));

vi.mock("@/services/plan-alumno-service", async (orig) => {
  const real = await orig<typeof import("@/services/plan-alumno-service")>();
  return {
    ...real,
    fetchPlanAlumno: vi.fn(async () => state.planOverride),
  };
});

vi.mock("@/lib/sound", async (orig) => ({
  ...(await orig<typeof import("@/lib/sound")>()),
  playRestTimerAlert: vi.fn(),
  triggerHapticVibration: vi.fn(),
}));

import {
  DEFAULT_ATHLETE_ID,
  resolverAlumnoIdParaEscritura,
  useAthleteStore,
} from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";
import { setStorageUser } from "@/lib/user-storage";
import {
  activarYSincronizarAlAbrir,
  manejarReconexionOnline,
} from "@/components/athlete/athlete-shell";

function crearPlanPrueba(alumnoId = AUTH_UID) {
  return {
    alumnos: [
      {
        id: alumnoId,
        nombre_completo: "Alumno Dogfood C3",
        nivel_vista_alumno: "SIMPLE" as const,
        onboarding_completado: true,
      },
    ],
    planes: [{ id: PLAN_ID, alumno_id: alumnoId, nombre: "Plan C3", estado: "ACTIVO" as const }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1 - Torso Superserie" }],
    ejerciciosEnRutina: [
      {
        id: ER_1_ID,
        dia_id: DIA_ID,
        ejercicio_id: EJ_1_ID,
        orden: 1,
        series: 3,
        repeticiones: "8",
        descanso_segundos: 0,
        rpe_objetivo: 8,
        es_superserie: true,
        grupo_superserie: 1,
        tipo_serie: "NORMAL",
      },
      {
        id: ER_2_ID,
        dia_id: DIA_ID,
        ejercicio_id: EJ_2_ID,
        orden: 2,
        series: 3,
        repeticiones: "10",
        descanso_segundos: 120,
        rpe_objetivo: 8,
        es_superserie: true,
        grupo_superserie: 1,
        tipo_serie: "NORMAL",
      },
      {
        id: ER_3_ID,
        dia_id: DIA_ID,
        ejercicio_id: EJ_3_ID,
        orden: 3,
        series: 3,
        repeticiones: "8",
        descanso_segundos: 90,
        rpe_objetivo: 8,
        es_superserie: false,
        grupo_superserie: null,
        tipo_serie: "NORMAL",
      },
    ],
    ejercicios: [
      { id: EJ_1_ID, nombre: "Press Plano", musculos_principales: ["Pecho"] },
      { id: EJ_2_ID, nombre: "Remo con Barra", musculos_principales: ["Espalda"] },
      { id: EJ_3_ID, nombre: "Sentadilla con Barra", musculos_principales: ["Piernas"] },
    ],
  };
}

describe("GOZS-1108 (Dogfood C3 A-1 + A-2): alumno_id real, Historial limpio y sync de sesión EN_CURSO", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T11:10:00.000Z"));
    state.authUser = { id: AUTH_UID };
    state.sesionesDb.clear();
    state.seriesDb.clear();
    state.rpcCalls.length = 0;
    state.selectQueries.length = 0;
    state.planOverride = crearPlanPrueba(AUTH_UID);
    setStorageUser(null);
    resetBackoffCola();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: null,
      sesionesCompletadas: [],
      fechasSesionesServidor: [],
      historialSesiones: [],
      historialError: null,
      toastSesion: null,
    });
  });

  afterEach(() => {
    resetBackoffCola();
    setStorageUser(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("A-1: resolverAlumnoIdParaEscritura ignora DEFAULT_ATHLETE_ID", () => {
    it("ignora DEFAULT_ATHLETE_ID en currentSession y prefiere planAlumno o storage user", () => {
      const base = useAthleteStore.getState();
      expect(base.currentSession.studentId).toBe(DEFAULT_ATHLETE_ID);

      // Sin plan ni storage user: devuelve null (nunca DEFAULT_ATHLETE_ID)
      expect(resolverAlumnoIdParaEscritura(base, base.currentSession)).toBeNull();

      // Con storage user: devuelve el uid del storage
      setStorageUser(AUTH_UID);
      expect(resolverAlumnoIdParaEscritura(base, base.currentSession)).toBe(AUTH_UID);
      setStorageUser(null);

      // Con planAlumno: devuelve el id del plan aunque currentSession siga en DEFAULT_ATHLETE_ID
      useAthleteStore.setState({ planAlumno: crearPlanPrueba(AUTH_UID) as any });
      const conPlan = useAthleteStore.getState();
      expect(conPlan.currentSession.studentId).toBe(DEFAULT_ATHLETE_ID);
      expect(resolverAlumnoIdParaEscritura(conPlan, conPlan.currentSession)).toBe(AUTH_UID);
    });

    it("rechaza escrituras cuando currentSession.studentId es DEFAULT_ATHLETE_ID y no hay alumno real", async () => {
      const store = useAthleteStore.getState();
      expect(store.currentSession.studentId).toBe(DEFAULT_ATHLETE_ID);

      store.empezarDia(DIA_ID);
      expect(useAthleteStore.getState().toastSesion?.mensaje).toBeTruthy();

      const syncRes = await store.syncSessionToSupabase();
      expect(syncRes.success).toBe(false);

      const cuestRes = await store.saveCuestionarioInicial({ objetivo_principal: "Fuerza" });
      expect(cuestRes.success).toBe(false);

      const serialized = JSON.stringify({
        eventos: useOfflineQueueStore.getState().pendingEvents,
        sesiones: Array.from(state.sesionesDb.values()),
      });
      expect(serialized).not.toContain(DEFAULT_ATHLETE_ID);
    });

    it("cargarHistorialSesiones en contexto limpio (DEFAULT_ATHLETE_ID, sin plan ni localStorage) usa auth.uid() y carga sesiones + series", async () => {
      const sesionId = "55555555-5555-4555-8555-555555555501";
      state.sesionesDb.set(sesionId, {
        id: sesionId,
        alumno_id: AUTH_UID,
        dia_id: DIA_ID,
        fecha: "2026-12-04T10:30:00.000Z",
        duracion_minutos: 28,
        estado: "COMPLETADA",
        volumen_total_kg: 3215,
        effective_volume_kg: 3215,
      });
      state.seriesDb.set(`${sesionId}:${EJ_1_ID}:1`, {
        id: "sr-1",
        sesion_id: sesionId,
        ejercicio_id: EJ_1_ID,
        numero_serie: 1,
        peso_kg: 82.5,
        reps_hechas: 8,
        rpe_real: 8,
        completada: true,
        set_type: "NORMAL",
      });

      // Contexto limpio: currentSession tiene DEFAULT_ATHLETE_ID, planAlumno = null, storageUser = null
      expect(useAthleteStore.getState().currentSession.studentId).toBe(DEFAULT_ATHLETE_ID);
      expect(useAthleteStore.getState().planAlumno).toBeNull();

      await useAthleteStore.getState().cargarHistorialSesiones();

      // OPT-13: 1 RPC que filtra por auth.uid() en el servidor; ninguna lectura con DEFAULT_ATHLETE_ID.
      expect(state.rpcCalls).toEqual(["historial_sesiones_alumno"]);
      expect(state.selectQueries.some((q) => q.eqs.some(([, v]) => v === DEFAULT_ATHLETE_ID))).toBe(false);

      const hist = useAthleteStore.getState().historialSesiones;
      expect(hist).toHaveLength(1);
      expect(hist[0]!.sesion.id).toBe(sesionId);
      expect(hist[0]!.series).toHaveLength(1);
      expect(hist[0]!.series[0]!.peso_kg).toBe(82.5);
    });

    it("cargarHistorialSesiones sin auth ni alumno real no consulta Supabase con DEFAULT_ATHLETE_ID", async () => {
      state.authUser = null;
      await useAthleteStore.getState().cargarHistorialSesiones();
      expect(state.selectQueries).toHaveLength(0);
      expect(state.rpcCalls).toHaveLength(0);
    });
  });

  describe("A-2: 2 series online + 3 offline suben en EN_CURSO sin Terminar sesión y contexto nuevo las retoma", () => {
    it("sube las 2 series online automáticamente y las 3 offline al reconectar (5 filas en registro_series sin WORKOUT_SESSION_COMPLETED)", async () => {
      useAthleteStore.setState({ planAlumno: crearPlanPrueba(AUTH_UID) as any });
      setStorageUser(AUTH_UID);
      useAthleteStore.getState().empezarDia(DIA_ID);
      const sesionId = useAthleteStore.getState().currentSession.id;

      // 1. Registrar 2 series online (Vuelta 1 de Superserie: 82.5×8 y 52.5×10)
      useAthleteStore.getState().updateSetField(ER_1_ID, 1, "peso_kg", 82.5);
      useAthleteStore.getState().updateSetField(ER_1_ID, 1, "reps_hechas", 8);
      useAthleteStore.getState().completeSet(ER_1_ID, 1);

      useAthleteStore.getState().updateSetField(ER_2_ID, 1, "peso_kg", 52.5);
      useAthleteStore.getState().updateSetField(ER_2_ID, 1, "reps_hechas", 10);
      useAthleteStore.getState().completeSet(ER_2_ID, 1);

      // El debounce breve coalescea ambas series y flushea automáticamente estando online
      await vi.advanceTimersByTimeAsync(100);

      expect(state.sesionesDb.get(sesionId)).toMatchObject({
        id: sesionId,
        alumno_id: AUTH_UID,
        estado: "EN_CURSO",
      });
      expect(state.seriesDb.size).toBe(2);
      expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);

      // 2. Cortar señal y registrar 3 series offline (85×8, 55×10 y 100×8)
      useOfflineQueueStore.getState().setOnlineStatus(false);

      useAthleteStore.getState().updateSetField(ER_1_ID, 2, "peso_kg", 85);
      useAthleteStore.getState().updateSetField(ER_1_ID, 2, "reps_hechas", 8);
      useAthleteStore.getState().completeSet(ER_1_ID, 2);

      useAthleteStore.getState().updateSetField(ER_2_ID, 2, "peso_kg", 55);
      useAthleteStore.getState().updateSetField(ER_2_ID, 2, "reps_hechas", 10);
      useAthleteStore.getState().completeSet(ER_2_ID, 2);

      useAthleteStore.getState().updateSetField(ER_3_ID, 1, "peso_kg", 100);
      useAthleteStore.getState().updateSetField(ER_3_ID, 1, "reps_hechas", 8);
      useAthleteStore.getState().completeSet(ER_3_ID, 1);

      await vi.advanceTimersByTimeAsync(100);
      expect(state.seriesDb.size).toBe(2); // siguen solo las 2 online en el servidor
      expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(3);

      // 3. Reconectar SIN pulsar «Terminar sesión»
      useOfflineQueueStore.getState().setOnlineStatus(true);
      await manejarReconexionOnline(() => useOfflineQueueStore.getState().flushQueue());

      // Las 5 filas existen en registro_series y la sesión sigue EN_CURSO (sin evento de cierre)
      expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
      expect(state.sesionesDb.get(sesionId)?.estado).toBe("EN_CURSO");
      expect(state.seriesDb.size).toBe(5);

      const volumenTotal = Array.from(state.seriesDb.values()).reduce(
        (acc, r) => acc + Number(r.peso_kg) * Number(r.reps_hechas),
        0,
      );
      expect(volumenTotal).toBe(3215);

      // 4. Contexto nuevo del mismo alumno (sin localStorage): retoma la sesión con las 5 series
      setStorageUser(null);
      useAthleteStore.getState().resetSessionToDefaults();
      useAthleteStore.setState({ planAlumno: null, sesionesCompletadas: [], historialSesiones: [] });

      await useAthleteStore.getState().cargarPlanAlumno();

      const retomada = useAthleteStore.getState().currentSession;
      expect(retomada.id).toBe(sesionId);
      expect(retomada.dia_id).toBe(DIA_ID);
      expect(useAthleteStore.getState().sessionStartedAt).not.toBeNull();

      const seriesCompletadas = retomada.ejercicios.flatMap((ej) =>
        ej.series.filter((s) => s.completada),
      );
      expect(seriesCompletadas).toHaveLength(5);

      // Al tocar el día para entrar, conserva las 5 series en vez de arrancar en 0/9
      useAthleteStore.getState().empezarDia(DIA_ID);
      const alEntrar = useAthleteStore.getState().currentSession.ejercicios.flatMap((ej) =>
        ej.series.filter((s) => s.completada),
      );
      expect(alEntrar).toHaveLength(5);
      expect(
        alEntrar.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0),
      ).toBe(3215);
    });

    it("activarYSincronizarAlAbrir flushea eventos pendientes rehidratados tras recarga online (F5)", async () => {
      const sesionId = "66666666-6666-4666-8666-666666666601";
      // Simular que ya hay eventos de series en la cola del usuario al abrir/recargar online
      setStorageUser(AUTH_UID);
      useOfflineQueueStore.getState().enqueueEvent({
        id: "ev-f5-1",
        action: "WORKOUT_SET_COMPLETED",
        payload: {
          sessionId: sesionId,
          alumnoId: DEFAULT_ATHLETE_ID, // Incluso un evento legado con UUID dummy se sanea con authUid()
          diaId: DIA_ID,
          ejercicioId: EJ_1_ID,
          setNumber: 1,
          pesoKg: 80,
          reps: 8,
        },
      });

      await activarYSincronizarAlAbrir();

      expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
      expect(state.sesionesDb.get(sesionId)).toMatchObject({
        id: sesionId,
        alumno_id: AUTH_UID,
        estado: "EN_CURSO",
      });
      expect(state.seriesDb.size).toBe(1);
    });

    it("no hidrata una sesión EN_CURSO remota vencida (>= 3 h sin actividad) en contexto nuevo", async () => {
      const sesionViejaId = "77777777-7777-4777-8777-777777777701";
      const haceCuatroHoras = new Date("2026-12-04T07:00:00.000Z").toISOString();
      state.sesionesDb.set(sesionViejaId, {
        id: sesionViejaId,
        alumno_id: AUTH_UID,
        dia_id: DIA_ID,
        fecha: haceCuatroHoras,
        estado: "EN_CURSO",
      });
      state.seriesDb.set(`${sesionViejaId}:${EJ_1_ID}:1`, {
        id: "sr-vieja",
        sesion_id: sesionViejaId,
        ejercicio_id: EJ_1_ID,
        numero_serie: 1,
        peso_kg: 80,
        reps_hechas: 8,
        completada: true,
        set_type: "NORMAL",
        created_at: haceCuatroHoras,
        updated_at: haceCuatroHoras,
      });

      await useAthleteStore.getState().cargarPlanAlumno();

      const sesion = useAthleteStore.getState().currentSession;
      expect(sesion.id).not.toBe(sesionViejaId);
      const completadas = sesion.ejercicios.flatMap((ej) => ej.series.filter((s) => s.completada));
      expect(completadas).toHaveLength(0);
    });
  });
});
