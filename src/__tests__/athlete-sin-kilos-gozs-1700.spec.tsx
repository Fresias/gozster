import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1700: Core / Movilidad sin peso se registran en Athlete sin kilos.

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/services/plan-alumno-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/plan-alumno-service")>()),
  fetchPlanAlumno: vi.fn(async () => null),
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

import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { ejercicioSinKilos } from "@/lib/ejercicio-sin-kilos";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

describe("GOZS-1700 · ejercicioSinKilos (regla de etiquetas)", () => {
  it.each([
    [5, "Reps", true],
    [5, "Tiempo por lado", true],
    [8, "Reps por lado", true],
    [8, "Distancia (cm)", true],
    [5, "Peso + reps", false], // core con carga (p. ej. Pallof en polea) sigue con kilos
    [8, "Peso + reps por lado", false], // prehab con carga
    [3, "Reps", false], // flexiones: otro bloque, no entra en el alcance
    [5, null, false], // sin tipo_registro: kilos por defecto
    [null, "Reps", false], // sin bloque: kilos por defecto
  ])("bloque %s + «%s» → sin kilos = %s", (bloque_num, tipo_registro, esperado) => {
    expect(ejercicioSinKilos({ bloque_num, tipo_registro })).toBe(esperado);
  });

  it("un ejercicio que no está en el catálogo (sin etiqueta) ofrece kilos", () => {
    expect(ejercicioSinKilos(undefined)).toBe(false);
  });
});

const ALUMNO_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_ID = "22222222-2222-4222-8222-222222222222";
const DIA_ID = "33333333-3333-4333-8333-333333333331";
const EJ_CORE = "44444444-4444-4444-8444-444444444441";
const EJ_LIBRE = "44444444-4444-4444-8444-444444444442";

describe("GOZS-1700 · loadStudentSession marca sin_kilos y no precarga peso", () => {
  beforeEach(() => {
    useAthleteStore.getState().resetSessionToDefaults();
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  });

  it("GIVEN historial con kilos WHEN el ejercicio es core sin peso THEN la serie arranca en 0 kg y sin 1RM; el sin etiqueta conserva los kilos", () => {
    const historial = (ejercicio_id: string) => ({
      ejercicio_id,
      fecha: "2026-12-10",
      series: [1, 2].map((n) => ({ numero_serie: n, peso_kg: 20, reps_hechas: 12, rpe_real: null })),
    });
    useAthleteStore.setState({
      sesionesCompletadas: [],
      historialSesiones: [],
      ultimaVez: { [EJ_CORE]: historial(EJ_CORE), [EJ_LIBRE]: historial(EJ_LIBRE) },
      planAlumno: {
        alumnos: [{ id: ALUMNO_ID, nombre_completo: "Alumno Prueba", nivel_vista_alumno: "SIMPLE" }],
        planes: [{ id: PLAN_ID, alumno_id: ALUMNO_ID, nombre: "Fuerza", estado: "ACTIVO" }],
        dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
        ejerciciosEnRutina: [
          { id: "er-1", dia_id: DIA_ID, ejercicio_id: EJ_CORE, orden: 1, series: 2, repeticiones: "12", descanso_segundos: 60, rpe_objetivo: 8 },
          { id: "er-2", dia_id: DIA_ID, ejercicio_id: EJ_LIBRE, orden: 2, series: 2, repeticiones: "12", descanso_segundos: 60, rpe_objetivo: 8 },
        ],
        ejercicios: [
          { id: EJ_CORE, nombre: "Dead bug", musculos_principales: ["Core"], bloque_num: 5, tipo_registro: "Reps" },
          { id: EJ_LIBRE, nombre: "Ejercicio propio", musculos_principales: [], bloque_num: null, tipo_registro: null },
        ],
      } as any,
    });

    expect(useAthleteStore.getState().loadStudentSession(ALUMNO_ID, DIA_ID)).toBe(true);
    const [core, libre] = useAthleteStore.getState().currentSession.ejercicios;
    expect(core!.sin_kilos).toBe(true);
    expect(core!.series.map((s) => [s.peso_kg, s.estimated1RM])).toEqual([[0, 0], [0, 0]]);
    expect(libre!.sin_kilos).toBe(false);
    expect(libre!.series.map((s) => s.peso_kg)).toEqual([20, 20]);
  });
});

function serie(n: number, peso = 0, reps = 12) {
  return { numero_serie: n, peso_kg: peso, reps_hechas: reps, rpe_real: null, completada: false, estimated1RM: 0 };
}

