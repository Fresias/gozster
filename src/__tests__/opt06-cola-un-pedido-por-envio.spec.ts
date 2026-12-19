import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/reportar-error-app-diferido", () => ({ reportarErrorAppDiferido: vi.fn(async () => undefined) }));
vi.mock("@/lib/sound", async (orig) => ({
  ...(await orig<typeof import("@/lib/sound")>()),
  playRestTimerAlert: vi.fn(),
  triggerHapticVibration: vi.fn(),
}));

import { supabase } from "@/lib/supabase/client";
import { setStorageUser } from "@/lib/user-storage";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { reportarErrorAppDiferido } from "@/lib/reportar-error-app-diferido";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore, type OfflineSyncEvent } from "@/store/use-offline-queue";

// GOZS-1651 (OPT-06): cada envío de la cola es 1 pedido a `registrar_entrenamiento_lote`, sin escrituras
// directas a `registro_sesiones` ni `registro_series`, y sin ir a Auth por la identidad.

const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S1 = "11111111-1111-4111-8111-111111111111";
const DIA = "22222222-2222-4222-8222-222222222222";
const ej = (i: number) => `33333333-3333-4333-8333-${String(i).padStart(12, "0")}`;

type Fila = Record<string, unknown>;
type Lote = { sesion: Fila & { id: string }; series: Fila[]; series_parciales: Fila[] };
type Respuesta = { data: unknown; error: unknown };

const queue = () => useOfflineQueueStore.getState();
const ok = (rechazadas: unknown[] = []): Respuesta => ({
  data: { sesion: null, series: [], sin_cambios: 0, rechazadas, dia_descartado: false },
  error: null,
});

let lotes: Lote[];
const espiarRpc = () => vi.spyOn(supabase, "rpc");
const espiarFrom = () => vi.spyOn(supabase, "from");
const espiarGetUser = () => vi.spyOn(supabase.auth, "getUser");
let rpcSpy: ReturnType<typeof espiarRpc>;
let fromSpy: ReturnType<typeof espiarFrom>;
let getUserSpy: ReturnType<typeof espiarGetUser>;

function responderCon(fn: (lote: Lote) => Respuesta | Promise<Respuesta>) {
  rpcSpy.mockImplementation((async (nombre: string, args: { p_lote: Lote }) => {
    expect(nombre).toBe("registrar_entrenamiento_lote");
    lotes.push(args.p_lote);
    return fn(args.p_lote);
  }) as any);
}

const serieEv = (id: string, n: number, extra: Fila = {}, action = "WORKOUT_SET_COMPLETED"): OfflineSyncEvent => ({
  id,
  action,
  payload: { sessionId: S1, alumnoId: ALUMNO, diaId: DIA, ejercicioId: ej(1), setNumber: n, pesoKg: 60, reps: 10, ...extra },
  createdAt: new Date().toISOString(),
});

/** Sesión en curso con `n` series sin completar (una por ejercicio). */
function sesionEnCurso(n: number): LiveWorkoutSession {
  return {
    id: S1,
    nombre_rutina: "Fuerza",
    fecha: "2026-12-19",
    studentId: ALUMNO,
    dia_id: DIA,
    molestias: [],
    ejercicios: Array.from({ length: n }, (_, i) => ({
      id: `er-${i + 1}`,
      ejercicio_id: ej(i + 1),
      nombre: `Ejercicio ${i + 1}`,
      musculos_principales: ["Piernas"],
      descanso_segundos: 90,
      rpe_objetivo: 8,
      repeticiones_objetivo: "10",
      series: [{ numero_serie: 1, peso_kg: 50 + i, reps_hechas: 10, rpe_real: 8, completada: false, estimated1RM: 0 }],
    })),
  } as LiveWorkoutSession;
}

