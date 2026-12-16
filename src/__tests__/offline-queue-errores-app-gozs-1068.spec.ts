import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportarErrorAppParams } from "@/lib/reportar-error-app";

// GOZS-1068 (Refs #791): telemetría best-effort en public.errores_app cuando la cola
// offline descarta eventos por rechazo permanente, sin PII y sin bloquear flushQueue().

type SupabaseErr = { code?: string; message?: string } | null;

const reportarErrorAppMock = vi.hoisted(() =>
  vi.fn<(params: ReportarErrorAppParams) => Promise<boolean>>(async () => true),
);
const llamadas: { table: string; op: "upsert" | "update" | "insert"; payload: unknown }[] = [];
let errorPara: (table: string, op: string, payload: unknown) => SupabaseErr = () => null;

vi.mock("@/lib/reportar-error-app", () => ({
  reportarErrorApp: reportarErrorAppMock,
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } },
      })),
    },
    from: (table: string) => ({
      upsert: async (payload: unknown) => {
        llamadas.push({ table, op: "upsert", payload });
        return { error: errorPara(table, "upsert", payload) };
      },
      insert: async (payload: unknown) => {
        llamadas.push({ table, op: "insert", payload });
        return { error: errorPara(table, "insert", payload) };
      },
      update: (payload: unknown) => {
        llamadas.push({ table, op: "update", payload });
        const chain = {
          eq: () => chain,
          then: (resolve: (v: { error: SupabaseErr }) => unknown) =>
            resolve({ error: errorPara(table, "update", payload) }),
        };
        return chain;
      },
    }),
  },
}));

import {
  HISTORIAL_SERIE_ACTION,
  OFFLINE_QUEUE_RECHAZO_CONTEXTO,
  resetBackoffCola,
  useOfflineQueueStore,
  type OfflineSyncEvent,
} from "@/store/use-offline-queue";

const S1 = "11111111-1111-4111-8111-111111111111";
const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EJ = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SERIE_UUID = "99999999-9999-4999-8999-999999999999";

const queue = () => useOfflineQueueStore.getState();

const makeSet = (
  id: string,
  setNumber: number,
  extra: Record<string, unknown> = {},
): Omit<OfflineSyncEvent, "createdAt"> => ({
  id,
  action: "WORKOUT_SET_COMPLETED",
  payload: {
    sessionId: S1,
    alumnoId: ALUMNO,
    diaId: "d1",
    ejercicioId: EJ,
    setNumber,
    pesoKg: 60,
    reps: 8,
    painReported: true,
    painNotes: "Dolor hombro derecho de Juan Perez (juan@ejemplo.com)",
    videoUrl: "https://privado.test/juan-perez-video.mp4",
    ...extra,
  },
});

const makeSessionCompleted = (id = "ses-done"): Omit<OfflineSyncEvent, "createdAt"> => ({
  id,
  action: "WORKOUT_SESSION_COMPLETED",
  payload: {
    sessionId: S1,
    alumnoId: ALUMNO,
    diaId: "d1",
    duracionMinutos: 42,
    estado: "COMPLETADA",
    finalizadaAt: "2026-12-02T20:00:00.000Z",
  },
});

/** ADR-007 T07 (GOZS-1545): la cola reporta por `import()` diferido; se drena antes de contar. */
async function drenarReportesDiferidos() {
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 5; j++) await Promise.resolve();
    await vi.dynamicImportSettled();
  }
}