function ejercicio(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-deadbug",
    ejercicio_id: "cat-deadbug",
    nombre: "Dead bug",
    musculos_principales: ["Core"],
    descanso_segundos: 60,
    rpe_objetivo: 8,
    repeticiones_objetivo: "12",
    series: [serie(1), serie(2)],
    ...overrides,
  };
}

function montar(ejercicios: EjercicioConfig[], vista: "SIMPLE" | "TECNICA" = "SIMPLE") {
  const sesion: LiveWorkoutSession = {
    id: "77777777-7777-4777-8777-777777777777",
    nombre_rutina: "Alumno Prueba: DÍA 1",
    fecha: "2026-12-21",
    studentId: ALUMNO_ID,
    studentName: "Alumno Prueba",
    dia_id: DIA_ID,
    molestias: [],
    ejercicios,
  };
  useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: DIA_ID,
    ejercicioAbiertoId: ejercicios[0]!.id,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: vista,
    vistaRecomendadaCoach: vista,
    vistaElegidaPorAlumno: vista,
    mostrarTimerDescanso: false,
    toastSesion: null,
    ultimaVez: {},
    marcas: {},
    currentSession: sesion,
  });
}

describe("GOZS-1700 · Ejercicio activo sin kilos", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAthleteStore.getState().resetSessionToDefaults();
  });

  it("GIVEN core sin peso WHEN el atleta registra una serie THEN ve solo repeticiones, sin kilos, y guarda sin 1RM", () => {
    montar([ejercicio({ sin_kilos: true })], "TECNICA");
    const ui = render(<EjercicioActivo />);

    expect(ui.queryByLabelText("Peso en kilogramos")).toBeNull();
    expect(ui.queryByTestId("peso-increment-btn")).toBeNull();
    expect(ui.queryByText("1RM estimado")).toBeNull();
    expect(ui.getByLabelText("Cantidad de repeticiones")).toBeTruthy();

    fireEvent.click(ui.getByTestId("registrar-serie-btn"));

    const s1 = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
    expect(s1.completada).toBe(true);
    expect(s1.peso_kg).toBe(0);
    expect(s1.estimated1RM).toBe(0);
    const fila = ui.getByTestId("log-row-ej-deadbug-1").textContent ?? "";
    expect(fila).toContain("12 reps");
    expect(fila).not.toContain("kg");
  });

  it("GIVEN movilidad unilateral sin peso THEN no ofrece el D/I de carga y las reps siguen visibles", () => {
    montar([ejercicio({ id: "ej-mov", nombre: "Movilidad de cadera 90/90", es_unilateral: true, sin_kilos: true })]);
    const ui = render(<EjercicioActivo />);
    expect(ui.queryByTestId("uni-mode-split")).toBeNull();
    expect(ui.queryByLabelText("Peso en kilogramos")).toBeNull();
    expect(ui.getByLabelText("Cantidad de repeticiones")).toBeTruthy();
  });

  it("GIVEN un ejercicio por tiempo de core THEN ve segundos y no kilos", () => {
    montar([ejercicio({ id: "ej-plancha", nombre: "Plancha frontal", tipo_medicion: "TIEMPO", tiempo_objetivo_segundos: 30, sin_kilos: true, series: [serie(1, 0, 30)] })]);
    const ui = render(<EjercicioActivo />);
    expect(ui.queryByLabelText("Peso en kilogramos")).toBeNull();
    expect(ui.getByLabelText("Tiempo en segundos")).toBeTruthy();
  });

  it("GIVEN un ejercicio sin etiqueta WHEN el atleta registra una serie THEN ve kilos por defecto", () => {
    montar([ejercicio({ id: "ej-propio", nombre: "Ejercicio propio", series: [serie(1, 20), serie(2, 20)] })], "TECNICA");
    const ui = render(<EjercicioActivo />);
    expect(ui.getByLabelText("Peso en kilogramos")).toBeTruthy();
    expect(ui.getByText("1RM estimado")).toBeTruthy();
  });

  it("GIVEN una superserie con core sin peso y un ejercicio con carga THEN solo el de carga pide kilos", () => {
    montar([
      ejercicio({ id: "ss-remo", nombre: "Remo con mancuerna", es_superserie: true, grupo_superserie: 1, series: [serie(1, 20, 10)] }),
      ejercicio({ id: "ss-deadbug", es_superserie: true, grupo_superserie: 1, sin_kilos: true, series: [serie(1)] }),
    ]);
    const ui = render(<EjercicioActivo />);
    expect(ui.getByLabelText("Peso en kilogramos de Remo con mancuerna")).toBeTruthy();
    expect(ui.queryByLabelText("Peso en kilogramos de Dead bug")).toBeNull();
    expect(ui.getByLabelText("Repeticiones en Dead bug")).toBeTruthy();
  });
});
