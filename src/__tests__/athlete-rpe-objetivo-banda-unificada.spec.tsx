import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }),
    },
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

import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

function crearSesion(ejercicios: EjercicioConfig[]): LiveWorkoutSession {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    nombre_rutina: "Lucía Fernández: DÍA 1",
    fecha: "2026-12-02",
    studentId: "22222222-2222-4222-8222-222222222222",
    studentName: "Lucía Fernández",
    dia_id: "33333333-3333-4333-8333-333333333333",
    molestias: [],
    ejercicios,
  };
}

function ejercicioBase(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-sq",
    ejercicio_id: "cat-sq",
    nombre: "Sentadilla con barra",
    musculos_principales: ["Piernas"],
    usa_barra: true,
    descanso_segundos: 150,
    rpe_objetivo: 8,
    repeticiones_objetivo: "8-12",
    series: [
      { numero_serie: 1, peso_kg: 80, reps_hechas: 8, rpe_real: 8, completada: false, estimated1RM: 101 },
      { numero_serie: 2, peso_kg: 80, reps_hechas: 8, rpe_real: 8, completada: false, estimated1RM: 101 },
    ],
    ...overrides,
  };
}

function montarEstado(ej: EjercicioConfig, nivelVistaAlumno: "SIMPLE" | "TECNICA" = "SIMPLE") {
  const sesion = crearSesion([ej]);
  useOfflineQueueStore.setState({
    isOnline: true,
    pendingEvents: [],
    syncError: null,
  });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: sesion.dia_id!,
    ejercicioAbiertoId: ej.id,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno,
    vistaRecomendadaCoach: nivelVistaAlumno,
    vistaElegidaPorAlumno: nivelVistaAlumno,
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

function extraerBloque(html: string, regex: RegExp): string {
  const match = html.match(regex);
  expect(match).not.toBeNull();
  return match![0];
}

function extraerClasesTicks(html: string): string[] {
  const ticksBlock = extraerBloque(html, /<span class="a-goal-ticks"[^>]*>[\s\S]*?<\/span>/);
  expect(ticksBlock).toContain('aria-hidden="true"');
  const matches = [...ticksBlock.matchAll(/<i(?:\s+class="([^"]*)")?\s*\/?>/g)];
  return matches.map((m) => m[1] ?? "");
}

describe("GOZS-1047 · Opción C — Banda de Objetivos Unificada para RPE objetivo (Refs #789)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Vista Normal (isSimpleView === true): muestra .a-goal-band con RPE objetivo readonly y mantiene oculta vista-tecnica", () => {
    montarEstado(ejercicioBase({ rpe_objetivo: 8, repeticiones_objetivo: "AL FALLO" }), "SIMPLE");
    const html = renderToStaticMarkup(<EjercicioActivo />);

    expect(html).toContain('class="a-goal-band"');
    expect(html).toContain('data-testid="input-rpe"');
    expect(html).toContain('data-testid="rpe-prescribed-badge"');
    expect(html).toContain('role="note"');
    expect(html).toContain('aria-label="RPE objetivo 8, prescrito por tu coach"');

    // Solo lectura estricto: ningún botón ni input dentro de la celda de RPE objetivo
    const rpeCell = extraerBloque(html, /<div class="a-goal-cell" data-testid="input-rpe"[\s\S]*?<\/div><\/div>/);
    expect(rpeCell).not.toContain("<button");
    expect(rpeCell).not.toContain("<input");

    // Vista Técnica y sus controles avanzados permanecen ausentes en Vista Normal
    expect(html).not.toContain('data-testid="vista-tecnica"');
    expect(html).not.toContain("Tu RPE");
    expect(html).not.toContain("1RM estimado");
    expect(html).not.toContain("Calculadora de barra y discos");

    // También en ejercicios con reps numéricas (ahora muestran Obj: 8-12 en .a-goal-band, GH #794), la banda sigue visible en Vista Normal
    montarEstado(ejercicioBase({ rpe_objetivo: 8, repeticiones_objetivo: "8-12" }), "SIMPLE");
    const htmlNumerico = renderToStaticMarkup(<EjercicioActivo />);
    expect(htmlNumerico).toContain('class="a-goal-band"');
    expect(htmlNumerico).toContain("Obj: 8-12");
    expect(htmlNumerico).toContain('data-testid="input-rpe"');
    expect(htmlNumerico).not.toContain('data-testid="vista-tecnica"');
  });

  it("2. Vista Técnica (isSimpleView === false): muestra la banda Objetivo | RPE obj | RPE reg con única instancia de input-rpe y conserva extras técnicos", () => {
    montarEstado(ejercicioBase({ rpe_objetivo: 8, repeticiones_objetivo: "AL FALLO", usa_barra: true }), "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);

    // GOZS-1579: en Vista técnica la banda pasa a 3 celdas y "RPE reg" reemplaza a "Tu RPE".
    expect(html).toContain('class="a-tri" data-testid="rpe-tri-ej-sq"');
    expect(html).toContain('data-testid="rpe-reg-ej-sq"');
    expect(html).toContain('data-testid="vista-tecnica"');

    // Única instancia de data-testid="input-rpe" y data-testid="rpe-prescribed-badge" (cero duplicación)
    expect(html.match(/data-testid="input-rpe"/g)).toHaveLength(1);
    expect(html.match(/data-testid="rpe-prescribed-badge"/g)).toHaveLength(1);

    const vistaTecnicaBlock = extraerBloque(
      html,
      /<details class="a-tec a-fold" data-testid="vista-tecnica">[\s\S]*?<\/details><button/,
    );
    expect(vistaTecnicaBlock).not.toContain('data-testid="input-rpe"');
    expect(vistaTecnicaBlock).not.toContain('data-testid="rpe-prescribed-badge"');
    expect(vistaTecnicaBlock).toContain("Tipo de serie");
    expect(vistaTecnicaBlock).toContain("1RM estimado");
    expect(vistaTecnicaBlock).not.toContain("Tu RPE");
    expect(vistaTecnicaBlock).toContain("Calculadora de barra y discos");
  });

  it("3. Variante 2 columnas con {meta} vs 1 columna (.a-goal-single) sin {meta}", () => {
    // Con {meta}: 2 columnas y {meta} sale de .a-sc-top hacia la celda izquierda de .a-goal-band
    montarEstado(ejercicioBase({ rpe_objetivo: 8, repeticiones_objetivo: "AL FALLO", es_unilateral: true }), "SIMPLE");
    const html2Col = renderToStaticMarkup(<EjercicioActivo />);

    expect(html2Col).toContain('class="a-goal-band"');
    expect(html2Col).not.toContain("a-goal-single");
    expect(html2Col).toContain('<span class="a-goal-lbl">Objetivo</span>');
    expect(html2Col).toContain('<span class="a-goal-val">OBJ. AL FALLO POR LADO</span>');
    expect(html2Col).toContain('<span class="a-goal-lbl">RPE obj · Coach</span>');

    const scTop2Col = extraerBloque(html2Col, /<div class="a-sc-top">[\s\S]*?<\/div>/);
    expect(scTop2Col).toContain("Serie 1 de 2");
    expect(scTop2Col).not.toContain("OBJ. AL FALLO");

    // Sin {meta} (repeticiones_objetivo vacío): 1 columna horizontal con .a-goal-single y etiqueta extendida "RPE objetivo · Coach"
    montarEstado(ejercicioBase({ rpe_objetivo: 8, repeticiones_objetivo: "" }), "SIMPLE");
    const html1Col = renderToStaticMarkup(<EjercicioActivo />);

    expect(html1Col).toContain('class="a-goal-band a-goal-single"');
    expect(html1Col).toContain('<span class="a-goal-lbl">RPE objetivo · Coach</span>');
    expect(html1Col).not.toContain('<span class="a-goal-lbl">Objetivo</span>');
    expect(html1Col.match(/class="a-goal-cell"/g)).toHaveLength(1);
  });

  it("4. Escala mecánica de 5 ticks ([6, 7, 8, 9, 10]): a-on, a-half y vacíos para enteros y decimales", () => {
    // RPE entero 8 -> 6,7,8 llenos; 9,10 vacíos
    montarEstado(ejercicioBase({ rpe_objetivo: 8 }), "SIMPLE");
    const html8 = renderToStaticMarkup(<EjercicioActivo />);
    expect(extraerClasesTicks(html8)).toEqual(["a-on", "a-on", "a-on", "", ""]);
    expect(html8).toContain('<span class="a-goal-rpe-num" data-testid="rpe-prescribed-badge">8</span>');

    // RPE decimal 7.5 -> 6,7 llenos; 8 medio; 9,10 vacíos (formato es-AR "7,5")
    montarEstado(ejercicioBase({ rpe_objetivo: 7.5 }), "SIMPLE");
    const html75 = renderToStaticMarkup(<EjercicioActivo />);
    expect(extraerClasesTicks(html75)).toEqual(["a-on", "a-on", "a-half", "", ""]);
    expect(html75).toContain('<span class="a-goal-rpe-num" data-testid="rpe-prescribed-badge">7,5</span>');
    expect(html75).toContain('aria-label="RPE objetivo 7,5, prescrito por tu coach"');

    // RPE decimal 8.5 -> 6,7,8 llenos; 9 medio; 10 vacío (formato es-AR "8,5")
    montarEstado(ejercicioBase({ rpe_objetivo: 8.5 }), "TECNICA");
    const html85 = renderToStaticMarkup(<EjercicioActivo />);
    expect(extraerClasesTicks(html85)).toEqual(["a-on", "a-on", "a-on", "a-half", ""]);
    expect(html85).toContain('<span class="a-goal-rpe-num" data-testid="rpe-prescribed-badge">8,5</span>');
    expect(html85).toContain('aria-label="RPE objetivo 8,5, prescrito por tu coach"');

    // RPE máximo 10 -> los 5 ticks llenos
    montarEstado(ejercicioBase({ rpe_objetivo: 10 }), "SIMPLE");
    const html10 = renderToStaticMarkup(<EjercicioActivo />);
    expect(extraerClasesTicks(html10)).toEqual(["a-on", "a-on", "a-on", "a-on", "a-on"]);
  });

  it("5. Degradación limpia: sin rpe_objetivo o con esTiempo === true omite .a-goal-band y conserva {meta} en .a-sc-top", () => {
    // Sin rpe_objetivo (undefined) con {meta} presente en Vista Normal
    montarEstado(ejercicioBase({ rpe_objetivo: undefined, repeticiones_objetivo: "AL FALLO" }), "SIMPLE");
    const htmlSinRpe = renderToStaticMarkup(<EjercicioActivo />);
    expect(htmlSinRpe).not.toContain("a-goal-band");
    expect(htmlSinRpe).not.toContain('data-testid="input-rpe"');
    const scTopSinRpe = extraerBloque(htmlSinRpe, /<div class="a-sc-top">[\s\S]*?<\/div>/);
    expect(scTopSinRpe).toContain("Serie 1 de 2");
    expect(scTopSinRpe).toContain("OBJ. AL FALLO");

    // Sin rpe_objetivo en Vista Técnica tampoco duplica ni muestra input-rpe
    montarEstado(ejercicioBase({ rpe_objetivo: undefined, repeticiones_objetivo: "AL FALLO" }), "TECNICA");
    const htmlSinRpeTec = renderToStaticMarkup(<EjercicioActivo />);
    expect(htmlSinRpeTec).not.toContain("a-goal-band");
    expect(htmlSinRpeTec).not.toContain('data-testid="input-rpe"');
    expect(htmlSinRpeTec).toContain('data-testid="vista-tecnica"');

    // Ejercicio por tiempo (esTiempo === true), incluso si llega rpe_objetivo numérico
    montarEstado(
      ejercicioBase({
        nombre: "Plancha frontal",
        tipo_medicion: "TIEMPO",
        tiempo_objetivo_segundos: 45,
        repeticiones_objetivo: "45s",
        rpe_objetivo: 8,
      }),
      "TECNICA",
    );
    const htmlTiempo = renderToStaticMarkup(<EjercicioActivo />);
    expect(htmlTiempo).not.toContain("a-goal-band");
    expect(htmlTiempo).not.toContain('data-testid="input-rpe"');
    const scTopTiempo = extraerBloque(htmlTiempo, /<div class="a-sc-top">[\s\S]*?<\/div>/);
    expect(scTopTiempo).toContain("OBJ. 45 S");
  });

  it("6. CSS quirúrgico reutiliza exclusivamente tokens existentes de athlete-v7.css para claro y oscuro", () => {
    const css = leerCssAthleteV7();

    expect(css).toContain(".theme-athlete[data-v7] .a-goal-band {");
    expect(css).toContain(".theme-athlete[data-v7] .a-goal-band.a-goal-single {");
    expect(css).toContain(".theme-athlete[data-v7] .a-goal-ticks i.a-on {");
    expect(css).toContain(".theme-athlete[data-v7] .a-goal-ticks i.a-half {");
    expect(css).toContain("linear-gradient(90deg, var(--a-fg) 50%, var(--a-silver) 50%)");
  });
});
