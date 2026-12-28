import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { esUuid } from "@/lib/athlete/uuid";

type FilaSesion = {
  id: string;
  alumno_id: string;
  dia_id: string | null;
  fecha: string;
  estado: string;
  dia_sugerido_id?: string | null;
  motivo_cambio_dia?: string | null;
};

const { sesionesServidor, eqCallsRegistroSesiones, planActualRef } = vi.hoisted(() => ({
  sesionesServidor: new Map<string, FilaSesion>(),
  eqCallsRegistroSesiones: [] as Array<[string, unknown]>,
  planActualRef: { current: null as any },
}));

function crearQueryBuilderTabla(table: string) {
  const filtros: Array<[string, unknown]> = [];
  const builder: Record<string, any> = {
    select: () => builder,
    eq: (col: string, val: unknown) => {
      if (table === "registro_sesiones") {
        eqCallsRegistroSesiones.push([col, val]);
      }
      filtros.push([col, val]);
      return builder;
    },
    in: () => builder,
    is: () => builder,
    order: () => builder,
    limit: async () => {
      if (table !== "registro_sesiones") return { data: [], error: null };
      const filas = Array.from(sesionesServidor.values()).filter((fila) =>
        filtros.every(([col, val]) => (fila as Record<string, unknown>)[col] === val),
      );
      return {
        data: filas.map((f) => ({ id: f.id, dia_id: f.dia_id, fecha: f.fecha })),
        error: null,
      };
    },
    upsert: async (payload: Record<string, unknown>, opts?: { ignoreDuplicates?: boolean }) => {
      if (table === "registro_sesiones") {
        const id = String(payload.id);
        const previa = sesionesServidor.get(id);
        const nueva: FilaSesion = {
          id,
          alumno_id: String(payload.alumno_id ?? previa?.alumno_id ?? ""),
          dia_id: (payload.dia_id as string | null) ?? previa?.dia_id ?? null,
          fecha: String(payload.fecha ?? previa?.fecha ?? new Date().toISOString()),
          estado: String(payload.estado ?? previa?.estado ?? "EN_CURSO"),
          dia_sugerido_id: (payload.dia_sugerido_id as string | null | undefined) ?? previa?.dia_sugerido_id ?? null,
          motivo_cambio_dia: (payload.motivo_cambio_dia as string | null | undefined) ?? previa?.motivo_cambio_dia ?? null,
        };
        if (!previa || !opts?.ignoreDuplicates) {
          sesionesServidor.set(id, nueva);
        }
      }
      return { error: null };
    },
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return builder;
}

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } }),
      getSession: async () => ({ data: { session: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } } }),
    },
    from: (table: string) => crearQueryBuilderTabla(table),
    // GOZS-1651: sin registrar_entrenamiento_lote (PGRST202) la cola usa los upsert que este stub emula.
    rpc: async (fn: string) =>
      fn === "registrar_entrenamiento_lote"
        ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
        : { data: [], error: null },
  },
}));

vi.mock("@/services/plan-alumno-service", async (orig) => {
  const actual = await orig<typeof import("@/services/plan-alumno-service")>();
  return {
    ...actual,
    fetchPlanAlumno: vi.fn(async () => planActualRef.current),
  };
});

vi.mock("@/lib/sound", async (orig) => ({
  ...(await orig<typeof import("@/lib/sound")>()),
  playRestTimerAlert: vi.fn(),
  triggerHapticVibration: vi.fn(),
}));

import { fetchSesionesRecientesAlumno } from "@/services/sesion-alumno-service";
import { useAthleteStore } from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111111";
const EJ_1_ID = "44444444-4444-4444-8444-444444444441";

const PLAN_V1_ID = "22222222-2222-4222-8222-222222222201";
const DIA_V1_1_ID = "33333333-3333-4333-8333-333333333101";
const DIA_V1_2_ID = "33333333-3333-4333-8333-333333333102";

const PLAN_V2_ID = "22222222-2222-4222-8222-222222222202";
const DIA_V2_1_ID = "33333333-3333-4333-8333-333333333201";
const DIA_V2_2_ID = "33333333-3333-4333-8333-333333333202";