describe("GOZS-1068 · Telemetría errores_app ante rechazos en cola offline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    llamadas.length = 0;
    errorPara = () => null;
    reportarErrorAppMock.mockReset();
    reportarErrorAppMock.mockResolvedValue(true);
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
    vi.restoreAllMocks();
  });

  it.each(["42501", "23503", "23514"])(
    "GIVEN rechazo permanente (%s) en registro_sesiones WHEN sendSessionGroup descarta el lote THEN reporta 1 vez con contexto offline_queue_rechazo y cero PII",
    async (code) => {
      errorPara = (table) =>
        table === "registro_sesiones"
          ? { code, message: `violacion permanente ${code}` }
          : null;

      queue().enqueueEvent(makeSet("s1", 1));
      queue().enqueueEvent(makeSet("s2", 2));
      queue().enqueueEvent(makeSessionCompleted("s3"));

      await queue().flushQueue();

      await drenarReportesDiferidos();

      expect(reportarErrorAppMock).toHaveBeenCalledTimes(1);
      const arg = reportarErrorAppMock.mock.calls[0]![0];
      expect(arg).toEqual({
        contexto: OFFLINE_QUEUE_RECHAZO_CONTEXTO,
        mensajeHumano: "No pudimos guardar una serie. Avisá a tu coach.",
        error: `[${code}] violacion permanente ${code}`,
        payloadResumen: {
          accion: "WORKOUT_SESSION_COMPLETED",
          tabla: "registro_sesiones",
          eventos_descartados: 3,
          codigo_error: code,
          motivo: "supabase_rejected",
        },
      });

      const serialized = JSON.stringify(arg);
      expect(serialized).not.toContain(ALUMNO);
      expect(serialized).not.toContain(S1);
      expect(serialized).not.toContain("Juan Perez");
      expect(serialized).not.toContain("juan@ejemplo.com");
      expect(serialized).not.toContain("privado.test");

      expect(queue().pendingEvents).toEqual([]);
      expect(queue().syncError).toBe("No pudimos guardar una serie. Avisá a tu coach.");
      expect(queue().isFlushing).toBe(false);
    },
  );

  it.each(["23514", "23503"])(
    "GIVEN rechazo parcial de 1 fila en upsertSeries (%s) WHEN corre flushQueue THEN guarda las filas válidas y solo la rechazada dispara reportarErrorApp",
    async (code) => {
      errorPara = (table, _op, payload) => {
        if (table !== "registro_series") return null;
        const filas = [payload].flat() as { numero_serie: number }[];
        return filas.some((f) => f.numero_serie === 2)
          ? { code, message: `check/fk invalido ${code}` }
          : null;
      };

      queue().enqueueEvent(makeSet("e1", 1));
      queue().enqueueEvent(makeSet("e2", 2));
      queue().enqueueEvent(makeSet("e3", 3));

      await queue().flushQueue();

      const individuales = llamadas
        .filter((l) => l.table === "registro_series" && !Array.isArray(l.payload))
        .map((l) => (l.payload as { numero_serie: number }).numero_serie);
      expect(individuales).toEqual([1, 2, 3]);

      await drenarReportesDiferidos();

      expect(reportarErrorAppMock).toHaveBeenCalledTimes(1);
      expect(reportarErrorAppMock).toHaveBeenCalledWith({
        contexto: "offline_queue_rechazo",
        mensajeHumano: "No pudimos guardar una serie. Avisá a tu coach.",
        error: `[${code}] check/fk invalido ${code}`,
        payloadResumen: {
          accion: "WORKOUT_SET_COMPLETED",
          tabla: "registro_series",
          eventos_descartados: 1,
          codigo_error: code,
          motivo: "supabase_rejected",
        },
      });

      expect(queue().pendingEvents).toEqual([]);
      expect(queue().syncError).toBe("No pudimos guardar una serie. Avisá a tu coach.");
      expect(queue().isFlushing).toBe(false);
    },
  );

  it("GIVEN lote de 1 sola serie rechazado por RLS (42501) WHEN corre flushQueue THEN reporta 1 vez con tabla registro_series", async () => {
    errorPara = (table) =>
      table === "registro_series"
        ? { code: "42501", message: "new row violates row-level security policy" }
        : null;

    queue().enqueueEvent(makeSet("unica", 1));
    await queue().flushQueue();

    await drenarReportesDiferidos();

    expect(reportarErrorAppMock).toHaveBeenCalledTimes(1);
    expect(reportarErrorAppMock).toHaveBeenCalledWith({
      contexto: "offline_queue_rechazo",
      mensajeHumano: "No pudimos guardar una serie. Avisá a tu coach.",
      error: "[42501] new row violates row-level security policy",
      payloadResumen: {
        accion: "WORKOUT_SET_COMPLETED",
        tabla: "registro_series",
        eventos_descartados: 1,
        codigo_error: "42501",
        motivo: "supabase_rejected",
      },
    });
    expect(queue().pendingEvents).toEqual([]);
  });

  it("GIVEN eventos sin ejercicioId o sin sessionId WHEN la cola los descarta THEN reporta sin PII", async () => {
    queue().enqueueEvent(makeSet("sin-ej", 1, { ejercicioId: "" }));
    queue().enqueueEvent({
      id: "sin-sid",
      action: "WORKOUT_SET_COMPLETED",
      payload: { alumnoId: ALUMNO, ejercicioId: EJ, setNumber: 1, pesoKg: 40, reps: 10 },
    });

    await queue().flushQueue();

    await drenarReportesDiferidos();

    expect(reportarErrorAppMock).toHaveBeenCalledTimes(2);
    expect(reportarErrorAppMock.mock.calls[0]![0]).toMatchObject({
      contexto: "offline_queue_rechazo",
      payloadResumen: {
        accion: "WORKOUT_SET_COMPLETED",
        tabla: "registro_series",
        eventos_descartados: 1,
        codigo_error: null,
        motivo: "missing_ejercicio_id",
      },
    });
    expect(reportarErrorAppMock.mock.calls[1]![0]).toMatchObject({
      contexto: "offline_queue_rechazo",
      payloadResumen: {
        accion: "WORKOUT_SET_COMPLETED",
        tabla: "registro_sesiones",
        eventos_descartados: 1,
        codigo_error: null,
        motivo: "missing_session_id",
      },
    });
    expect(queue().pendingEvents).toEqual([]);
  });

  it("GIVEN rechazo en HISTORIAL_SERIE_UPDATED y acciones secundarias (chat con PII / logro racha) WHEN descarta THEN reporta sin PII y mensajeHumano no nulo", async () => {
    errorPara = (table) =>
      table === "registro_series" || table === "mensajes"
        ? { code: "42501", message: "rls denied" }
        : null;

    queue().enqueueEvent({
      id: "h1",
      action: HISTORIAL_SERIE_ACTION,
      payload: { sesionId: S1, serieId: SERIE_UUID, pesoKg: 40, repsHechas: 10 },
    });
    queue().enqueueEvent({
      id: "h2",
      action: HISTORIAL_SERIE_ACTION,
      payload: { sesionId: S1, serieId: SERIE_UUID, pesoKg: 45, repsHechas: 8 },
    });
    queue().enqueueEvent({
      id: "chat-1",
      action: "ENVIAR_MENSAJE_CHAT",
      payload: {
        conversacion_id: CONV,
        remitente_id: ALUMNO,
        contenido: "Hola coach, mi telefono personal es 11-5555-9999",
      },
    });
    queue().enqueueEvent({
      id: "racha-invalida",
      action: "REGISTRAR_LOGRO_RACHA",
      payload: { alumnoId: ALUMNO, numeroCiclo: 0 },
    });

    await queue().flushQueue();

    await drenarReportesDiferidos();

    expect(reportarErrorAppMock).toHaveBeenCalledTimes(3);
    expect(reportarErrorAppMock.mock.calls[0]![0]).toMatchObject({
      contexto: "offline_queue_rechazo",
      payloadResumen: {
        accion: HISTORIAL_SERIE_ACTION,
        tabla: "registro_series",
        eventos_descartados: 2,
        codigo_error: "42501",
        motivo: "supabase_rejected",
      },
    });
    expect(reportarErrorAppMock.mock.calls[1]![0]).toMatchObject({
      contexto: "offline_queue_rechazo",
      payloadResumen: {
        accion: "ENVIAR_MENSAJE_CHAT",
        tabla: "mensajes",
        eventos_descartados: 1,
        codigo_error: "42501",
        motivo: "supabase_rejected",
      },
    });
    expect(JSON.stringify(reportarErrorAppMock.mock.calls[1]![0])).not.toContain("11-5555-9999");
    expect(JSON.stringify(reportarErrorAppMock.mock.calls[1]![0])).not.toContain(CONV);

    // REGISTRAR_LOGRO_RACHA tiene RECHAZO_MSG = null en UI pero mensajeHumano no vacío en errores_app
    const rachaCall = reportarErrorAppMock.mock.calls[2]![0];
    expect(typeof rachaCall.mensajeHumano).toBe("string");
    expect(rachaCall.mensajeHumano.length).toBeGreaterThan(0);
    expect(rachaCall.payloadResumen).toMatchObject({
      accion: "REGISTRAR_LOGRO_RACHA",
      tabla: "logros_racha",
      eventos_descartados: 1,
      codigo_error: null,
      motivo: "invalid_payload",
    });
    expect(queue().pendingEvents).toEqual([]);
  });

  it.each([
    ["red sin código", { message: "Failed to fetch" }],
    ["error 5xx", { code: "503", message: "Service Unavailable" }],
    ["PGRST202 transitorio", { code: "PGRST202", message: "Could not find function" }],
  ])(
    "GIVEN error transitorio (%s) WHEN se programa backoff THEN hay 0 llamadas a reportarErrorApp y pendingEvents queda intacto",
    async (_label, err) => {
      errorPara = () => err;

      queue().enqueueEvent(makeSet("t1", 1));
      queue().enqueueEvent(makeSet("t2", 2));

      await queue().flushQueue();

      await drenarReportesDiferidos();

      expect(reportarErrorAppMock).not.toHaveBeenCalled();
      expect(queue().pendingEvents.map((e) => e.id)).toEqual(["t1", "t2"]);
      expect(queue().isFlushing).toBe(false);
    },
  );

  it("GIVEN reportarErrorApp rechaza su promesa o lanza síncronamente WHEN ocurre un rechazo THEN flushQueue termina limpiamente (isFlushing = false) sin lanzar", async () => {
    errorPara = (table) =>
      table === "registro_sesiones" ? { code: "42501", message: "rls denied" } : null;

    reportarErrorAppMock.mockRejectedValueOnce(new Error("fallo insert errores_app"));
    queue().enqueueEvent(makeSet("rej-async", 1));

    await expect(queue().flushQueue()).resolves.toBeUndefined();
    await drenarReportesDiferidos();
    expect(reportarErrorAppMock).toHaveBeenCalledTimes(1);
    expect(queue().isFlushing).toBe(false);
    expect(queue().pendingEvents).toEqual([]);
    expect(queue().syncError).toBe("No pudimos guardar una serie. Avisá a tu coach.");

    reportarErrorAppMock.mockImplementationOnce(() => {
      throw new Error("fallo sincrono inesperado");
    });
    queue().enqueueEvent(makeSet("rej-sync", 2));

    await expect(queue().flushQueue()).resolves.toBeUndefined();
    await drenarReportesDiferidos();
    expect(reportarErrorAppMock).toHaveBeenCalledTimes(2);
    expect(queue().isFlushing).toBe(false);
    expect(queue().pendingEvents).toEqual([]);
  });

  it("acota el detalle técnico a <= 500 caracteres cuando Supabase devuelve un mensaje extenso", async () => {
    const largo = "x".repeat(1200);
    errorPara = (table) =>
      table === "registro_sesiones" ? { code: "23514", message: largo } : null;

    queue().enqueueEvent(makeSet("largo", 1));
    await queue().flushQueue();

    await drenarReportesDiferidos();

    expect(reportarErrorAppMock).toHaveBeenCalledTimes(1);
    const detalle = reportarErrorAppMock.mock.calls[0]![0].error as string;
    expect(detalle.startsWith("[23514] ")).toBe(true);
    expect(detalle.length).toBeLessThanOrEqual(500);
  });
});
