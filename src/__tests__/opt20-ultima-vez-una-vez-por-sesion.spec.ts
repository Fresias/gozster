import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/lib/supabase/client";
import * as userStorage from "@/lib/user-storage";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

// OPT-20 (GOZS-1643): «la última vez» se pide 1 vez por (usuario, sesión, ejercicios), no en cada montaje de
// useLiveWorkout (Rutina ↔ Ejercicio) ni en cada reconexión. Datos inventados.
// El efecto de useLiveWorkout (use-live-workout.ts) es `if (isOnline) void cargarUltimaVez()` y corre en cada montaje
// y en cada cambio de isOnline; acá cada montaje o reconexión es una llamada a cargarUltimaVez (no hay DOM en la suite).
const montarVista = () => {
  if (useOfflineQueueStore.getState().isOnline) return useAthleteStore.getState().cargarUltimaVez();
};

const SENTADILLA = "11111111-1111-4111-8111-111111111643";
const REMO = "33333333-3333-4333-8333-333333331643";
const PRESS = "55555555-5555-4555-8555-555555551643";
const ALUMNO_1 = "44444444-4444-4444-8444-444444441643";
const ALUMNO_2 = "66666666-6666-4666-8666-666666661643";

const ejercicio = (id: string, ejercicio_id: string, nombre: string) => ({
  id,
  ejercicio_id,
  nombre,
  musculos_principales: [],
  descanso_segundos: 90,
  rpe_objetivo: 8,
  repeticiones_objetivo: "8",
  series: [],
});

const sesion = (studentId = ALUMNO_1): LiveWorkoutSession => ({
  id: "session-opt20",
  nombre_rutina: "Día A",
  fecha: "2026-12-19",
  studentId,
  ejercicios: [ejercicio("er-1", SENTADILLA, "Sentadilla"), ejercicio("er-2", REMO, "Remo")],
});

const fila = (ejercicio_id: string, peso_kg: number) => ({
  ejercicio_id,
  sesion_id: "s-anterior",
  numero_serie: 1,
  peso_kg,
  reps_hechas: 6,
  rpe_real: null,
  completada: true,
  set_type: "NORMAL",
  fecha: "2026-12-10T13:00:00Z",
});

function mockRpc(pesoPorAlumno: Record<string, number> = { [ALUMNO_1]: 80, [ALUMNO_2]: 120 }) {
  return vi.spyOn(supabase, "rpc").mockImplementation((async (fn: string, args: { p_ejercicio_ids: string[]; p_alumno_id?: string }) => {
    if (fn !== "series_recientes_por_ejercicio") return { data: null, error: null };
    const peso = pesoPorAlumno[args.p_alumno_id ?? ""] ?? 0;
    return { data: args.p_ejercicio_ids.map((id) => fila(id, peso)), error: null };
  }) as never);
}

const llamadasSeries = (rpc: ReturnType<typeof mockRpc>) =>
  rpc.mock.calls.filter(([fn]) => fn === "series_recientes_por_ejercicio");

