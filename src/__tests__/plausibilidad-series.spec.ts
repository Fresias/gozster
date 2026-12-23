import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// SSR: los hooks de Zustand leen `getState()` para ver la sesión que arma cada prueba.
vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: unknown) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: unknown) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import { useLiveWorkout } from "@/components/athlete/use-live-workout";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  calcularMediana,
  esGrupoMuscularPequeno,
  evaluarPlausibilidadSerie,
  normalizarEntradaSerie,
} from "@/lib/plausibilidad-series";

describe("Guardas de plausibilidad de series (GOZS-200)", () => {
  describe("normalizarEntradaSerie - Normalización y rechazo de basura", () => {
    it.each([
      // [peso, reps, rpe, esperadoValido, esperadoPeso, esperadoReps, esperadoRpe]
      ["20", "10", "8", true, 20, 10, 8],
      ["12,5", "8", "7.5", true, 12.5, 8, 7.5],
      ["0", "15", null, true, 0, 15, null],
      [50.5, 12, undefined, true, 50.5, 12, null],
      ["  45.0  ", "  6  ", "  9  ", true, 45, 6, 9],
      // Casos inválidos de peso
      ["-5", "10", "8", false, undefined, undefined, undefined],
      [-10, 10, 8, false, undefined, undefined, undefined],
      ["1e3", "10", "8", false, undefined, undefined, undefined],
      ["1E2", "10", "8", false, undefined, undefined, undefined],
      ["", "10", "8", false, undefined, undefined, undefined],
      ["abc", "10", "8", false, undefined, undefined, undefined],
      [NaN, 10, 8, false, undefined, undefined, undefined],
      // Casos inválidos de reps
      ["20", "-1", "8", false, undefined, undefined, undefined],
      ["20", "101", "8", false, undefined, undefined, undefined],
      ["20", "10.5", "8", false, undefined, undefined, undefined],
      ["20", "1e2", "8", false, undefined, undefined, undefined],
      ["20", "", "8", false, undefined, undefined, undefined],
      // Casos inválidos de RPE
      ["20", "10", "0", false, undefined, undefined, undefined],
      ["20", "10", "10.5", false, undefined, undefined, undefined],
      ["20", "10", "1e1", false, undefined, undefined, undefined],
      ["20", "10", "rpe8", false, undefined, undefined, undefined],
    ])(
      "normalizarEntradaSerie(%s, %s, %s) => valido: %s",
      (peso, reps, rpe, esperadoValido, esperadoPeso, esperadoReps, esperadoRpe) => {
        const res = normalizarEntradaSerie(peso, reps, rpe);
        expect(res.valido).toBe(esperadoValido);
        if (esperadoValido) {
          expect(res.peso).toBe(esperadoPeso);
          expect(res.reps).toBe(esperadoReps);
          expect(res.rpe).toBe(esperadoRpe);
        } else {
          expect(res.error).toBeDefined();
        }
      },
    );
  });

  describe("calcularMediana", () => {
    it("devuelve 0 si el arreglo está vacío", () => {
      expect(calcularMediana([])).toBe(0);
    });

    it("calcula mediana en arreglo impar", () => {
      expect(calcularMediana([10, 30, 20])).toBe(20);
    });

    it("calcula mediana en arreglo par", () => {
      expect(calcularMediana([10, 20, 30, 40])).toBe(25);
    });
  });

  describe("esGrupoMuscularPequeno", () => {
    it.each([
      [["Bíceps"], undefined, true],
      [["deltoides anterior"], undefined, true],
      [["Hombros"], undefined, true],
      [["antebrazo"], undefined, true],
      [[], "Curl de Bíceps en Banco Scott", true],
      [[], "Vuelos laterales con mancuerna", false], // sin hombro en nombre
      [["Hombro lateral"], "Vuelos laterales", true],
      [["Cuádriceps", "Glúteos"], "Sentadilla con Barra", false],
      [["Pectoral mayor"], "Press de Banca Plano", false],
    ])("reconoce músculos chicos: musculos=%s, nombre=%s => %s", (musc, nombre, esperado) => {
      expect(esGrupoMuscularPequeno(musc, nombre)).toBe(esperado);
    });
  });

  describe("evaluarPlausibilidadSerie - Topes duros sin historial", () => {
    it("bloquea cualquier ejercicio que supere 500 kg", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 501,
        reps: 5,
        historialPesos: [],
      });
      expect(res.estado).toBe("bloqueado");
      if (res.estado === "bloqueado") {
        expect(res.error).toContain("500 kg");
      }
    });

    it("bloquea bíceps > 60 kg sin historial", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 70,
        reps: 10,
        musculos: ["Bíceps"],
        historialPesos: [],
      });
      expect(res.estado).toBe("bloqueado");
      if (res.estado === "bloqueado") {
        expect(res.error).toContain("tope de 60 kg");
      }
    });

    it("permite bíceps <= 60 kg sin historial", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 25,
        reps: 10,
        musculos: ["Bíceps"],
        historialPesos: [],
      });
      expect(res.estado).toBe("valido");
    });

    it("permite ejercicios de piernas/pecho > 60 kg sin historial (hasta 500 kg)", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 100,
        reps: 8,
        musculos: ["Cuádriceps"],
        historialPesos: [],
      });
      expect(res.estado).toBe("valido");
    });
  });

  describe("evaluarPlausibilidadSerie - Detección de atipicidad con historial", () => {
    const historial20 = [20, 20, 20];

    it("detecta typo de cero hacia arriba (ej. 200 kg cuando el último/mediana fue 20 kg)", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 200,
        reps: 10,
        historialPesos: historial20,
        ultimoPeso: 20,
      });
      expect(res.estado).toBe("requiere_confirmacion");
      if (res.estado === "requiere_confirmacion") {
        expect(res.mensaje).toBe("¿Seguro? Tu último fue 20 kg");
        expect(res.peso).toBe(200);
      }
    });

    it("detecta typo de cero hacia abajo (ej. 2 kg cuando el último/mediana fue 20 kg, ratio ÷10)", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 2,
        reps: 10,
        historialPesos: historial20,
        ultimoPeso: 20,
      });
      expect(res.estado).toBe("requiere_confirmacion");
      if (res.estado === "requiere_confirmacion") {
        expect(res.mensaje).toBe("¿Seguro? Tu último fue 20 kg");
        expect(res.peso).toBe(2);
      }
    });

    it("detecta incremento > 2.5x la mediana (ej. 55 kg sobre mediana de 20 kg)", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 55,
        reps: 10,
        historialPesos: historial20,
        ultimoPeso: 20,
      });
      expect(res.estado).toBe("requiere_confirmacion");
      if (res.estado === "requiere_confirmacion") {
        expect(res.mensaje).toBe("¿Seguro? Tu último fue 20 kg");
      }
    });

    it("permite pesos plausibles (ej. 22.5 kg sobre mediana de 20 kg)", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 22.5,
        reps: 10,
        historialPesos: historial20,
        ultimoPeso: 20,
      });
      expect(res.estado).toBe("valido");
    });

    it("permite pesos de peso corporal (0 kg)", () => {
      const res = evaluarPlausibilidadSerie({
        peso: 0,
        reps: 12,
        historialPesos: [0, 0, 0],
      });
      expect(res.estado).toBe("valido");
    });
  });

  describe("GOZS-1616: el tope sin historial sale del primer músculo principal", () => {
    const evaluar = (peso: number, musculos: string[] | string | null, nombreEjercicio: string) =>
      evaluarPlausibilidadSerie({ peso, reps: 10, historialPesos: [], musculos, nombreEjercicio });

    // Músculos reales del catálogo (DEV).
    it.each([
      ["Press de banca plano con barra", ["Pectoral mayor", "tríceps", "deltoides anterior"]],
      ["Press de banca plano con barra", "Pectoral mayor, tríceps, deltoides anterior"],
      ["Dominada prona lastrada", ["Dorsal ancho", "bíceps"]],
      // Con músculos cargados, el nombre no decide.
      ["Acarreo sobre un hombro (sandbag shoulder carry)", ["Oblicuos", "cuadrado lumbar", "trapecio", "glúteos"]],
    ])("no bloquea 82,5 kg × 10 en %s (%s)", (nombre, musculos) => {
      expect(evaluar(82.5, musculos, nombre)).toEqual({ estado: "valido", peso: 82.5, reps: 10, rpe: null });
    });

    it.each([
      ["Curl con barra", ["Bíceps braquial", "braquial"], "bíceps"],
      ["Press militar con barra", ["Deltoides anterior y medio", "tríceps"], "hombro"],
      ["Curl de muñeca", ["Antebrazo (flexores de muñeca)"], "antebrazo"],
      // Sin músculos, el nombre es el respaldo.
      ["Curl de Bíceps en Banco Scott", [], "bíceps"],
      ["Curl de Bíceps en Banco Scott", null, "bíceps"],
      ["Press de hombros", [""], "hombro"],
    ])("bloquea 62,5 kg en %s (%s) y nombra solo %s", (nombre, musculos, grupo) => {
      expect(evaluar(62.5, musculos, nombre)).toEqual({
        estado: "bloqueado",
        error: `El peso (62,5 kg) supera el tope de 60 kg para ${grupo}.`,
      });
      expect(evaluar(60, musculos, nombre).estado).toBe("valido");
    });

    it("los demás mensajes de peso también usan coma decimal", () => {
      expect(evaluarPlausibilidadSerie({ peso: 500.5, reps: 5 })).toMatchObject({
        error: "El peso (500,5 kg) supera el tope máximo de 500 kg.",
      });
      expect(evaluarPlausibilidadSerie({ peso: 1000.5, reps: 5, rmHistorico: 100 })).toMatchObject({
        error: "El peso (1000,5 kg) supera el tope máximo de 1000 kg.",
      });
      expect(evaluarPlausibilidadSerie({ peso: 225, reps: 5, historialPesos: [22.5], ultimoPeso: 22.5 })).toMatchObject({
        mensaje: "¿Seguro? Tu último fue 22,5 kg",
      });
      expect(evaluarPlausibilidadSerie({ peso: 7.5, reps: 10, rmHistorico: 100 })).toMatchObject({
        mensaje: "7,5kg x 10, ¿Lo confirmás como marca real?",
      });
    });
  });

  describe("GOZS-1616: misma regla con y sin conexión en el registro en vivo", () => {
    const registrar = (isOnline: boolean, nombre: string, musculos: string[], pesos: number[]) => {
      useOfflineQueueStore.setState({ isOnline, pendingEvents: [], syncError: null });
      const session: LiveWorkoutSession = {
        id: "11111111-1111-4111-8111-111111111111",
        nombre_rutina: "Rutina de prueba",
        fecha: "2026-12-22",
        studentId: "22222222-2222-4222-8222-222222222222",
        studentName: "Atleta de prueba",
        dia_id: "33333333-3333-4333-8333-333333333333",
        molestias: [],
        ejercicios: [
          {
            id: "ej-1",
            ejercicio_id: "44444444-4444-4444-8444-444444444444",
            nombre,
            musculos_principales: musculos,
            descanso_segundos: 60,
            rpe_objetivo: 8,
            repeticiones_objetivo: "10",
            series: [1, 2, 3].map((n) => ({
              numero_serie: n,
              peso_kg: 0,
              reps_hechas: 10,
              rpe_real: 8,
              completada: false,
              estimated1RM: 0,
            })),
          },
        ],
      };
      useAthleteStore.setState({ currentSession: session, ultimaVez: {}, marcas: {} });
      pesos.forEach((peso, i) => {
        useAthleteStore.getState().updateSetField("ej-1", i + 1, "peso_kg", peso);
        let api!: ReturnType<typeof useLiveWorkout>;
        const Probe = () => {
          api = useLiveWorkout();
          return null;
        };
        renderToStaticMarkup(React.createElement(Probe));
        api.handleRegistrarSerie(false);
      });
      return useOfflineQueueStore
        .getState()
        .pendingEvents.filter((e) => e.action === "WORKOUT_SET_COMPLETED")
        .map((e) => (e.payload as { pesoKg: number }).pesoKg);
    };

    beforeEach(() => {
      vi.spyOn(useOfflineQueueStore.getState(), "flushQueue").mockResolvedValue(undefined as never);
    });

    it.each([
      ["con conexión", true],
      ["sin conexión", false],
    ])("%s: encola el press de banca a 82,5 kg y frena el curl a 62,5 kg antes de la cola", (_, isOnline) => {
      expect(
        registrar(isOnline, "Press de banca plano con barra", ["Pectoral mayor", "tríceps", "deltoides anterior"], [82.5]),
      ).toEqual([82.5]);
      expect(registrar(isOnline, "Curl con barra", ["Bíceps braquial", "braquial"], [62.5])).toEqual([]);
      // El tope es solo «sin historial»: con una serie previa de hoy, 62,5 kg entra en los dos modos.
      expect(registrar(isOnline, "Curl con barra", ["Bíceps braquial", "braquial"], [60, 62.5])).toEqual([60, 62.5]);
    });
  });
});
