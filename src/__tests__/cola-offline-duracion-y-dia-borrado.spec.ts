import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Revisión L-003 (GOZS-1061 + GOZS-1065): la cola offline no debe descartar una sesión entera
// (cabecera + series) por una duración legada > 480 min ni por un día borrado en una edición
// in-place de la rutina mientras el alumno entrenaba.

type SupabaseErr = { code?: string; message?: string } | null;

const llamadas: { table: string; payload: Record<string, unknown> }[] = [];
let errorPara: (table: string, payload: Record<string, unknown>) => SupabaseErr = () => null;

vi.mock("@/lib/reportar-error-app", () => ({
  reportarErrorApp: vi.fn(async () => true),
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } },
      })),
    },
    from: (table: string) => ({
      upsert: async (payload: Record<string, unknown>) => {
        // Copia: la cola reutiliza el mismo objeto de cabecera en el reintento.
        const copia = Array.isArray(payload) ? payload : { ...payload };
        llamadas.push({ table, payload: copia as Record<string, unknown> });
        return { error: errorPara(table, copia as Record<string, unknown>) };
      },
    }),
  },
}));

import { resetBackoffCola, useOfflineQueueStore, type OfflineSyncEvent } from "@/store/use-offline-queue";

const S1 = "11111111-1111-4111-8111-111111111111";
const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EJ = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const DIA_BORRADO = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const queue = () => useOfflineQueueStore.getState();

const serie = (id: string, setNumber: number): Omit<OfflineSyncEvent, "createdAt"> => ({
  id,
  action: "WORKOUT_SET_COMPLETED",
  payload: { sessionId: S1, alumnoId: ALUMNO, diaId: DIA_BORRADO, ejercicioId: EJ, setNumber, pesoKg: 60, reps: 8 },
});

const cierre = (duracionMinutos: number | null): Omit<OfflineSyncEvent, "createdAt"> => ({
  id: "session-completed-" + S1,
  action: "WORKOUT_SESSION_COMPLETED",
  payload: {
    sessionId: S1,
    alumnoId: ALUMNO,
    diaId: DIA_BORRADO,
    duracionMinutos,
    estado: "COMPLETADA",
    finalizadaAt: "2026-12-02T20:00:00.000Z",
  },
});

const cabeceras = () => llamadas.filter((l) => l.table === "registro_sesiones").map((l) => l.payload);

describe("Cola offline: cabecera de sesión robusta", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    llamadas.length = 0;
    errorPara = () => null;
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
    vi.useRealTimers();
  });

  it("GIVEN un cierre encolado antes del tope con 4500 min WHEN se vacía la cola THEN envía 360 y no viola el CHECK [0, 480]", async () => {
    errorPara = (table, p) =>
      table === "registro_sesiones" && typeof p.duracion_minutos === "number" && p.duracion_minutos > 480
        ? { code: "23514", message: "chk_registro_sesiones_duracion_plausible" }
        : null;

    queue().enqueueEvent(serie("s1", 1));
    queue().enqueueEvent(cierre(4500));
    await queue().flushQueue();

    expect(cabeceras()).toHaveLength(1);
    expect(cabeceras()[0]!.duracion_minutos).toBe(360);
    expect(llamadas.some((l) => l.table === "registro_series")).toBe(true);
    expect(queue().pendingEvents).toEqual([]);
    expect(queue().syncError).toBeNull();
  });

  it("GIVEN una duración negativa encolada WHEN se vacía la cola THEN la cabecera lleva null", async () => {
    queue().enqueueEvent(cierre(-5));
    await queue().flushQueue();
    expect(cabeceras()[0]!.duracion_minutos).toBeNull();
  });

  it("GIVEN el coach borró el día en curso (FK 23503) WHEN se vacía la cola THEN reintenta sin día y conserva las series", async () => {
    errorPara = (table, p) =>
      table === "registro_sesiones" && p.dia_id === DIA_BORRADO
        ? { code: "23503", message: "registro_sesiones_dia_id_fkey" }
        : null;

    queue().enqueueEvent(serie("s1", 1));
    queue().enqueueEvent(serie("s2", 2));
    queue().enqueueEvent(cierre(42));
    await queue().flushQueue();

    expect(cabeceras()).toHaveLength(2);
    expect(cabeceras()[1]).toMatchObject({ dia_id: null, dia_sugerido_id: null, estado: "COMPLETADA" });
    const series = llamadas.filter((l) => l.table === "registro_series");
    expect(series.length).toBeGreaterThan(0);
    expect(queue().pendingEvents).toEqual([]);
    expect(queue().syncError).toBeNull();
  });

  it("GIVEN una FK inválida que no es del día (alumno inexistente) WHEN se vacía la cola THEN sigue rechazando el lote como antes", async () => {
    errorPara = (table) =>
      table === "registro_sesiones" ? { code: "23503", message: "registro_sesiones_alumno_id_fkey" } : null;

    queue().enqueueEvent(serie("s1", 1));
    queue().enqueueEvent(cierre(42));
    await queue().flushQueue();

    expect(cabeceras()).toHaveLength(2);
    expect(llamadas.some((l) => l.table === "registro_series")).toBe(false);
    expect(queue().pendingEvents).toEqual([]);
    expect(queue().syncError).not.toBeNull();
  });
});