describe("OPT-20: «la última vez» una vez por sesión", () => {
  beforeEach(() => {
    useAthleteStore.getState().resetSessionToDefaults(); // también olvida la clave de deduplicación
    useAthleteStore.setState({ currentSession: sesion(), ultimaVez: {}, marcas: {}, cargandoUltimaVez: false });
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
    vi.spyOn(userStorage, "getStorageUser").mockReturnValue(ALUMNO_1);
  });
  afterEach(() => vi.restoreAllMocks());

  it("GIVEN una sesión en curso WHEN navega Rutina, Ejercicio, Rutina, Ejercicio THEN la RPC se llamó 1 vez", async () => {
    const rpc = mockRpc();
    for (let paso = 0; paso < 4; paso++) await montarVista();
    expect(llamadasSeries(rpc)).toHaveLength(1);
    expect(useAthleteStore.getState().ultimaVez[SENTADILLA]?.series[0]?.peso_kg).toBe(80);
  });

  it("una reconexión no vuelve a pedir lo que ya se descargó", async () => {
    const rpc = mockRpc();
    await montarVista();
    useOfflineQueueStore.setState({ isOnline: false });
    await montarVista();
    useOfflineQueueStore.setState({ isOnline: true });
    await montarVista();
    expect(llamadasSeries(rpc)).toHaveLength(1);
    expect(useAthleteStore.getState().cargandoUltimaVez).toBe(false);
  });

  it("dos montajes a la vez (descarga en curso) hacen 1 sola llamada", async () => {
    const rpc = mockRpc();
    await Promise.all([useAthleteStore.getState().cargarUltimaVez(), useAthleteStore.getState().cargarUltimaVez()]);
    expect(llamadasSeries(rpc)).toHaveLength(1);
  });

  it("GIVEN la misma sesión WHEN el día pasa a tener un ejercicio más THEN la RPC se vuelve a llamar 1 vez", async () => {
    const rpc = mockRpc();
    await useAthleteStore.getState().cargarUltimaVez();
    const base = sesion();
    useAthleteStore.setState({ currentSession: { ...base, ejercicios: [...base.ejercicios, ejercicio("er-3", PRESS, "Press")] } });
    await useAthleteStore.getState().cargarUltimaVez();
    await useAthleteStore.getState().cargarUltimaVez();

    const llamadas = llamadasSeries(rpc);
    expect(llamadas).toHaveLength(2);
    expect((llamadas[1]![1] as { p_ejercicio_ids: string[] }).p_ejercicio_ids).toEqual([SENTADILLA, REMO, PRESS]);
    expect(useAthleteStore.getState().ultimaVez[PRESS]?.series[0]?.peso_kg).toBe(80);
  });

  it("el mismo conjunto de ejercicios en otro orden no vuelve a pedir", async () => {
    const rpc = mockRpc();
    await useAthleteStore.getState().cargarUltimaVez();
    const base = sesion();
    useAthleteStore.setState({ currentSession: { ...base, ejercicios: [...base.ejercicios].reverse() } });
    await useAthleteStore.getState().cargarUltimaVez();
    expect(llamadasSeries(rpc)).toHaveLength(1);
  });

  it("escenario trampa: cambia solo el usuario del dispositivo (misma sesión y mismo studentId) y vuelve a pedir", async () => {
    const rpc = mockRpc();
    await useAthleteStore.getState().cargarUltimaVez();
    const sesionAntes = useAthleteStore.getState().currentSession;

    // Solo cambia la persona logueada; la sesión por defecto (id y studentId) se reutiliza tal cual.
    vi.mocked(userStorage.getStorageUser).mockReturnValue(ALUMNO_2);
    await useAthleteStore.getState().cargarUltimaVez();

    expect(useAthleteStore.getState().currentSession).toBe(sesionAntes);
    expect(llamadasSeries(rpc)).toHaveLength(2);
  });

  it("otro alumno en el mismo dispositivo y la misma sesión vuelve a pedir y ve lo suyo", async () => {
    const rpc = mockRpc();
    await useAthleteStore.getState().cargarUltimaVez();
    expect(useAthleteStore.getState().ultimaVez[SENTADILLA]?.series[0]?.peso_kg).toBe(80);

    // Cambia la persona; el id de sesión por defecto se reutiliza.
    vi.mocked(userStorage.getStorageUser).mockReturnValue(ALUMNO_2);
    useAthleteStore.setState({ currentSession: sesion(ALUMNO_2) });
    await useAthleteStore.getState().cargarUltimaVez();

    const llamadas = llamadasSeries(rpc);
    expect(llamadas).toHaveLength(2);
    expect((llamadas[1]![1] as { p_alumno_id?: string }).p_alumno_id).toBe(ALUMNO_2);
    expect(useAthleteStore.getState().ultimaVez[SENTADILLA]?.series[0]?.peso_kg).toBe(120);
  });

  it("si la última respuesta falló, la próxima vez vuelve a pedir", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const rpc = vi
      .spyOn(supabase, "rpc")
      .mockImplementationOnce((async () => ({ data: null, error: { message: "timeout" } })) as never)
      .mockImplementation((async (_fn: string, args: { p_ejercicio_ids: string[] }) => ({
        data: args.p_ejercicio_ids.map((id) => fila(id, 90)),
        error: null,
      })) as never);

    await useAthleteStore.getState().cargarUltimaVez();
    expect(useAthleteStore.getState().ultimaVez[SENTADILLA]).toBeUndefined();
    await useAthleteStore.getState().cargarUltimaVez();
    await useAthleteStore.getState().cargarUltimaVez();

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(useAthleteStore.getState().ultimaVez[SENTADILLA]?.series[0]?.peso_kg).toBe(90);
  });

  it("sigue mandando p_alumno_id cuando hay identidad resuelta", async () => {
    const rpc = mockRpc();
    await useAthleteStore.getState().cargarUltimaVez();
    expect(llamadasSeries(rpc)[0]![1]).toEqual(expect.objectContaining({ p_alumno_id: ALUMNO_1, p_limite: 50 }));
  });

});