function construirPlan(opts: {
  planId: string;
  dia1Id: string;
  dia2Id: string;
  nivelVista?: "SIMPLE" | "PRO";
}) {
  return {
    alumnos: [
      {
        id: ALUMNO_ID,
        nombre_completo: "Alumno Prueba",
        nivel_vista_alumno: opts.nivelVista ?? ("SIMPLE" as const),
      },
    ],
    planes: [
      {
        id: opts.planId,
        alumno_id: ALUMNO_ID,
        nombre: `Plan ${opts.planId.slice(-2)}`,
        estado: "ACTIVO" as const,
      },
    ],
    dias: [
      { id: opts.dia1Id, plan_id: opts.planId, orden: 1, nombre: "Día 1" },
      { id: opts.dia2Id, plan_id: opts.planId, orden: 2, nombre: "Día 2" },
    ],
    ejerciciosEnRutina: [
      {
        id: `55555555-5555-4555-8555-${opts.dia1Id.slice(-12)}`,
        dia_id: opts.dia1Id,
        ejercicio_id: EJ_1_ID,
        orden: 1,
        series: 3,
        repeticiones: "8",
        descanso_segundos: 90,
        rpe_objetivo: 8,
        tipo_serie: "NORMAL",
      },
      {
        id: `66666666-6666-4666-8666-${opts.dia2Id.slice(-12)}`,
        dia_id: opts.dia2Id,
        ejercicio_id: EJ_1_ID,
        orden: 1,
        series: 3,
        repeticiones: "10",
        descanso_segundos: 90,
        rpe_objetivo: 8,
        tipo_serie: "NORMAL",
      },
    ],
    ejercicios: [{ id: EJ_1_ID, nombre: "Sentadilla", musculos_principales: ["Cuádriceps"] }],
  };
}

const PLAN_V1 = construirPlan({
  planId: PLAN_V1_ID,
  dia1Id: DIA_V1_1_ID,
  dia2Id: DIA_V1_2_ID,
});

const PLAN_V2 = construirPlan({
  planId: PLAN_V2_ID,
  dia1Id: DIA_V2_1_ID,
  dia2Id: DIA_V2_2_ID,
  nivelVista: "PRO",
});

