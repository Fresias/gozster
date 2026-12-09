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

import {
  EjercicioActivo,
  VENTANA_DOBLE_CLICK_MS,
  entradaVacia,
  parsearPesoDecimal,
  tomarCandadoRegistro,
} from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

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

function ejercicioSS(id: string, nombre: string, pesoKg: number): EjercicioConfig {
  return ejercicioBase({
    id,
    ejercicio_id: `cat-${id}`,
    nombre,
    es_superserie: true,
    grupo_superserie: 1,
    series: [
      { numero_serie: 1, peso_kg: pesoKg, reps_hechas: 8, rpe_real: null, completada: false, estimated1RM: 100 },
      { numero_serie: 2, peso_kg: pesoKg, reps_hechas: 8, rpe_real: null, completada: false, estimated1RM: 100 },
    ],
  });
}

function montarSuperserie() {
  const a = ejercicioSS("ss-a", "Press banca", 82.5);
  const b = ejercicioSS("ss-b", "Remo", 60);
  montarEstado(a, "SIMPLE");
  useAthleteStore.setState({ currentSession: crearSesion([a, b]) });
}

const css = fs.readFileSync(
  path.join(process.cwd(), "src/app/(athlete)/athlete/athlete-v7.css"),
  "utf8",
);

describe("GOZS-1096 · B3 campos vacíos y doble click", () => {
  it("entradaVacia detecta solo drafts vacíos (no null ni 0)", () => {
    expect(entradaVacia("")).toBe(true);
    expect(entradaVacia("  ")).toBe(true);
    expect(entradaVacia(null)).toBe(false);
    expect(entradaVacia("0")).toBe(false);
    expect(entradaVacia("82,5")).toBe(false);
  });

  it("tomarCandadoRegistro: un doble click rápido registra exactamente 1", () => {
    const ref = { current: 0 };
    let registradas = 0;
    const click = (t: number) => {
      if (tomarCandadoRegistro(ref, t)) registradas += 1;
    };
    click(10_000);
    click(10_050); // doble click rápido
    expect(registradas).toBe(1);
    click(10_000 + VENTANA_DOBLE_CLICK_MS + 1); // siguiente serie, click deliberado
    expect(registradas).toBe(2);
  });

  it("el botón registrar-serie-btn existe y no está bloqueado con valores cargados", () => {
    montarEstado(ejercicioBase(), "SIMPLE");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    const btn = extraerBloque(html, /<button[^>]*data-testid="registrar-serie-btn"[^>]*>/);
    expect(btn).not.toContain("disabled");
  });

  it("el componente bloquea el botón con peso o reps vacíos y usa el candado atómico", () => {
    const fuente = fs.readFileSync(
      path.join(process.cwd(), "src/components/athlete/ejercicio-activo.tsx"),
      "utf8",
    );
    expect(fuente).toContain("disabled={ejercicioEstaBloqueado || registroVacio}");
    expect(fuente).toContain("tomarCandadoRegistro(ultimoRegistroRef)");
    expect(fuente).toContain("entradaVacia(pesoDraft) || entradaVacia(repsDraft)");
  });
});

describe("GOZS-1096 · B4 RPE objetivo sin prescripción", () => {
  it("rpe_objetivo 8 de relleno (|| 8) con prescripto null no muestra RPE objetivo en Técnica", () => {
    montarEstado(ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: null }), "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).not.toContain("RPE objetivo 8");
    expect(html).not.toContain("prescrito por tu coach");
    expect(html).not.toContain("rpe-prescribed-badge");
  });

  it("prescripto vacío tampoco inventa RPE", () => {
    montarEstado(ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: "" }), "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).not.toContain("prescrito por tu coach");
  });

  it("con RPE prescripto sigue mostrándolo", () => {
    montarEstado(ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: 8 }), "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('aria-label="RPE objetivo 8, prescrito por tu coach"');
  });
});

describe("GOZS-1096 · C2 + C3 Superseries táctiles", () => {
  it("la tarjeta de Superserie tiene input de peso editable con coma decimal", () => {
    montarSuperserie();
    const html = renderToStaticMarkup(<EjercicioActivo />);
    const input = extraerBloque(html, /<input[^>]*data-testid="ss-peso-input-ss-a"[^>]*>/);
    expect(input).toContain('inputMode="decimal"');
    expect(input).toContain('value="82,5"');
    expect(input).not.toContain("readOnly");
  });

  it("parsearPesoDecimal acepta coma decimal", () => {
    expect(parsearPesoDecimal("82,5")).toBe(82.5);
  });

  it("en pointer: coarse steppers, pill SS y controles llegan a >= 48x48", () => {
    const bloque = css.slice(css.lastIndexOf("@media (pointer: coarse)"));
    expect(bloque).toMatch(/\.a-mini-step button\s*\{[^}]*width:\s*48px;[^}]*height:\s*48px/);
    expect(bloque).toMatch(/\.a-ss-pill\s*\{[^}]*min-width:\s*48px;[^}]*min-height:\s*48px/);
    expect(bloque).toMatch(/\.a-mini-input,[^{]*\.a-mini-val\s*\{[^}]*min-height:\s*48px/);
    expect(bloque).toMatch(/\.a-btn\.a-gym[^{]*\{[^}]*min-height:\s*48px/);
  });
});
