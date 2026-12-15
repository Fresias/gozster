import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1499" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import { formatearObjetivoSerie } from "@/components/athlete/ejercicio-activo/helpers";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const perfil = { id: "u-1499", nombre_completo: "Alumna Rango", rol: "ALUMNO" };
const plan = { id: "p-1499", alumno_id: "u-1499", nombre: "Rangos", estado: "ACTIVO" };
const dias = [{ id: "d-1499", plan_id: "p-1499", orden: 1, nombre: "Día 1" }];
const ejercicios = [
  { id: "cat-remo", nombre: "Remo con barra", musculos_principales: [] },
  { id: "cat-plancha", nombre: "Plancha frontal", musculos_principales: [] },
];
// Como llega de sync_alumno (to_jsonb de ejercicios_en_rutina) o del caché offline
const ejerciciosEnRutina = [
  {
    id: "er-remo",
    dia_id: "d-1499",
    ejercicio_id: "cat-remo",
    orden: 1,
    series: 3,
    repeticiones: "10",
    descanso_segundos: 60,
    descanso_max_segundos: 90,
    rpe_objetivo: null,
  },
  {
    id: "er-plancha",
    dia_id: "d-1499",
    ejercicio_id: "cat-plancha",
    orden: 2,
    series: 2,
    repeticiones: "30/45",
    descanso_segundos: 45,
    descanso_max_segundos: null,
    rpe_objetivo: null,
    tipo_medicion: "TIEMPO",
    tiempo_objetivo_segundos: 30,
  },
];

describe("GOZS-1499 · Athlete App: rangos de tiempo y descanso", () => {
  beforeEach(() => {
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.getState().stopTimer();
    useAthleteStore.setState({
      onboardingCompletado: true,
      mostrarTimerDescanso: true,
      nivelVistaAlumno: "SIMPLE",
      planAlumno: { alumnos: [perfil], planes: [plan], dias, ejerciciosEnRutina, ejercicios } as any,
    });
    expect(useAthleteStore.getState().loadStudentSession("u-1499", "d-1499")).toBe(true);
    useAthleteStore.setState({ diaActivoId: "d-1499", ejercicioAbiertoId: null, sessionStartedAt: Date.now() });
  });

  it("la sesión conserva el tope del descanso y la duración arranca en el mínimo del rango", () => {
    const [remo, plancha] = useAthleteStore.getState().currentSession.ejercicios;
    expect(remo).toMatchObject({ descanso_segundos: 60, descanso_max_segundos: 90 });
    expect(plancha).toMatchObject({ repeticiones_objetivo: "30/45", tiempo_objetivo_segundos: 30 });
    expect(plancha!.series.map((s) => s.reps_hechas)).toEqual([30, 30]);
  });

  it("GIVEN 60/90 en descanso THEN el alumno lo ve en la rutina del día; 30/45 se ve como '30/45 s'", () => {
    const html = renderToStaticMarkup(<RutinaDelDia />);
    expect(html).toContain("10 reps · 3 series · descanso 60/90 s");
    expect(html).toContain("30/45 s · 2 series");
  });

  it("el objetivo de la serie por tiempo muestra el rango; un valor fijo, como antes", () => {
    expect(formatearObjetivoSerie({ repeticionesObjetivo: "30/45", esTiempo: true, tiempoSegundos: 30, esUnilateral: false })).toBe(
      "OBJ. 30/45 S",
    );
    expect(formatearObjetivoSerie({ repeticionesObjetivo: "45", esTiempo: true, tiempoSegundos: 45, esUnilateral: false })).toBe(
      "OBJ. 45 S",
    );
  });

  it("TRAMPA: GIVEN un rango en descanso WHEN el alumno registra la serie sin conexión THEN el temporizador arranca en el mínimo sin error", () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const remo = useAthleteStore.getState().currentSession.ejercicios[0]!;

    expect(() => useAthleteStore.getState().completeSet(remo.id, 1)).not.toThrow();

    const timer = useAthleteStore.getState().restTimer;
    expect(timer.isActive).toBe(true);
    expect(timer.totalSeconds).toBe(60);
    expect(timer.secondsRemaining).toBe(60);
    expect(useOfflineQueueStore.getState().pendingEvents.length).toBeGreaterThan(0);
  });
});