describe("GOZS-1651 (OPT-06) · cola: un pedido por envío", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    vi.mocked(reportarErrorAppDiferido).mockClear();
    olvidarIdentidadAlumno();
    setStorageUser(ALUMNO);
    resetBackoffCola();
    lotes = [];
    rpcSpy = espiarRpc();
    responderCon(() => ok());
    fromSpy = espiarFrom().mockImplementation((() => {
      throw new Error("no debería escribir directo en tablas");
    }) as any);
    getUserSpy = espiarGetUser();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: null,
      historialSesiones: [],
      sesionesCompletadas: [],
      sessionStartedAt: null,
      mostrarTimerDescanso: false,
      cargarMiProgreso: vi.fn(async () => undefined) as any,
    });
  });

  afterEach(() => {
    resetBackoffCola();
    vi.useRealTimers();
    vi.restoreAllMocks();
    setStorageUser(null);
  });

  it("GHERKIN · en línea con una sesión en curso, completar una serie sale en exactamente 1 pedido (RPC) y ninguno a las tablas", async () => {
    useAthleteStore.setState({ currentSession: sesionEnCurso(2) });
    useAthleteStore.getState().completeSet("er-1", 1);
    await vi.advanceTimersByTimeAsync(50);

    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(fromSpy).not.toHaveBeenCalled();
    expect(getUserSpy).not.toHaveBeenCalled();
    expect(lotes[0]).toMatchObject({
      sesion: { id: S1, alumno_id: ALUMNO, dia_id: DIA, estado: "EN_CURSO" },
      series: [expect.objectContaining({ ejercicio_id: ej(1), numero_serie: 1, peso_kg: 50, reps_hechas: 10, completada: true })],
      series_parciales: [],
    });
    expect(queue().pendingEvents).toEqual([]);
  });

  it("GHERKIN · un entrenamiento de 20 series en línea suma 20 pedidos de escritura y el cierre no reenvía las confirmadas", async () => {
    useAthleteStore.setState({ currentSession: sesionEnCurso(20), diaActivoId: DIA } as any);
    for (let i = 1; i <= 20; i++) {
      useAthleteStore.getState().completeSet(`er-${i}`, 1);
      await vi.advanceTimersByTimeAsync(50);
    }
    await vi.runOnlyPendingTimersAsync();

    expect(rpcSpy).toHaveBeenCalledTimes(20);
    expect(fromSpy).not.toHaveBeenCalled();
    const cierre = lotes.at(-1)!;
    expect(cierre.sesion).toMatchObject({ id: S1, estado: "COMPLETADA" });
    // Solo la última serie seguía en la cola; las 19 anteriores ya estaban confirmadas.
    expect(cierre.series).toEqual([expect.objectContaining({ ejercicio_id: ej(20), numero_serie: 1 })]);
    expect(lotes.slice(0, 19).every((l) => l.sesion.estado === "EN_CURSO" && l.series.length === 1)).toBe(true);
    expect(queue().pendingEvents).toEqual([]);
  });

  it("GHERKIN · 3 series con 1 rechazada por la base: la cola quita los 3 eventos y avisa la rechazada", async () => {
    responderCon(() => ok([{ ejercicio_id: ej(1), numero_serie: 2, codigo: "23514", parcial: false }]));
    useOfflineQueueStore.setState({
      pendingEvents: [serieEv("a", 1), serieEv("b", 2, { rpe: 11 }), serieEv("c", 3)],
    });
    await queue().flushQueue();

    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(lotes[0]!.series).toHaveLength(3);
    expect(queue().pendingEvents).toEqual([]);
    expect(queue().syncError).toBe("No pudimos guardar una serie. Avisá a tu coach.");
    expect(reportarErrorAppDiferido).toHaveBeenCalledTimes(1);
    expect(vi.mocked(reportarErrorAppDiferido).mock.calls[0]![0]).toMatchObject({
      payloadResumen: { tabla: "registro_series", codigo_error: "23514", eventos_descartados: 1 },
    });
  });

  it.each(["42501", "23514", "23503", "22023"])("un error %s del lote es rechazo permanente del grupo", async (code) => {
    responderCon(() => ({ data: null, error: { code, message: "rechazo" } }));
    useOfflineQueueStore.setState({ pendingEvents: [serieEv("a", 1), serieEv("b", 2)] });
    await queue().flushQueue();

    expect(queue().pendingEvents).toEqual([]);
    expect(queue().syncError).toBe("No pudimos guardar una serie. Avisá a tu coach.");
    expect(vi.mocked(reportarErrorAppDiferido).mock.calls[0]![0]).toMatchObject({
      payloadResumen: { tabla: "registrar_entrenamiento_lote", codigo_error: code, eventos_descartados: 2 },
    });
  });

  it.each([
    ["red", { message: "TypeError: Failed to fetch" }],
    ["tiempo agotado", { code: "57014", message: "statement timeout" }],
    ["5xx", { code: "PGRST000", message: "upstream" }],
  ])("un error de %s deja los eventos para reintentar y el reenvío es el mismo lote", async (_n, error) => {
    let n = 0;
    responderCon(() => (n++ === 0 ? { data: null, error } : ok()));
    useOfflineQueueStore.setState({ pendingEvents: [serieEv("a", 1)] });
    await queue().flushQueue();
    expect(queue().pendingEvents.map((e) => e.id)).toEqual(["a"]);
    expect(queue().syncError).toBeNull();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(lotes).toHaveLength(2);
    expect(lotes[1]).toEqual(lotes[0]);
    expect(queue().pendingEvents).toEqual([]);
  });

  it("sin la función desplegada (PGRST202 / 42883) usa el respaldo de dos upsert", async () => {
    responderCon(() => ({ data: null, error: { code: "42883", message: "function does not exist" } }));
    const upserts: string[] = [];
    fromSpy.mockImplementation(((tabla: string) => ({
      upsert: async () => {
        upserts.push(tabla);
        return { error: null };
      },
    })) as any);
    useOfflineQueueStore.setState({ pendingEvents: [serieEv("a", 1)] });
    await queue().flushQueue();

    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(upserts).toEqual(["registro_sesiones", "registro_series"]);
    expect(queue().pendingEvents).toEqual([]);
  });

  it("TRAMPA 2 · completar, editar y reenviar en ese orden: el peso final es el editado", async () => {
    // Base en memoria: el servidor aplica cada lote en orden (última escritura gana por serie).
    const base = new Map<string, number>();
    let n = 0;
    responderCon((lote) => {
      for (const s of [...lote.series, ...lote.series_parciales]) {
        base.set(`${s.ejercicio_id}:${s.numero_serie}`, s.peso_kg as number);
      }
      // El primer envío se aplica pero la respuesta se pierde; mientras tanto el alumno edita la serie.
      if (n++ === 0) {
        queue().enqueueEvent(serieEv("edit", 1, { pesoKg: 65 }, "WORKOUT_SET_UPDATED"));
        return { data: null, error: { message: "TypeError: Failed to fetch" } };
      }
      return ok();
    });
    useOfflineQueueStore.setState({ pendingEvents: [serieEv("completa", 1, { pesoKg: 60 })] });

    await queue().flushQueue();
    expect(base.get(`${ej(1)}:1`)).toBe(60);
    await vi.advanceTimersByTimeAsync(2_000);

    // El reenvío fusiona completar + editar en una sola fila completa con el peso editado.
    expect(lotes[1]!.series).toEqual([expect.objectContaining({ numero_serie: 1, peso_kg: 65, completada: true })]);
    expect(lotes[1]!.series_parciales).toEqual([]);
    expect(base.get(`${ej(1)}:1`)).toBe(65);
    expect(queue().pendingEvents).toEqual([]);
  });

  it("la cabecera del cierre por la cola lleva duración acotada, motivo de cambio de día y rpe nulo", async () => {
    useOfflineQueueStore.setState({
      pendingEvents: [
        serieEv("a", 1, { rpe: null, diaSugeridoId: DIA, motivoCambioDia: "POCO_TIEMPO" }),
        {
          id: "fin",
          action: "WORKOUT_SESSION_COMPLETED",
          payload: { sessionId: S1, alumnoId: ALUMNO, diaId: DIA, duracionMinutos: 4500, estado: "COMPLETADA", finalizadaAt: "2026-12-19T10:00:00.000Z" },
          createdAt: new Date().toISOString(),
        },
      ],
    });
    await queue().flushQueue();

    expect(lotes[0]!.sesion).toMatchObject({
      estado: "COMPLETADA",
      dia_sugerido_id: DIA,
      motivo_cambio_dia: "POCO_TIEMPO",
      finalizada_at: "2026-12-19T10:00:00.000Z",
    });
    expect(lotes[0]!.sesion.duracion_minutos as number).toBeLessThanOrEqual(480);
    expect(lotes[0]!.series[0]).toMatchObject({ rpe_real: null });
  });

  it("identidad sin Auth: un evento sin alumnoId, un mensaje de chat y un logro de racha no llaman a getUser", async () => {
    const insertados: Fila[] = [];
    fromSpy.mockImplementation((() => ({
      insert: async (fila: Fila) => {
        insertados.push(fila);
        return { error: null };
      },
      upsert: async (fila: Fila) => {
        insertados.push(fila);
        return { error: null };
      },
    })) as any);
    const sinAlumno = serieEv("a", 1);
    delete (sinAlumno.payload as Fila).alumnoId;
    useOfflineQueueStore.setState({
      pendingEvents: [
        sinAlumno,
        {
          id: "chat",
          action: "ENVIAR_MENSAJE_CHAT",
          payload: { conversacion_id: "44444444-4444-4444-8444-444444444444", contenido: "Hola" },
          createdAt: new Date().toISOString(),
        },
        { id: "racha", action: "REGISTRAR_LOGRO_RACHA", payload: { numeroCiclo: 1 }, createdAt: new Date().toISOString() },
      ],
    });
    await queue().flushQueue();

    expect(getUserSpy).not.toHaveBeenCalled();
    expect(lotes[0]!.sesion.alumno_id).toBe(ALUMNO);
    expect(insertados).toEqual([
      expect.objectContaining({ remitente_id: ALUMNO, contenido: "Hola" }),
      expect.objectContaining({ alumno_id: ALUMNO, numero_ciclo: 1 }),
    ]);
    expect(queue().pendingEvents).toEqual([]);
  });
});