describe("GOZS-1059 (GH #790): sesión EN_CURSO al recargar, cambio de plan y limpieza de diaSugeridoId", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T15:00:00.000Z"));
    sesionesServidor.clear();
    eqCallsRegistroSesiones.length = 0;
    planActualRef.current = PLAN_V1;
    resetBackoffCola();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: PLAN_V1 as any,
      sesionesCompletadas: [],
      fechasSesionesServidor: [],
      historialSesiones: [],
      vistaElegidaPorAlumno: null,
      vistaRecomendadaCoach: "SIMPLE",
      nivelVistaAlumno: "SIMPLE",
    });
  });

  afterEach(() => {
    resetBackoffCola();
    vi.useRealTimers();
  });

  it("1. fetchSesionesRecientesAlumno aplica .eq('estado', 'COMPLETADA') y excluye sesiones EN_CURSO", async () => {
    const idEnCurso = "77777777-7777-4777-8777-777777777701";
    const idCompletada = "77777777-7777-4777-8777-777777777702";
    sesionesServidor.set(idEnCurso, {
      id: idEnCurso,
      alumno_id: ALUMNO_ID,
      dia_id: DIA_V1_1_ID,
      fecha: "2026-12-02T15:05:00.000Z",
      estado: "EN_CURSO",
    });
    sesionesServidor.set(idCompletada, {
      id: idCompletada,
      alumno_id: ALUMNO_ID,
      dia_id: DIA_V1_2_ID,
      fecha: "2026-12-01T18:00:00.000Z",
      estado: "COMPLETADA",
    });

    const resultado = await fetchSesionesRecientesAlumno(ALUMNO_ID);

    expect(eqCallsRegistroSesiones).toContainEqual(["alumno_id", ALUMNO_ID]);
    expect(eqCallsRegistroSesiones).toContainEqual(["estado", "COMPLETADA"]);
    expect(resultado).toEqual([
      { id: idCompletada, dia_id: DIA_V1_2_ID, fecha: "2026-12-01T18:00:00.000Z" },
    ]);
  });

  it("2. empezarDia(D) → serie 1 → sync online (EN_CURSO) → cargarPlanAlumno() → empezarDia(D) conserva UUID, serie 1 y sessionStartedAt", async () => {
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const idInicial = useAthleteStore.getState().currentSession.id;
    const ejId = useAthleteStore.getState().currentSession.ejercicios[0]!.id;
    expect(esUuid(idInicial)).toBe(true);

    useAthleteStore.getState().completeSet(ejId, 1);
    const startedAtInicial = useAthleteStore.getState().sessionStartedAt;
    expect(startedAtInicial).not.toBeNull();

    // Sincronizar la 1ª serie online (crea registro_sesiones con estado EN_CURSO)
    await useOfflineQueueStore.getState().flushQueue();
    expect(sesionesServidor.get(idInicial)?.estado).toBe("EN_CURSO");

    // Volver al inicio y recargar plan (simula remonte de InicioMisDias / recarga PWA)
    useAthleteStore.getState().volverAlInicio();
    await useAthleteStore.getState().cargarPlanAlumno();

    expect(useAthleteStore.getState().sesionesCompletadas.some((s) => s.id === idInicial)).toBe(false);
    expect(useAthleteStore.getState().fechasSesionesServidor).toEqual([]);

    // Retomar el mismo día
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const estadoTrasRetomar = useAthleteStore.getState();
    expect(estadoTrasRetomar.currentSession.id).toBe(idInicial);
    expect(estadoTrasRetomar.currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
    expect(estadoTrasRetomar.sessionStartedAt).toBe(startedAtInicial);
    expect(estadoTrasRetomar.sesionesCompletadas.some((s) => s.id === idInicial)).toBe(false);
  });

  it("3. Doble recarga consecutiva (cargarPlanAlumno() × 2) con sesión EN_CURSO en servidor mantiene el progreso local intacto", async () => {
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const idInicial = useAthleteStore.getState().currentSession.id;
    const ejId = useAthleteStore.getState().currentSession.ejercicios[0]!.id;

    useAthleteStore.getState().completeSet(ejId, 1);
    const startedAtInicial = useAthleteStore.getState().sessionStartedAt;
    await useOfflineQueueStore.getState().flushQueue();
    expect(sesionesServidor.get(idInicial)?.estado).toBe("EN_CURSO");

    useAthleteStore.getState().volverAlInicio();
    await useAthleteStore.getState().cargarPlanAlumno();
    await useAthleteStore.getState().cargarPlanAlumno();

    const trasDobleRecarga = useAthleteStore.getState();
    expect(trasDobleRecarga.currentSession.id).toBe(idInicial);
    expect(trasDobleRecarga.currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
    expect(trasDobleRecarga.sessionStartedAt).toBe(startedAtInicial);
    expect(trasDobleRecarga.sesionesCompletadas).toEqual([]);

    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    expect(useAthleteStore.getState().currentSession.id).toBe(idInicial);
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
    expect(useAthleteStore.getState().sessionStartedAt).toBe(startedAtInicial);
  });

  it("4. Sesión COMPLETADA en servidor sí entra en sesionesCompletadas y al reabrir el día genera un UUID nuevo limpio", async () => {
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const idPrevio = useAthleteStore.getState().currentSession.id;
    const ejId = useAthleteStore.getState().currentSession.ejercicios[0]!.id;
    useAthleteStore.getState().completeSet(ejId, 1);

    // Simular que la sesión figura COMPLETADA en servidor (p.ej. cerrada desde otro dispositivo)
    const fechaServidor = "2026-12-02T14:30:00.000Z";
    sesionesServidor.set(idPrevio, {
      id: idPrevio,
      alumno_id: ALUMNO_ID,
      dia_id: DIA_V1_1_ID,
      fecha: fechaServidor,
      estado: "COMPLETADA",
    });

    await useAthleteStore.getState().cargarPlanAlumno();

    expect(useAthleteStore.getState().sesionesCompletadas.some((s) => s.id === idPrevio)).toBe(true);
    expect(useAthleteStore.getState().fechasSesionesServidor).toContain(fechaServidor);

    // Al reabrir el día debe crear una sesión nueva y limpia con otro UUID
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const nueva = useAthleteStore.getState();
    expect(esUuid(nueva.currentSession.id)).toBe(true);
    expect(nueva.currentSession.id).not.toBe(idPrevio);
    expect(nueva.currentSession.ejercicios[0]!.series.every((s) => !s.completada)).toBe(true);
    expect(nueva.sessionStartedAt).toBeNull();
  });

  it("5a. Reemplazo de plan (nuevos dia_id) con series completadas preserva currentSession y actualiza plan/vista; al finalizar usa plan nuevo", async () => {
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const idEnCurso = useAthleteStore.getState().currentSession.id;
    const ejId = useAthleteStore.getState().currentSession.ejercicios[0]!.id;
    useAthleteStore.getState().completeSet(ejId, 1);
    const startedAt = useAthleteStore.getState().sessionStartedAt;

    // El coach clona/re-asigna un plan nuevo con UUIDs de días distintos y vista PRO
    planActualRef.current = PLAN_V2;
    await useAthleteStore.getState().cargarPlanAlumno();

    const estado = useAthleteStore.getState();
    expect(estado.planAlumno?.planes[0]?.id).toBe(PLAN_V2_ID);
    expect(estado.vistaRecomendadaCoach).toBe("PRO");
    expect(estado.nivelVistaAlumno).toBe("PRO");
    expect(estado.currentSession.id).toBe(idEnCurso);
    expect(estado.currentSession.dia_id).toBe(DIA_V1_1_ID);
    expect(estado.currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
    expect(estado.sessionStartedAt).toBe(startedAt);

    // Al finalizar la sesión vieja, iniciar un día del plan nuevo genera sesión nueva limpia
    useAthleteStore.getState().marcarDiaCompletado(DIA_V1_1_ID, { omitirRecargaProgreso: true });
    useAthleteStore.getState().empezarDia(DIA_V2_1_ID);

    const siguiente = useAthleteStore.getState();
    expect(esUuid(siguiente.currentSession.id)).toBe(true);
    expect(siguiente.currentSession.id).not.toBe(idEnCurso);
    expect(siguiente.currentSession.dia_id).toBe(DIA_V2_1_ID);
    expect(siguiente.currentSession.ejercicios[0]!.series.every((s) => !s.completada)).toBe(true);
  });

  it("5b. Reemplazo de plan SIN series completadas carga el día del plan nuevo normalmente", async () => {
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    const idSinSeries = useAthleteStore.getState().currentSession.id;

    planActualRef.current = PLAN_V2;
    await useAthleteStore.getState().cargarPlanAlumno();

    const estado = useAthleteStore.getState();
    expect(estado.planAlumno?.planes[0]?.id).toBe(PLAN_V2_ID);
    expect(estado.currentSession.dia_id).toBe(DIA_V2_1_ID);
    expect(esUuid(estado.currentSession.id)).toBe(true);
    expect(estado.currentSession.id).not.toBe(idSinSeries);
  });

  it("6a. Al finalizar una sesión con cambio de día, limpia diaSugeridoId y motivoCambioDia para la siguiente sesión", () => {
    useAthleteStore.getState().elegirOtroDia(DIA_V1_2_ID, "POCO_TIEMPO", DIA_V1_1_ID);
    useAthleteStore.getState().empezarDia(DIA_V1_2_ID);
    const ejId = useAthleteStore.getState().currentSession.ejercicios[0]!.id;
    useAthleteStore.getState().completeSet(ejId, 1);

    useAthleteStore.getState().marcarDiaCompletado(DIA_V1_2_ID, { omitirRecargaProgreso: true });

    const trasCierre = useAthleteStore.getState();
    expect(trasCierre.historialSesiones[0]?.sesion.dia_sugerido_id).toBe(DIA_V1_1_ID);
    expect(trasCierre.historialSesiones[0]?.sesion.motivo_cambio_dia).toBe("POCO_TIEMPO");
    expect(trasCierre.diaSugeridoId).toBeNull();
    expect(trasCierre.motivoCambioDia).toBeNull();

    // Siguiente sesión de otro día sale limpia sin arrastrar motivo ni sugerido anterior
    useAthleteStore.getState().empezarDia(DIA_V1_1_ID);
    expect(useAthleteStore.getState().currentSession.dia_sugerido_id).toBeNull();
    expect(useAthleteStore.getState().currentSession.motivo_cambio_dia).toBeNull();
  });

  it("6b. En cargarPlanAlumno(), si diaSugeridoId ya no pertenece al plan activo se limpia del estado raíz sin perder el de currentSession en curso", async () => {
    useAthleteStore.getState().elegirOtroDia(DIA_V1_2_ID, "MOLESTIA", DIA_V1_1_ID);
    useAthleteStore.getState().empezarDia(DIA_V1_2_ID);
    const ejId = useAthleteStore.getState().currentSession.ejercicios[0]!.id;
    useAthleteStore.getState().completeSet(ejId, 1);

    // El plan cambia a PLAN_V2 donde DIA_V1_1_ID ya no existe
    planActualRef.current = PLAN_V2;
    await useAthleteStore.getState().cargarPlanAlumno();

    const estado = useAthleteStore.getState();
    // Estado raíz limpio (no apunta a un plan inactivo)
    expect(estado.diaSugeridoId).toBeNull();
    expect(estado.motivoCambioDia).toBeNull();
    // La sesión en curso preservada mantiene su propio dia_sugerido_id y motivo_cambio_dia
    expect(estado.currentSession.dia_sugerido_id).toBe(DIA_V1_1_ID);
    expect(estado.currentSession.motivo_cambio_dia).toBe("MOLESTIA");

    // Al finalizar y empezar un día del plan nuevo, no se arrastra el sugerido del plan inactivo
    useAthleteStore.getState().marcarDiaCompletado(DIA_V1_2_ID, { omitirRecargaProgreso: true });
    useAthleteStore.getState().empezarDia(DIA_V2_1_ID);
    expect(useAthleteStore.getState().currentSession.dia_sugerido_id).toBeNull();
    expect(useAthleteStore.getState().currentSession.motivo_cambio_dia).toBeNull();
  });
});
