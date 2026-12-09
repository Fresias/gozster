import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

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

import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { useLiveWorkout } from "@/components/athlete/use-live-workout";
import {
  camposSerieCompletos,
  crearCandadoRegistro,
  parsearPesoEditable,
} from "@/lib/athlete/registro-serie";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

const COMPONENTE = fs.readFileSync(
  path.resolve(__dirname, "../components/athlete/ejercicio-activo.tsx"),
  "utf-8",
);
const CSS = fs.readFileSync(path.resolve(__dirname, "../app/(athlete)/athlete/athlete-v7.css"), "utf-8");

function crearSesion(ejercicios: EjercicioConfig[]): LiveWorkoutSession {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    nombre_rutina: "Atleta Test: DÍA 1",
    fecha: "2026-12-09",
    studentId: "22222222-2222-4222-8222-222222222222",
    studentName: "Atleta Test",
    dia_id: "33333333-3333-4333-8333-333333333333",
    molestias: [],
    ejercicios,
  };
}

function press(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-press",
    ejercicio_id: "cat-press",
    nombre: "Press banca",
    musculos_principales: ["Pecho"],
    descanso_segundos: 120,
    rpe_objetivo: 8,
    repeticiones_objetivo: "6",
    series: [
      { numero_serie: 1, peso_kg: 60, reps_hechas: 6, rpe_real: null, completada: true, estimated1RM: 70 },
      { numero_serie: 2, peso_kg: 60, reps_hechas: 6, rpe_real: null, completada: false, estimated1RM: 70 },
      { numero_serie: 3, peso_kg: 60, reps_hechas: 6, rpe_real: null, completada: false, estimated1RM: 70 },
    ],
    ...overrides,
  };
}

function superserie(): EjercicioConfig[] {
  const base = (id: string, nombre: string, peso: number): EjercicioConfig => ({
    id,
    ejercicio_id: `cat-${id}`,
    nombre,
    musculos_principales: ["Espalda"],
    descanso_segundos: 90,
    rpe_objetivo: 8,
    repeticiones_objetivo: "10",
    es_superserie: true,
    grupo_superserie: 1,
    series: [
      { numero_serie: 1, peso_kg: peso, reps_hechas: 10, rpe_real: null, completada: false, estimated1RM: 0 },
      { numero_serie: 2, peso_kg: peso, reps_hechas: 10, rpe_real: null, completada: false, estimated1RM: 0 },
    ],
  });
  return [base("ej-ss-a", "Remo con barra", 82.5), base("ej-ss-b", "Dominadas", 0)];
}

function montarEstado(ejercicios: EjercicioConfig[], nivel: "SIMPLE" | "TECNICA" = "SIMPLE") {
  const sesion = crearSesion(ejercicios);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: sesion.dia_id!,
    ejercicioAbiertoId: ejercicios[0]!.id,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: nivel,
    vistaRecomendadaCoach: nivel,
    vistaElegidaPorAlumno: nivel,
    mostrarTimerDescanso: true,
    toastSesion: null,
    restTimer: {
      isActive: false,
      isPaused: false,
      secondsRemaining: 0,
      totalSeconds: 0,
      exerciseName: "",
      setNumber: 1,
    },
    currentSession: sesion,
  });
}

