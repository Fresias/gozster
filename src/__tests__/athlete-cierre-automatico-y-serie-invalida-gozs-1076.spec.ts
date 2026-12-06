import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1076 (Refs #808): la cola envía `cierre_automatico = true` solo en el cierre automático
// por 3 h de inactividad, y `syncSessionToSupabase` ya no guarda series con `ejercicio_id`
// inválido bajo el UUID fijo `55ddab2b-…` (ejercicio real "90/90"): las descarta y lo registra.

const { llamadas, reportarErrorApp } = vi.hoisted(() => ({
  llamadas: [] as { table: string; payload: unknown }[],
  reportarErrorApp: vi.fn(async () => true),
}));

vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp }));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } },
      })),
    },
    from: (table: string) => ({
      upsert: async (payload: unknown) => {
        llamadas.push({ table, payload: Array.isArray(payload) ? payload : { ...(payload as object) } });
        return { error: null };
      },
    }),
  },
}));

import { resetBackoffCola, useOfflineQueueStore, type OfflineSyncEvent } from "@/store/use-offline-queue";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";

const S1 = "11111111-1111-4111-8111-111111111111";
const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DIA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const EJ = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const FALLBACK_90_90 = "55ddab2b-3449-41af-a04d-1f5ce33ad7d6";

const queue = () => useOfflineQueueStore.getState();
const cabeceras = () =>
  llamadas.filter((l) => l.table === "registro_sesiones").map((l) => l.payload as Record<string, unknown>);

const cierre = (extra: Record<string, unknown> = {}): Omit<OfflineSyncEvent, "createdAt"> => ({
  id: "session-completed-" + S1,
  action: "WORKOUT_SESSION_COMPLETED",
  payload: {
    sessionId: S1,
    alumnoId: ALUMNO,
    diaId: DIA,
    duracionMinutos: 42,
    estado: "COMPLETADA",
    finalizadaAt: "2026-12-02T20:00:00.000Z",
    ...extra,
  },
});

beforeEach(() => {
  llamadas.length = 0;
  reportarErrorApp.mockClear();
  useOfflineQueueStore.setState({
    isOnline: true,
    pendingEvents: [],
    syncError: null,
    isFlushing: false,
    syncingSeriesCount: 0,
  });
});

afterEach(() => {
  resetBackoffCola();
});

describe("Cola offline: cierre_automatico en WORKOUT_SESSION_COMPLETED", () => {
  it("GIVEN un cierre automático por 3 h WHEN se vacía la cola THEN la cabecera lleva cierre_automatico = true", async () => {
    queue().enqueueEvent(cierre({ cierreAutomatico: true }));
    await queue().flushQueue();

    expect(cabeceras()).toHaveLength(1);
    expect(cabeceras()[0]).toMatchObject({
      id: S1,
      estado: "COMPLETADA",
      finalizada_at: "2026-12-02T20:00:00.000Z",
      cierre_automatico: true,
    });
  });

  it("GIVEN un cierre manual WHEN se vacía la cola THEN no envía cierre_automatico (default de la base)", async () => {
    queue().enqueueEvent(cierre());
    await queue().flushQueue();

    expect(cabeceras()).toHaveLength(1);
    expect(cabeceras()[0]).not.toHaveProperty("cierre_automatico");
  });
});

describe("syncSessionToSupabase: sin fallback 90/90 para ejercicio_id inválido", () => {
  it("GIVEN una serie con ejercicio_id no UUID WHEN se sincroniza THEN la descarta, no usa 55ddab2b-… y lo registra en errores_app", async () => {
    const session: LiveWorkoutSession = {
      id: S1,
      nombre_rutina: "Rutina",
      fecha: "2026-12-02",
      studentId: ALUMNO,
      studentName: "Alumno",
      dia_id: DIA,
      molestias: [],
      ejercicios: [
        {
          id: "ej-valido",
          ejercicio_id: EJ,
          nombre: "Remo",
          musculos_principales: [],
          descanso_segundos: 60,
          rpe_objetivo: 8,
          repeticiones_objetivo: "8",
          series: [
            { numero_serie: 1, peso_kg: 40, reps_hechas: 8, rpe_real: 8, completada: true, estimated1RM: 50 },
          ],
        },
        {
          id: "ej-legado",
          ejercicio_id: "ejercicio-legado",
          nombre: "Legado",
          musculos_principales: [],
          descanso_segundos: 60,
          rpe_objetivo: 8,
          repeticiones_objetivo: "8",
          series: [
            { numero_serie: 1, peso_kg: 20, reps_hechas: 10, rpe_real: 7, completada: true, estimated1RM: 26 },
          ],
        },
      ],
    };
    useAthleteStore.setState({
      currentSession: session,
      sessionStartedAt: null,
      historialSesiones: [],
      cargarMiProgreso: vi.fn(async () => {}),
    });

    const res = await useAthleteStore.getState().syncSessionToSupabase();

    expect(res.success).toBe(true);
    const series = llamadas
      .filter((l) => l.table === "registro_series")
      .flatMap((l) => l.payload as Record<string, unknown>[]);
    expect(series).toHaveLength(1);
    expect(series[0]!.ejercicio_id).toBe(EJ);
    expect(JSON.stringify(llamadas)).not.toContain(FALLBACK_90_90);
    expect(reportarErrorApp).toHaveBeenCalledTimes(1);
    expect(reportarErrorApp).toHaveBeenCalledWith(
      expect.objectContaining({
        contexto: "sync_sesion_serie_invalida",
        payloadResumen: expect.objectContaining({ sesion_id: S1, series_descartadas: 1 }),
      }),
    );
  });
});
