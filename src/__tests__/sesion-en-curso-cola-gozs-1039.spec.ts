import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1039 (GH #775): la cola offline no deja una sesión COMPLETADA por omisión.
// Sin finalización en el lote → EN_CURSO explícito; series tardías no reabren una
// sesión ya COMPLETADA; la duración cuenta desde la primera serie completada.

type Fila = Record<string, unknown>;
// Base en memoria con la semántica de prod antes de la migración de backend:
// `estado DEFAULT 'COMPLETADA'` y upsert por id (ignoreDuplicates = ON CONFLICT DO NOTHING).
const sesiones = new Map<string, Fila>();
const upsertsSesion: { payload: Fila; ignoreDuplicates: boolean }[] = [];

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "u-auth" } } }) },
    from: (table: string) => ({
      upsert: async (payload: Fila, opts?: { ignoreDuplicates?: boolean }) => {
        if (table === "registro_sesiones") {
          const ignoreDuplicates = Boolean(opts?.ignoreDuplicates);
          upsertsSesion.push({ payload, ignoreDuplicates });
          const id = payload.id as string;
          const previa = sesiones.get(id);
          if (!previa) sesiones.set(id, { estado: "COMPLETADA", ...payload });
          else if (!ignoreDuplicates) sesiones.set(id, { ...previa, ...payload });
        }
        return { error: null };
      },
    }),
  },
}));

vi.mock("@/lib/sound", async (orig) => ({
  ...(await orig<typeof import("@/lib/sound")>()),
  playRestTimerAlert: vi.fn(),
  triggerHapticVibration: vi.fn(),
}));

import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";
import { useAthleteStore } from "@/store/use-athlete-store";

const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EJ = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const SESION_A = "11111111-1111-4111-8111-111111111111";
const SESION_B = "22222222-2222-4222-8222-222222222222";
const DIA_A = "d-sugerido";
const DIA_B = "d-elegido";

const queue = () => useOfflineQueueStore.getState();
const serie = (sessionId: string, diaId: string, n: number) => ({
  id: `set-${sessionId}-${n}`,
  action: "WORKOUT_SET_COMPLETED",
  payload: { sessionId, alumnoId: ALUMNO, diaId, ejercicioId: EJ, setNumber: n, pesoKg: 9, reps: 5 },
});
const finalizacion = (sessionId: string, diaId: string) => ({
  id: `session-completed-${sessionId}`,
  action: "WORKOUT_SESSION_COMPLETED",
  payload: {
    sessionId,
    alumnoId: ALUMNO,
    diaId,
    duracionMinutos: 50,
    estado: "COMPLETADA",
    finalizadaAt: "2026-12-01T22:54:42.000Z",
  },
});

describe("GOZS-1039 · cola offline: sesión EN_CURSO hasta finalizar", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sesiones.clear();
    upsertsSesion.length = 0;
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  });
  afterEach(() => {
    resetBackoffCola();
    vi.useRealTimers();
  });

  it("GIVEN series en el día A, cambio al día B y finaliza B WHEN flush THEN A queda EN_CURSO y B COMPLETADA", async () => {
    queue().enqueueEvent(serie(SESION_A, DIA_A, 1));
    queue().enqueueEvent(serie(SESION_A, DIA_A, 2));
    queue().enqueueEvent(serie(SESION_B, DIA_B, 1));
    queue().enqueueEvent(finalizacion(SESION_B, DIA_B));

    await queue().flushQueue();

    expect(sesiones.get(SESION_A)?.estado).toBe("EN_CURSO");
    expect(sesiones.get(SESION_A)?.finalizada_at).toBeUndefined();
    expect(sesiones.get(SESION_B)?.estado).toBe("COMPLETADA");
    expect(sesiones.get(SESION_B)?.finalizada_at).toBe("2026-12-01T22:54:42.000Z");
    // Finalizar envía COMPLETADA una sola vez (solo la sesión finalizada).
    expect(upsertsSesion.filter((u) => u.payload.estado === "COMPLETADA")).toHaveLength(1);
    expect(queue().pendingEvents).toEqual([]);
  });

  it("GIVEN una sesión ya COMPLETADA WHEN llegan series tardías THEN sigue COMPLETADA", async () => {
    queue().enqueueEvent(serie(SESION_B, DIA_B, 1));
    queue().enqueueEvent(finalizacion(SESION_B, DIA_B));
    await queue().flushQueue();
    expect(sesiones.get(SESION_B)?.estado).toBe("COMPLETADA");

    queue().enqueueEvent(serie(SESION_B, DIA_B, 2));
    await queue().flushQueue();

    const tardio = upsertsSesion.at(-1)!;
    expect(tardio.payload).toMatchObject({ id: SESION_B, estado: "EN_CURSO" });
    expect(tardio.ignoreDuplicates).toBe(true);
    expect(sesiones.get(SESION_B)).toMatchObject({
      estado: "COMPLETADA",
      finalizada_at: "2026-12-01T22:54:42.000Z",
      duracion_minutos: 50,
    });
  });

  it("series y finalización en el mismo lote quedan COMPLETADA con un upsert normal (sin ignoreDuplicates)", async () => {
    queue().enqueueEvent(serie(SESION_B, DIA_B, 1));
    queue().enqueueEvent(finalizacion(SESION_B, DIA_B));
    await queue().flushQueue();
    expect(upsertsSesion).toHaveLength(1);
    expect(upsertsSesion[0]!.ignoreDuplicates).toBe(false);
    expect(sesiones.get(SESION_B)?.estado).toBe("COMPLETADA");
  });
});

