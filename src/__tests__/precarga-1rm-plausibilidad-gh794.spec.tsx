const capturedSetStateCalls = vi.hoisted(() => [] as unknown[]);

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const wrappedUseState = ((initial: unknown) => {
    const [val, realSetter] = actual.useState(initial);
    const wrappedSetter = (next: unknown) => {
      capturedSetStateCalls.push(next);
      return (realSetter as (v: unknown) => void)(next);
    };
    return [val, wrappedSetter];
  }) as typeof actual.useState;
  return {
    ...actual,
    useState: wrappedUseState,
    default: {
      ...actual,
      useState: wrappedUseState,
    },
  };
});

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-794" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "test-key",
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
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import {
  calcular1RMHistorico,
  calcular1RMSerie,
  estimarPesoParaReps,
} from "@/lib/strength-metrics";
import { parseDefaultReps } from "@/lib/routine-helpers";
import { motivoSugerencia, sugerirCarga } from "@/lib/sugerencia-carga";
import { evaluarPlausibilidadSerie } from "@/lib/plausibilidad-series";
import { EjercicioActivo, formatearObjetivoSerie } from "@/components/athlete/ejercicio-activo";
import { CorregirSerieSheet } from "@/components/athlete/corregir-serie-sheet";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import {
  obtenerRpeExplicitoParaSerie,
  resolverPrecargaSerie,
  useLiveWorkout,
} from "@/components/athlete/use-live-workout";
import {
  useAthleteStore,
  type LiveWorkoutExercise,
  type LiveWorkoutSession,
  type LiveWorkoutSet,
} from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { UltimaVezEjercicio } from "@/lib/historial-ejercicio";
import type { MarcasEjercicio } from "@/lib/record-ejercicio";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

function mountLiveWorkout() {
  capturedSetStateCalls.length = 0;
  let api!: ReturnType<typeof useLiveWorkout>;
  function Probe() {
    api = useLiveWorkout();
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return { api, setCalls: capturedSetStateCalls };
}

function makeSet(
  n: number,
  peso: number,
  reps: number,
  completada = false,
  set_type?: LiveWorkoutSet["set_type"],
): LiveWorkoutSet {
  return {
    numero_serie: n,
    peso_kg: peso,
    reps_hechas: reps,
    rpe_real: null,
    completada,
    estimated1RM: calcular1RMSerie(peso, reps),
    ...(set_type ? { set_type } : {}),
  };
}

function makePlanDataset(ejerciciosRutina: Array<Record<string, unknown>>): LiveSupabaseDataset {
  return {
    alumnos: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        nombre: "Atleta",
        apellido: "Test",
        email: "atleta@example.com",
        telefono: null,
        estado: "ACTIVO",
        entrenador_id: "99999999-9999-4999-8999-999999999999",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      } as any,
    ],
    planes: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        alumno_id: "22222222-2222-4222-8222-222222222222",
        nombre: "Plan Fuerza",
        activo: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      } as any,
    ],
    dias: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        plan_id: "44444444-4444-4444-8444-444444444444",
        orden: 1,
        nombre: "Día 1",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      } as any,
    ],
    ejercicios: [
      {
        id: "cat-press",
        nombre: "Press Plano con Barra",
        musculos_principales: ["Pectorales"],
        musculos_secundarios: ["Tríceps"],
        url_video: null,
        comentario: null,
        usa_barra: true,
        creado_por: null,
        created_at: "",
        updated_at: "",
      },
      {
        id: "cat-remo",
        nombre: "Remo con Barra",
        musculos_principales: ["Espalda"],
        musculos_secundarios: ["Bíceps"],
        url_video: null,
        comentario: null,
        usa_barra: true,
        creado_por: null,
        created_at: "",
        updated_at: "",
      },
    ],
    ejerciciosEnRutina: ejerciciosRutina as any,
  };
}