function montarHook() {
  let api!: ReturnType<typeof useLiveWorkout>;
  function Probe() {
    api = useLiveWorkout();
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return api;
}

const seriesCompletadas = () =>
  useAthleteStore.getState().currentSession.ejercicios.flatMap((e) => e.series).filter((s) => s.completada).length;
const eventosSerie = () =>
  useOfflineQueueStore.getState().pendingEvents.filter((e) => e.action === "WORKOUT_SET_COMPLETED").length;

/** Extrae el bloque `@media (pointer: coarse) { ... }` con llaves balanceadas. */
function bloqueCoarse(css: string): string {
  const inicio = css.indexOf("@media (pointer: coarse)");
  expect(inicio).toBeGreaterThan(-1);
  let nivel = 0;
  for (let i = css.indexOf("{", inicio); i < css.length; i += 1) {
    if (css[i] === "{") nivel += 1;
    if (css[i] === "}") {
      nivel -= 1;
      if (nivel === 0) return css.slice(inicio, i + 1);
    }
  }
  throw new Error("bloque coarse sin cerrar");
}

function regla(bloque: string, selector: string): string {
  const idx = bloque.indexOf(selector);
  expect(idx, `falta ${selector} en @media (pointer: coarse)`).toBeGreaterThan(-1);
  return bloque.slice(idx, bloque.indexOf("}", idx));
}

describe("GOZS-1096 · Registro de serie seguro y Superseries táctiles", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("B3 · campos vacíos bloquean registrar-serie-btn", () => {
    it("Peso o Reps vacíos no permiten registrar; null (valor del store) o números sí", () => {
      expect(camposSerieCompletos("", null)).toBe(false);
      expect(camposSerieCompletos(null, "")).toBe(false);
      expect(camposSerieCompletos("  ", "6")).toBe(false);
      expect(camposSerieCompletos("60", "6")).toBe(true);
      expect(camposSerieCompletos(null, null)).toBe(true);
    });

    it("el botón de serie y el de vuelta de Superserie quedan deshabilitados y sin acción con un campo vacío", () => {
      expect(COMPONENTE).toContain("disabled={ejercicioEstaBloqueado || isSaving || !camposCompletos}");
      expect(COMPONENTE).toContain("if (!camposCompletos) return;");
      expect(COMPONENTE).toContain("disabled={ejercicioEstaBloqueado || isSaving || !camposCompletosSS}");
      expect(COMPONENTE).toContain("if (!camposCompletosSS) return;");
      // Un Peso/Reps vaciado no escribe 0 ni deja el valor precargado: el store no se toca hasta que haya número.
      expect(COMPONENTE).toContain("if (!campoSerieVacio(next)) handleDirectUpdatePeso(parsearPesoDecimal(next));");
      expect(COMPONENTE).toContain('if (digitos !== "") handleDirectUpdateReps(parseInt(digitos, 10));');
    });

    it("con Peso 60 y Reps 6 sin editar, registrar-serie-btn está habilitado", () => {
      montarEstado([press()]);
      const html = renderToStaticMarkup(<EjercicioActivo />);
      const boton = html.match(/<button[^>]*data-testid="registrar-serie-btn"[^>]*>/)?.[0] ?? "";
      expect(boton).not.toBe("");
      expect(boton).not.toContain("disabled");
      expect(html).not.toContain('data-testid="registrar-campos-vacios"');
    });
  });

  describe("B3 · candado atómico contra el doble click", () => {
    it("el candado ejecuta una sola vez durante la ventana y se libera después", () => {
      let liberar: (() => void) | null = null;
      const estados: boolean[] = [];
      const candado = crearCandadoRegistro({
        programar: (fn) => {
          liberar = fn;
        },
        alCambiar: (t) => estados.push(t),
      });
      const accion = vi.fn();
      expect(candado.ejecutar(accion)).toBe(true);
      expect(candado.ejecutar(accion)).toBe(false);
      expect(accion).toHaveBeenCalledTimes(1);
      liberar!();
      expect(candado.ejecutar(accion)).toBe(true);
      expect(accion).toHaveBeenCalledTimes(2);
      expect(estados).toEqual([true, false, true]);
    });

    it("si la acción no registró nada (aviso atípico), el candado se libera enseguida para poder confirmar", () => {
      const candado = crearCandadoRegistro({ programar: () => {} });
      expect(candado.ejecutar(() => false)).toBe(true);
      expect(candado.estaTomado()).toBe(false);
      const accion = vi.fn();
      expect(candado.ejecutar(accion)).toBe(true);
      expect(accion).toHaveBeenCalledTimes(1);
    });

    it("GIVEN Peso 60 y Reps 6 en Serie 2 WHEN doble click rápido THEN el conteo sube exactamente +1", () => {
      montarEstado([press()]);
      const api = montarHook();
      expect(api.serie?.numero_serie).toBe(2);
      const antesSeries = seriesCompletadas();
      const antesEventos = eventosSerie();

      api.handleRegistrarSerie(false);
      api.handleRegistrarSerie(false);

      expect(seriesCompletadas()).toBe(antesSeries + 1);
      expect(eventosSerie()).toBe(antesEventos + 1);
      const ev = useOfflineQueueStore.getState().pendingEvents.at(-1)!;
      expect(ev.payload).toMatchObject({ setNumber: 2, pesoKg: 60, reps: 6 });
    });

    it("pasada la ventana del candado, la serie siguiente se registra normalmente", () => {
      const ej = press();
      ej.series.push({ numero_serie: 4, peso_kg: 60, reps_hechas: 6, rpe_real: null, completada: false, estimated1RM: 70 });
      montarEstado([ej]);
      const api = montarHook();
      api.handleRegistrarSerie(false);
      vi.runAllTimers();
      const api2 = montarHook();
      expect(api2.serie?.numero_serie).toBe(3);
      expect(eventosSerie()).toBe(1);
      api2.handleRegistrarSerie(false);
      expect(eventosSerie()).toBe(2);
      const ultimo = useOfflineQueueStore
        .getState()
        .pendingEvents.filter((e) => e.action === "WORKOUT_SET_COMPLETED")
        .at(-1)!;
      expect(ultimo.payload).toMatchObject({ setNumber: 3 });
    });

    it("el doble click en la vuelta de Superserie registra una sola vuelta", () => {
      const ss = superserie();
      montarEstado(ss);
      const api = montarHook();
      const entradas = { "ej-ss-a": { pesoKg: 82.5, reps: 10 }, "ej-ss-b": { pesoKg: 0, reps: 10 } };
      api.handleRegistrarVueltaSuperserie(ss, 1, entradas, false);
      api.handleRegistrarVueltaSuperserie(ss, 1, entradas, false);
      expect(eventosSerie()).toBe(2);
    });
  });

  describe("B4 · RPE objetivo sin prescripción", () => {
    it("GIVEN un ejercicio sin rpe_objetivo WHEN vista Técnica THEN no inventa RPE 8", () => {
      // loadStudentSession guarda `rpe_objetivo: er.rpe_objetivo || 8` y la prescripción real en rpe_objetivo_prescripto.
      montarEstado([press({ rpe_objetivo: 8, rpe_objetivo_prescripto: null })], "TECNICA");
      const html = renderToStaticMarkup(<EjercicioActivo />);
      expect(html).not.toContain("RPE objetivo 8, prescrito por tu coach");
      expect(html).not.toContain('data-testid="rpe-prescribed-badge"');
    });

    it("con RPE vacío ('') tampoco lo muestra", () => {
      montarEstado([press({ rpe_objetivo: 8, rpe_objetivo_prescripto: "" })], "TECNICA");
      const html = renderToStaticMarkup(<EjercicioActivo />);
      expect(html).not.toContain("prescrito por tu coach");
    });

    it("con RPE 8 prescripto por el coach sí lo muestra", () => {
      montarEstado([press({ rpe_objetivo: 8, rpe_objetivo_prescripto: 8 })], "TECNICA");
      const html = renderToStaticMarkup(<EjercicioActivo />);
      expect(html).toContain("RPE objetivo 8, prescrito por tu coach");
      expect(html).toContain('data-testid="rpe-prescribed-badge"');
    });
  });

  describe("C2 + C3 · Superseries táctiles", () => {
    it("parsearPesoEditable acepta coma decimal y rechaza vacío o texto", () => {
      expect(parsearPesoEditable("82,5")).toBe(82.5);
      expect(parsearPesoEditable("82.5")).toBe(82.5);
      expect(parsearPesoEditable("0")).toBe(0);
      expect(parsearPesoEditable("")).toBeNull();
      expect(parsearPesoEditable("abc")).toBeNull();
      expect(parsearPesoEditable("-5")).toBeNull();
    });

    it("GIVEN una Superserie WHEN se edita peso THEN hay input numérico con coma decimal (no texto plano)", () => {
      montarEstado(superserie());
      const html = renderToStaticMarkup(<EjercicioActivo />);
      const inputA = html.match(/<input[^>]*data-testid="ss-peso-input-ej-ss-a"[^>]*>/)?.[0] ?? "";
      expect(inputA).not.toBe("");
      expect(inputA).toContain('inputMode="decimal"');
      expect(inputA).toContain('value="82,5"');
      expect(inputA).toContain('aria-label="Peso en Remo con barra, en kilogramos"');
      expect(html).toMatch(/<input[^>]*data-testid="ss-peso-input-ej-ss-b"[^>]*value="0"/);
      // El peso ya no es solo texto "0 kg" en un span.
      expect(html).not.toMatch(/<span class="a-mini-val">0 <small>kg<\/small><\/span>/);
    });

    it("en pointer: coarse, steppers, pill SS e inputs/controles de registro miden >= 48×48 px", () => {
      const bloque = bloqueCoarse(CSS);
      const stepper = regla(bloque, ".a-mini-step button");
      expect(stepper).toMatch(/width:\s*48px/);
      expect(stepper).toMatch(/height:\s*48px/);
      const pill = regla(bloque, ".a-ss-pill");
      expect(pill).toMatch(/min-width:\s*48px/);
      expect(pill).toMatch(/min-height:\s*48px/);
      expect(regla(bloque, ".a-mini-input")).toMatch(/min-height:\s*48px/);
      const controles = regla(bloque, ".a-seg button");
      for (const sel of [".a-seg.a-seg-compact button", ".a-kgwarn .a-mini", ".a-barkg input"]) {
        expect(controles).toContain(sel);
      }
      expect(controles).toMatch(/min-height:\s*48px/);
      // El stepper principal ya mide 56px de alto y >= 48px de ancho fuera del media query.
      expect(CSS).toMatch(/\.a-stepper \{[^}]*minmax\(48px, 60px\)/);
    });
  });
});