const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const DIA_ID = "44444444-4444-4444-8444-444444444444";
const ER_ID = "55555555-5555-4555-8555-555555555555";

function planPrueba() {
  return {
    alumnos: [{ id: ALUMNO, nombre_completo: "Alumno Real", nivel_vista_alumno: "SIMPLE" as const }],
    planes: [{ id: PLAN_ID, alumno_id: ALUMNO, nombre: "Plan", estado: "ACTIVO" as const }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      {
        id: ER_ID,
        dia_id: DIA_ID,
        ejercicio_id: EJ,
        orden: 1,
        series: 3,
        repeticiones: "5",
        descanso_segundos: 60,
        rpe_objetivo: 8,
        tipo_serie: "NORMAL",
      },
    ],
    ejercicios: [{ id: EJ, nombre: "Sentadilla", musculos_principales: ["Piernas"] }],
  };
}

describe("GOZS-1039 · duracion_minutos desde la primera serie completada", () => {
  const hoy = (hh: number, mm: number) => new Date(2026, 11, 1, hh, mm, 0).getTime();

  beforeEach(() => {
    vi.useFakeTimers();
    // Sin señal: la duración se calcula local y queda en la cola, sin red.
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: planPrueba() as any,
      sesionesCompletadas: [],
      historialSesiones: [],
      sessionStartedAt: null,
      toastSesion: null,
    });
  });
  afterEach(() => {
    resetBackoffCola();
    vi.useRealTimers();
  });

  const duracionFinal = () => {
    const ev = queue().pendingEvents.find((e) => e.action === "WORKOUT_SESSION_COMPLETED");
    return {
      historial: useAthleteStore.getState().historialSesiones[0]?.sesion.duracion_minutos,
      cola: (ev?.payload as { duracionMinutos?: number } | undefined)?.duracionMinutos,
    };
  };

  it("GIVEN el día abierto a las 13:30 y la primera serie a las 19:00, finaliza a las 19:50 THEN duracion_minutos ≈ 50", () => {
    vi.setSystemTime(hoy(13, 30));
    useAthleteStore.getState().empezarDia(DIA_ID);
    expect(useAthleteStore.getState().sessionStartedAt).toBeNull();

    vi.setSystemTime(hoy(19, 0));
    useAthleteStore.getState().completeSet(ER_ID, 1);
    vi.setSystemTime(hoy(19, 25));
    useAthleteStore.getState().completeSet(ER_ID, 2);

    vi.setSystemTime(hoy(19, 50));
    useAthleteStore.getState().marcarDiaCompletado(DIA_ID, { omitirRecargaProgreso: true });

    expect(duracionFinal()).toEqual({ historial: 50, cola: 50 });
  });

  it("GIVEN una serie marcada y desmarcada a las 13:31 WHEN la primera serie real es a las 19:00 y finaliza a las 19:50 THEN duracion_minutos ≈ 50 (no 379)", () => {
    vi.setSystemTime(hoy(13, 30));
    useAthleteStore.getState().empezarDia(DIA_ID);
    vi.setSystemTime(hoy(13, 31));
    useAthleteStore.getState().completeSet(ER_ID, 1);
    useAthleteStore.getState().uncompleteSet(ER_ID, 1);
    expect(useAthleteStore.getState().sessionStartedAt).toBeNull();

    vi.setSystemTime(hoy(19, 0));
    useAthleteStore.getState().completeSet(ER_ID, 1);
    vi.setSystemTime(hoy(19, 50));
    useAthleteStore.getState().marcarDiaCompletado(DIA_ID, { omitirRecargaProgreso: true });

    expect(duracionFinal()).toEqual({ historial: 50, cola: 50 });
  });

  it("GIVEN la sesión retomada sin series hechas (recarga de la PWA) THEN no conserva un inicio viejo", () => {
    vi.setSystemTime(hoy(13, 30));
    useAthleteStore.getState().empezarDia(DIA_ID);
    useAthleteStore.getState().completeSet(ER_ID, 1);
    useAthleteStore.getState().uncompleteSet(ER_ID, 1);
    // Inicio viejo persistido de una versión anterior (sin la limpieza al desmarcar).
    useAthleteStore.setState({ sessionStartedAt: hoy(13, 30) });

    vi.setSystemTime(hoy(18, 0));
    useAthleteStore.getState().loadStudentSession(ALUMNO, DIA_ID);
    expect(useAthleteStore.getState().sessionStartedAt).toBeNull();
  });
});