describe("GH #794 (GOZS-1053): Precarga por 1RM inverso (+ RPE), reps/rangos prescriptos y plausibilidad en 3 zonas", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.setState({
      ultimaVez: {},
      marcas: {},
      seriesRecordIds: [],
      sessionPRs: [],
      sesionesCompletadas: [],
      toastSesion: null,
      nivelVistaAlumno: "SIMPLE",
      vistaRecomendadaCoach: "SIMPLE",
      vistaElegidaPorAlumno: null,
    });
  });

  describe("1. Calculadora interna de 1RM — Función inversa + ajuste RPE (strength-metrics.ts)", () => {
    it("calcular1RMSerie devuelve el peso exacto para reps === 1 y Epley para reps > 1", () => {
      expect(calcular1RMSerie(100, 1)).toBe(100); // sin desvío 103.33
      expect(calcular1RMSerie(75, 10)).toBeCloseTo(100, 5);
      expect(calcular1RMSerie(100, 5)).toBeCloseTo(116.6667, 4);
      expect(calcular1RMSerie(0, 10)).toBe(0);
      expect(calcular1RMSerie(100, 0)).toBe(0);
      expect(calcular1RMSerie(-50, 5)).toBe(0);
    });

    it("calcular1RMHistorico obtiene el máximo 1RM excluyendo warmup, atípicas e inválidas, o null sin historial", () => {
      expect(calcular1RMHistorico(null)).toBeNull();
      expect(calcular1RMHistorico({ ultimaVez: null, marcas: null })).toBeNull();

      const historial: UltimaVezEjercicio = {
        ejercicio_id: "cat-press",
        fecha: "2026-11-25T10:00:00Z",
        series: [{ numero_serie: 1, peso_kg: 60, reps_hechas: 8, rpe_real: null }], // 76
        sesiones: [
          {
            fecha: "2026-11-20T10:00:00Z",
            series: [{ numero_serie: 1, peso_kg: 100, reps_hechas: 1, rpe_real: 10 }], // 100
          },
        ],
      };
      const rm = calcular1RMHistorico({
        ultimaVez: historial,
        series: [
          { peso_kg: 200, reps_hechas: 10, set_type: "WARMUP", completada: true }, // ignorada
          { peso_kg: 300, reps_hechas: 10, atipica: true, completada: true }, // ignorada
          { peso_kg: 150, reps_hechas: 5, completada: false }, // ignorada
        ],
      });
      expect(rm).toBe(100);
    });

    it("estimarPesoParaReps: 100 kg × 1 -> 10 reps sin RPE = 75 kg; con RPE 8 = 72.5 kg", () => {
      expect(estimarPesoParaReps(100, 10)).toBe(75);
      expect(estimarPesoParaReps(100, 10, { rpeObjetivo: null })).toBe(75);
      expect(estimarPesoParaReps(100, 10, { rpeObjetivo: 8 })).toBe(72.5);
      expect(estimarPesoParaReps(100, 1)).toBe(100);
      expect(estimarPesoParaReps(100, 5)).toBe(85);
      expect(estimarPesoParaReps(100, 5, { rpeObjetivo: 8 })).toBe(80);
      // Redondeo práctico < 20 kg (1 kg para [10,20), 0.5 kg para < 10)
      expect(estimarPesoParaReps(15, 10)).toBe(11);
      expect(estimarPesoParaReps(10, 10)).toBe(7.5);
      expect(estimarPesoParaReps(100, 10, { pasoKg: 5 })).toBe(75);
      expect(estimarPesoParaReps(0, 10)).toBe(0);
    });
  });

  describe("2. Precarga en loadStudentSession, vista de registro y Aproximación", () => {
    const ultima100x1: UltimaVezEjercicio = {
      ejercicio_id: "cat-press",
      fecha: "2026-11-25T10:00:00Z",
      series: [{ numero_serie: 1, peso_kg: 100, reps_hechas: 1, rpe_real: 10 }],
      sesiones: [
        {
          fecha: "2026-11-25T10:00:00Z",
          series: [{ numero_serie: 1, peso_kg: 100, reps_hechas: 1, rpe_real: 10 }],
        },
      ],
    };

    it("GIVEN historial Press Plano 1×100 kg y hoy 10 reps (sin RPE) THEN Obj: 10, reps 10, peso 75 kg y Aproximación sobre 75 kg", () => {
      useAthleteStore.setState({
        planAlumno: makePlanDataset([
          {
            id: "er-press",
            dia_id: "33333333-3333-4333-8333-333333333333",
            ejercicio_id: "cat-press",
            orden: 1,
            series: 3,
            repeticiones: "10",
            descanso_segundos: 120,
            rpe_objetivo: null,
          },
        ]),
        ultimaVez: { "cat-press": ultima100x1 },
      });

      const ok = useAthleteStore
        .getState()
        .loadStudentSession("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333");
      expect(ok).toBe(true);

      const ej = useAthleteStore.getState().currentSession.ejercicios[0]!;
      expect(ej.rpe_objetivo_prescripto).toBeNull();
      expect(obtenerRpeExplicitoParaSerie(ej, 1)).toBeNull();
      expect(ej.series[0]?.reps_hechas).toBe(10);
      expect(ej.series[0]?.peso_kg).toBe(75);

      useAthleteStore.setState({
        onboardingCompletado: true,
        diaActivoId: "33333333-3333-4333-8333-333333333333",
        ejercicioAbiertoId: ej.id,
        sessionStartedAt: Date.now() - 60_000,
      });
      const html = renderToStaticMarkup(<EjercicioActivo />);
      expect(html).toContain("Obj: 10");
      expect(html).toContain('value="10"');
      expect(html).toContain('value="75"');
      // Aproximación calculada sobre 75 kg (no 100 kg: 75*0.8=60, no 80)
      expect(html).toContain('data-testid="warmup-sets-section"');
      expect(html).not.toContain("80 × 2");
    });

    it("GIVEN historial 1×100 kg y hoy 10 reps @ RPE 8 explícito THEN precarga 72.5 kg y 10 reps", () => {
      useAthleteStore.setState({
        planAlumno: makePlanDataset([
          {
            id: "er-press-rpe8",
            dia_id: "33333333-3333-4333-8333-333333333333",
            ejercicio_id: "cat-press",
            orden: 1,
            series: 3,
            repeticiones: "10",
            descanso_segundos: 120,
            rpe_objetivo: 8,
          },
        ]),
        ultimaVez: { "cat-press": ultima100x1 },
      });

      useAthleteStore
        .getState()
        .loadStudentSession("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333");

      const ej = useAthleteStore.getState().currentSession.ejercicios[0]!;
      expect(ej.rpe_objetivo_prescripto).toBe(8);
      expect(ej.series[0]?.reps_hechas).toBe(10);
      expect(ej.series[0]?.peso_kg).toBe(72.5);
    });

    it("GIVEN rango 8/12 y última sesión con 6 reps THEN el stepper arranca en 8 (piso) y muestra Obj: 8/12", () => {
      const ultima6Reps: UltimaVezEjercicio = {
        ejercicio_id: "cat-press",
        fecha: "2026-11-25T10:00:00Z",
        series: [{ numero_serie: 1, peso_kg: 60, reps_hechas: 6, rpe_real: null }],
        sesiones: [
          {
            fecha: "2026-11-25T10:00:00Z",
            series: [{ numero_serie: 1, peso_kg: 60, reps_hechas: 6, rpe_real: null }],
          },
        ],
      };

      useAthleteStore.setState({
        planAlumno: makePlanDataset([
          {
            id: "er-rango",
            dia_id: "33333333-3333-4333-8333-333333333333",
            ejercicio_id: "cat-press",
            orden: 1,
            series: 3,
            repeticiones: "8/12",
            descanso_segundos: 90,
            rpe_objetivo: null,
          },
        ]),
        ultimaVez: { "cat-press": ultima6Reps },
      });

      useAthleteStore
        .getState()
        .loadStudentSession("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333");
      const ej = useAthleteStore.getState().currentSession.ejercicios[0]!;
      expect(parseDefaultReps("8/12", 1)).toBe(8);
      expect(ej.series[0]?.reps_hechas).toBe(8);
      expect(formatearObjetivoSerie({ repeticionesObjetivo: "8/12", esTiempo: false, tiempoSegundos: 0, esUnilateral: false })).toBe("Obj: 8/12");

      useAthleteStore.setState({
        onboardingCompletado: true,
        diaActivoId: "33333333-3333-4333-8333-333333333333",
        ejercicioAbiertoId: ej.id,
        sessionStartedAt: Date.now() - 60_000,
      });
      const html = renderToStaticMarkup(<EjercicioActivo />);
      expect(html).toContain("Obj: 8/12");
      expect(html).toContain('value="8"');
    });

    it("GIVEN ejercicio sin historial THEN peso arranca en 0 kg y reps en la prescripción del profesor", () => {
      useAthleteStore.setState({
        planAlumno: makePlanDataset([
          {
            id: "er-nuevo",
            dia_id: "33333333-3333-4333-8333-333333333333",
            ejercicio_id: "cat-press",
            orden: 1,
            series: 3,
            repeticiones: "10-8-6",
            descanso_segundos: 90,
            rpe_objetivo: null,
          },
        ]),
        ultimaVez: {},
        marcas: {},
      });

      useAthleteStore
        .getState()
        .loadStudentSession("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333");
      const ej = useAthleteStore.getState().currentSession.ejercicios[0]!;
      expect(ej.series.map((s) => s.peso_kg)).toEqual([0, 0, 0]);
      expect(ej.series.map((s) => s.reps_hechas)).toEqual([10, 8, 6]);
    });

    it("resolverPrecargaSerie nunca pisa reps_hechas, escala pirámides 10-8-6 y respeta superseries", () => {
      const s1Done = makeSet(1, 75, 10, true);
      const s2Pending = makeSet(2, 0, 8, false);
      const resPiramide = resolverPrecargaSerie(
        [s1Done, s2Pending],
        s2Pending,
        { peso_kg: 100, reps_hechas: 1 },
        {
          targetReps: 8,
          rmHistorico: 100,
          rpeObjetivo: null,
          repeticionesObjetivo: "10-8-6",
        },
      );
      expect(resPiramide).toEqual({ peso_kg: 80 });
      expect("reps_hechas" in (resPiramide ?? {})).toBe(false);

      // Superserie: loadStudentSession precarga peso estimado por 1RM en TODOS los ejercicios del circuito
      useAthleteStore.setState({
        planAlumno: makePlanDataset([
          {
            id: "er-ss-1",
            dia_id: "33333333-3333-4333-8333-333333333333",
            ejercicio_id: "cat-press",
            orden: 1,
            series: 2,
            repeticiones: "10",
            descanso_segundos: 90,
            rpe_objetivo: null,
            es_superserie: true,
            grupo_superserie: 1,
          },
          {
            id: "er-ss-2",
            dia_id: "33333333-3333-4333-8333-333333333333",
            ejercicio_id: "cat-remo",
            orden: 2,
            series: 2,
            repeticiones: "8/12",
            descanso_segundos: 90,
            rpe_objetivo: 8,
            es_superserie: true,
            grupo_superserie: 1,
          },
        ]),
        ultimaVez: {
          "cat-press": ultima100x1,
          "cat-remo": {
            ejercicio_id: "cat-remo",
            fecha: "2026-11-25T10:00:00Z",
            series: [{ numero_serie: 1, peso_kg: 80, reps_hechas: 1, rpe_real: 10 }],
            sesiones: [
              {
                fecha: "2026-11-25T10:00:00Z",
                series: [{ numero_serie: 1, peso_kg: 80, reps_hechas: 1, rpe_real: 10 }],
              },
            ],
          },
        },
      });
      useAthleteStore
        .getState()
        .loadStudentSession("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333");
      const [ss1, ss2] = useAthleteStore.getState().currentSession.ejercicios;
      expect(ss1?.series[0]?.peso_kg).toBe(75);
      expect(ss1?.series[0]?.reps_hechas).toBe(10);
      // 80 / (1 + (8 + 2)/30) = 60 kg
      expect(ss2?.series[0]?.peso_kg).toBe(60);
      expect(ss2?.series[0]?.reps_hechas).toBe(8);
    });
  });

  describe("3. sugerirCarga ante cambio de esquema de reps (src/lib/sugerencia-carga.ts)", () => {
    it("GIVEN historial 10×75 kg (1RM 100 kg) y hoy 5 reps THEN estima 85 kg sin RPE / 80 kg con RPE 8 (no 77.5 kg)", () => {
      const historial75x10: UltimaVezEjercicio = {
        ejercicio_id: "cat-press",
        fecha: "2026-11-25T10:00:00Z",
        series: [{ numero_serie: 1, peso_kg: 75, reps_hechas: 10, rpe_real: null }],
        sesiones: [
          { fecha: "2026-11-25T10:00:00Z", series: [{ numero_serie: 1, peso_kg: 75, reps_hechas: 10, rpe_real: null }] },
          { fecha: "2026-11-01T10:00:00Z", series: [{ numero_serie: 1, peso_kg: 75, reps_hechas: 10, rpe_real: null }] },
        ],
      };

      const sinRpe = sugerirCarga(historial75x10, {
        numeroSerie: 1,
        repeticionesObjetivo: "5",
        seriesPrescriptas: 1,
        musculosPrincipales: ["Pectorales"],
        rpeObjetivo: null,
      });
      expect(sinRpe?.pesoSugerido).toBe(85);
      expect(sinRpe?.repsSugeridas).toBe(5);
      expect(sinRpe?.pesoSugerido).not.toBe(77.5);
      // ADR-004: sin sigla 1RM en vista SIMPLE
      expect(motivoSugerencia(sinRpe!, "SIMPLE")).not.toContain("1RM");

      const conRpe8 = sugerirCarga(historial75x10, {
        numeroSerie: 1,
        repeticionesObjetivo: "5",
        seriesPrescriptas: 1,
        musculosPrincipales: ["Pectorales"],
        rpeObjetivo: 8,
      });
      expect(conRpe8?.pesoSugerido).toBe(80);
      expect(conRpe8?.repsSugeridas).toBe(5);
    });
  });

  describe("4. Plausibilidad en 3 zonas por 1RM histórico + registro real de PR vs atípica", () => {
    it("evaluarPlausibilidadSerie clasifica correctamente Zona 1, Zona 2 y Zona 3 con 1RM = 100 kg", () => {
      // Zona 1: 105 × 1 (ratio 1.05 <= 1.30) -> guarda directo sin cartel
      const z1 = evaluarPlausibilidadSerie({ peso: 105, reps: 1, rmHistorico: 100 });
      expect(z1.estado).toBe("valido");

      // Zona 1 por delta < 10 kg en aislamiento liviano (1RM = 10 -> 14 × 10: ratio 1.87 pero delta 6.5 < 10)
      const z1Liviano = evaluarPlausibilidadSerie({ peso: 14, reps: 10, rmHistorico: 10 });
      expect(z1Liviano.estado).toBe("valido");

      // Zona 2: 100 × 10 (rmSerie 133.33, ratio 1.333, delta 25 >= 10)
      const z2 = evaluarPlausibilidadSerie({ peso: 100, reps: 10, rmHistorico: 100 });
      expect(z2.estado).toBe("requiere_confirmacion");
      if (z2.estado === "requiere_confirmacion") {
        expect(z2.zona).toBe("salto_grande");
        expect(z2.esAtipicaAlConfirmar).toBe(false);
        expect(z2.encabezado).toBeUndefined();
        expect(z2.mensaje).toBe("100kg x 10, ¿Lo confirmás como marca real?");
        expect(z2.mensaje).not.toContain("1RM");
      }

      // Zona 3 typo ×10: 750 × 10
      const z3x10 = evaluarPlausibilidadSerie({ peso: 750, reps: 10, rmHistorico: 100 });
      expect(z3x10.estado).toBe("requiere_confirmacion");
      if (z3x10.estado === "requiere_confirmacion") {
        expect(z3x10.zona).toBe("typo");
        expect(z3x10.esAtipicaAlConfirmar).toBe(true);
        expect(z3x10.encabezado).toBe("¡EPA! ¿Se te escapó un número?");
        expect(z3x10.mensaje).toBe("750kg x 10, ¿Lo confirmás como marca real?");
      }

      // Zona 3 typo ×0.1: 7.5 × 10
      const z3x01 = evaluarPlausibilidadSerie({ peso: 7.5, reps: 10, rmHistorico: 100 });
      expect(z3x01.estado).toBe("requiere_confirmacion");
      if (z3x01.estado === "requiere_confirmacion") {
        expect(z3x01.zona).toBe("typo");
        expect(z3x01.esAtipicaAlConfirmar).toBe(true);
        expect(z3x01.encabezado).toBe("¡EPA! ¿Se te escapó un número?");
        expect(z3x01.mensaje).toBe("7.5kg x 10, ¿Lo confirmás como marca real?");
      }
    });

    it("flujo completo en useLiveWorkout: Zona 1 guarda y festeja PR; Zona 2 confirma con atipica=false y festeja PR; Zona 3 confirma con atipica=true sin PR", () => {
      const marcas100: MarcasEjercicio = {
        ejercicio_id: "cat-press",
        frontera: [{ peso_kg: 100, reps_hechas: 1, fecha: "2026-11-20" }],
        max_peso_kg: 100,
        max_epley_kg: 103.33,
      };
      const ultima100: UltimaVezEjercicio = {
        ejercicio_id: "cat-press",
        fecha: "2026-11-20T10:00:00Z",
        series: [{ numero_serie: 1, peso_kg: 100, reps_hechas: 1, rpe_real: 10 }],
      };

      const crearSesionPrueba = (peso: number, reps: number): LiveWorkoutSession => ({
        id: "11111111-1111-4111-8111-111111111111",
        nombre_rutina: "DÍA 1",
        fecha: "2026-12-02",
        studentId: "22222222-2222-4222-8222-222222222222",
        studentName: "Atleta",
        dia_id: "33333333-3333-4333-8333-333333333333",
        molestias: [],
        ejercicios: [
          {
            id: "ej-press",
            ejercicio_id: "cat-press",
            nombre: "Press Plano",
            musculos_principales: ["Pectorales"],
            descanso_segundos: 120,
            rpe_objetivo: 8,
            rpe_objetivo_prescripto: null,
            repeticiones_objetivo: String(reps),
            series: [makeSet(1, peso, reps, false), makeSet(2, peso, reps, false)],
          } as LiveWorkoutExercise,
        ],
      });

      // --- ZONA 1: 105 × 1 -> directo sin cartel + PR ---
      useAthleteStore.setState({
        ejercicioAbiertoId: "ej-press",
        currentSession: crearSesionPrueba(105, 1),
        ultimaVez: { "cat-press": ultima100 },
        marcas: { "cat-press": structuredClone(marcas100) },
        seriesRecordIds: [],
        sessionPRs: [],
      });
      {
        const { api, setCalls } = mountLiveWorkout();
        api.handleRegistrarSerie(false);
        const s1 = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
        expect(s1.completada).toBe(true);
        expect(s1.atipica).toBe(false);
        expect(useAthleteStore.getState().seriesRecordIds).toContain("ej-press-1");
        expect(setCalls.some((v) => typeof v === "object" && v !== null && "zona" in v)).toBe(false);
      }

      // --- ZONA 2: 100 × 10 -> pide confirmación sin encabezado ¡EPA!, al confirmar atipica=false + PR ---
      useAthleteStore.setState({
        ejercicioAbiertoId: "ej-press",
        currentSession: crearSesionPrueba(100, 10),
        ultimaVez: { "cat-press": ultima100 },
        marcas: { "cat-press": structuredClone(marcas100) },
        seriesRecordIds: [],
        sessionPRs: [],
      });
      {
        const { api, setCalls } = mountLiveWorkout();
        api.handleRegistrarSerie(false);
        expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(false);
        const prompt = setCalls.find(
          (v): v is { zona: string; encabezado?: string; mensaje: string; esAtipicaAlConfirmar: boolean } =>
            typeof v === "object" && v !== null && "zona" in v,
        );
        expect(prompt).toMatchObject({
          zona: "salto_grande",
          mensaje: "100kg x 10, ¿Lo confirmás como marca real?",
          esAtipicaAlConfirmar: false,
        });
        expect(prompt?.encabezado).toBeUndefined();

        // Confirmar Zona 2 -> atipica = false + actualiza marcas + festeja PR
        api.handleRegistrarSerie(true);
        const s1 = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
        expect(s1.completada).toBe(true);
        expect(s1.atipica).toBe(false);
        expect(useAthleteStore.getState().seriesRecordIds).toContain("ej-press-1");
        expect(useAthleteStore.getState().marcas["cat-press"]?.frontera.some((f) => f.peso_kg === 100 && f.reps_hechas === 10)).toBe(true);
        expect(useAthleteStore.getState().toastSesion?.tipo).toBe("rec");
      }

      // --- ZONA 3: 750 × 10 -> pide confirmación con ¡EPA!, al confirmar atipica=true sin PR ---
      useAthleteStore.setState({
        ejercicioAbiertoId: "ej-press",
        currentSession: crearSesionPrueba(750, 10),
        ultimaVez: { "cat-press": ultima100 },
        marcas: { "cat-press": structuredClone(marcas100) },
        seriesRecordIds: [],
        sessionPRs: [],
      });
      {
        const { api, setCalls } = mountLiveWorkout();
        api.handleRegistrarSerie(false);
        expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(false);
        const prompt = setCalls.find(
          (v): v is { zona: string; encabezado?: string; mensaje: string; esAtipicaAlConfirmar: boolean } =>
            typeof v === "object" && v !== null && "zona" in v,
        );
        expect(prompt).toMatchObject({
          zona: "typo",
          encabezado: "¡EPA! ¿Se te escapó un número?",
          mensaje: "750kg x 10, ¿Lo confirmás como marca real?",
          esAtipicaAlConfirmar: true,
        });

        // Confirmar Zona 3 -> atipica = true, NO actualiza marcas ni festeja PR
        api.handleRegistrarSerie(true);
        const s1 = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
        expect(s1.completada).toBe(true);
        expect(s1.atipica).toBe(true);
        expect(useAthleteStore.getState().seriesRecordIds).not.toContain("ej-press-1");
        expect(useAthleteStore.getState().marcas["cat-press"]?.max_peso_kg).toBe(100);
      }
    });

    it("CorregirSerieSheet + handleSaveEdit: Zona 2 confirma con atipica=false + PR sin ¡EPA!; Zona 3 muestra ¡EPA! y guarda atipica=true", async () => {
      const marcas100: MarcasEjercicio = {
        ejercicio_id: "cat-press",
        frontera: [{ peso_kg: 100, reps_hechas: 1, fecha: "2026-11-20" }],
        max_peso_kg: 100,
        max_epley_kg: 103.33,
      };
      const ultima100: UltimaVezEjercicio = {
        ejercicio_id: "cat-press",
        fecha: "2026-11-20T10:00:00Z",
        series: [{ numero_serie: 1, peso_kg: 100, reps_hechas: 1, rpe_real: 10 }],
      };

      const onGuardarZ2 = vi.fn();
      const uiZ2 = render(
        <CorregirSerieSheet
          serie={{ id: "s-z2", ejercicioNombre: "Press Plano", numeroSerie: 1, peso: 75, reps: 10 }}
          ambito="sesion"
          onClose={() => {}}
          validar={(peso, reps) => {
            const res = evaluarPlausibilidadSerie({ peso, reps, rmHistorico: 100 });
            return res.estado === "valido" ? { estado: "valido" } : res;
          }}
          onGuardar={onGuardarZ2}
        />,
      );

      // Editar a 100 kg × 10 (Zona 2) -> sin encabezado ¡EPA!, mensaje exacto, confirma con atipica = false
      fireEvent.change(uiZ2.getByTestId("input-peso-s-z2"), { target: { value: "100" } });
      fireEvent.click(uiZ2.getByTestId("btn-guardar-serie-s-z2"));
      const dialogZ2 = uiZ2.getByTestId("sesion-atypical-dialog");
      expect(dialogZ2.getAttribute("data-zona")).toBe("salto_grande");
      expect(dialogZ2.textContent).toContain("100kg x 10, ¿Lo confirmás como marca real?");
      expect(dialogZ2.textContent).not.toContain("¡EPA! ¿Se te escapó un número?");
      fireEvent.click(uiZ2.getByTestId("sesion-atypical-confirmar-btn"));
      expect(onGuardarZ2).toHaveBeenCalledWith(100, 10, false);

      // Editar a 750 kg × 10 (Zona 3) -> encabezado ¡EPA!, mensaje exacto, confirma con atipica = true
      const onGuardarZ3 = vi.fn();
      const uiZ3 = render(
        <CorregirSerieSheet
          serie={{ id: "s-z3", ejercicioNombre: "Press Plano", numeroSerie: 1, peso: 75, reps: 10 }}
          ambito="sesion"
          onClose={() => {}}
          validar={(peso, reps) => {
            const res = evaluarPlausibilidadSerie({ peso, reps, rmHistorico: 100 });
            return res.estado === "valido" ? { estado: "valido" } : res;
          }}
          onGuardar={onGuardarZ3}
        />,
      );
      fireEvent.change(uiZ3.getByTestId("input-peso-s-z3"), { target: { value: "750" } });
      fireEvent.click(uiZ3.getByTestId("btn-guardar-serie-s-z3"));
      const dialogZ3 = uiZ3.getByTestId("sesion-atypical-dialog");
      expect(dialogZ3.getAttribute("data-zona")).toBe("typo");
      expect(dialogZ3.textContent).toContain("¡EPA! ¿Se te escapó un número?");
      expect(dialogZ3.textContent).toContain("750kg x 10, ¿Lo confirmás como marca real?");
      fireEvent.click(uiZ3.getByTestId("sesion-atypical-confirmar-btn"));
      expect(onGuardarZ3).toHaveBeenCalledWith(750, 10, true);

      // Integración con useLiveWorkout: validarEdicionSerie + handleSaveEdit
      const sesionEdit: LiveWorkoutSession = {
        id: "11111111-1111-4111-8111-111111111111",
        nombre_rutina: "DÍA 1",
        fecha: "2026-12-02",
        studentId: "22222222-2222-4222-8222-222222222222",
        studentName: "Atleta",
        dia_id: "33333333-3333-4333-8333-333333333333",
        molestias: [],
        ejercicios: [
          {
            id: "ej-press",
            ejercicio_id: "cat-press",
            nombre: "Press Plano",
            musculos_principales: ["Pectorales"],
            descanso_segundos: 120,
            rpe_objetivo: 8,
            rpe_objetivo_prescripto: 8,
            repeticiones_objetivo: "10",
            series: [makeSet(1, 72.5, 10, true), makeSet(2, 72.5, 10, false)],
          } as LiveWorkoutExercise,
        ],
      };

      // Verificar Zona 2 en handleSaveEdit -> atipica = false + actualiza marcas + festeja PR
      useAthleteStore.setState({
        ejercicioAbiertoId: "ej-press",
        currentSession: structuredClone(sesionEdit),
        ultimaVez: { "cat-press": ultima100 },
        marcas: { "cat-press": structuredClone(marcas100) },
        seriesRecordIds: [],
        sessionPRs: [],
      });

      function ProbeEdit({ peso, reps, atipica }: { peso: number; reps: number; atipica: boolean }) {
        const api = useLiveWorkout();
        React.useEffect(() => {
          api.setEditingSet({
            exerciseId: "ej-press",
            exerciseName: "Press Plano",
            setNumber: 1,
            pesoKg: 72.5,
            reps: 10,
            initialPesoKg: 72.5,
            initialReps: 10,
          });
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);
        return (
          <div>
            <button
              type="button"
              data-testid="probe-validate"
              onClick={() => {
                const res = api.validarEdicionSerie(peso, reps);
                capturedSetStateCalls.push({ validacion: res });
              }}
            >
              Validar
            </button>
            <button
              type="button"
              data-testid="probe-save"
              onClick={() => api.handleSaveEdit(peso, reps, atipica)}
            >
              Guardar
            </button>
          </div>
        );
      }

      capturedSetStateCalls.length = 0;
      const probeZ2 = render(<ProbeEdit peso={100} reps={10} atipica={false} />);
      fireEvent.click(probeZ2.getByTestId("probe-validate"));
      const valZ2 = capturedSetStateCalls.find(
        (v): v is { validacion: { estado: string; zona?: string; esAtipicaAlConfirmar?: boolean; encabezado?: string } } =>
          typeof v === "object" && v !== null && "validacion" in v,
      )?.validacion;
      expect(valZ2).toMatchObject({
        estado: "requiere_confirmacion",
        zona: "salto_grande",
        esAtipicaAlConfirmar: false,
      });
      expect(valZ2?.encabezado).toBeUndefined();

      fireEvent.click(probeZ2.getByTestId("probe-save"));
      const s1Z2 = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
      expect(s1Z2.peso_kg).toBe(100);
      expect(s1Z2.atipica).toBe(false);
      expect(useAthleteStore.getState().seriesRecordIds).toContain("ej-press-1");
      expect(useAthleteStore.getState().toastSesion?.tipo).toBe("rec");

      // Verificar Zona 3 en handleSaveEdit -> atipica = true, sin PR ni contaminación de marcas
      useAthleteStore.setState({
        ejercicioAbiertoId: "ej-press",
        currentSession: structuredClone(sesionEdit),
        ultimaVez: { "cat-press": ultima100 },
        marcas: { "cat-press": structuredClone(marcas100) },
        seriesRecordIds: [],
        sessionPRs: [],
        toastSesion: null,
      });
      capturedSetStateCalls.length = 0;
      const probeZ3 = render(<ProbeEdit peso={750} reps={10} atipica={true} />);
      fireEvent.click(probeZ3.getByTestId("probe-validate"));
      const valZ3 = capturedSetStateCalls.find(
        (v): v is { validacion: { estado: string; zona?: string; esAtipicaAlConfirmar?: boolean; encabezado?: string } } =>
          typeof v === "object" && v !== null && "validacion" in v,
      )?.validacion;
      expect(valZ3).toMatchObject({
        estado: "requiere_confirmacion",
        zona: "typo",
        encabezado: "¡EPA! ¿Se te escapó un número?",
        esAtipicaAlConfirmar: true,
      });

      fireEvent.click(probeZ3.getByTestId("probe-save"));
      const s1Z3 = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
      expect(s1Z3.peso_kg).toBe(750);
      expect(s1Z3.atipica).toBe(true);
      expect(useAthleteStore.getState().seriesRecordIds).not.toContain("ej-press-1");
      expect(useAthleteStore.getState().marcas["cat-press"]?.max_peso_kg).toBe(100);
    });
  });
});
