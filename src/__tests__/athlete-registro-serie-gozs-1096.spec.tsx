import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1096 (Dogfood B3 + B4 + C2 + C3, Refs #829): registro de series en /athlete.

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

import { EjercicioActivo, campoVacio, crearCandadoRegistro } from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

function serieBase(n: number, completada = false) {
  return { numero_serie: n, peso_kg: 60, reps_hechas: 6, rpe_real: null, completada, estimated1RM: 72 };
}

function ejercicioBase(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-press",
    ejercicio_id: "cat-press",
    nombre: "Press militar",
    musculos_principales: ["Hombros"],
    descanso_segundos: 90,
    rpe_objetivo: 8,
    repeticiones_objetivo: "6",
    series: [serieBase(1, true), serieBase(2), serieBase(3), serieBase(4)],
    ...overrides,
  };
}

function montar(ejercicios: EjercicioConfig[], vista: "SIMPLE" | "TECNICA" = "SIMPLE") {
  const sesion: LiveWorkoutSession = {
    id: "11111111-1111-4111-8111-111111111111",
    nombre_rutina: "Lucía Fernández: DÍA 1",
    fecha: "2026-12-03",
    studentId: "22222222-2222-4222-8222-222222222222",
    studentName: "Lucía Fernández",
    dia_id: "33333333-3333-4333-8333-333333333333",
    molestias: [],
    ejercicios,
  };
  useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: sesion.dia_id!,
    ejercicioAbiertoId: ejercicios[0]!.id,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: vista,
    vistaRecomendadaCoach: vista,
    vistaElegidaPorAlumno: vista,
    mostrarTimerDescanso: false,
    toastSesion: null,
    ultimaVez: {},
    currentSession: sesion,
  });
}

const completadas = (ejId: string) =>
  useAthleteStore
    .getState()
    .currentSession.ejercicios.find((e) => e.id === ejId)!
    .series.filter((s) => s.completada).length;

describe("GOZS-1096 · B3 campos vacíos bloquean registrar-serie-btn", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("campoVacio: solo un draft explícitamente borrado cuenta como vacío", () => {
    expect(campoVacio("")).toBe(true);
    expect(campoVacio("   ")).toBe(true);
    expect(campoVacio(null)).toBe(false);
    expect(campoVacio(undefined)).toBe(false);
    expect(campoVacio("0")).toBe(false);
    expect(campoVacio("82,5")).toBe(false);
  });

  it("GIVEN Peso vacío WHEN se pulsa registrar THEN no se registra ninguna serie (ni tras blur)", () => {
    montar([ejercicioBase()]);
    const ui = render(<EjercicioActivo />);
    const peso = ui.getByLabelText("Peso en kilogramos");
    fireEvent.focus(peso);
    fireEvent.change(peso, { target: { value: "" } });
    fireEvent.blur(peso);

    const btn = ui.getByTestId("registrar-serie-btn");
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(completadas("ej-press")).toBe(1);
    expect((ui.getByLabelText("Peso en kilogramos") as HTMLInputElement).value).toBe("");

    // Al volver a cargar un valor, el registro se habilita de nuevo.
    fireEvent.change(ui.getByLabelText("Peso en kilogramos"), { target: { value: "62,5" } });
    expect((ui.getByTestId("registrar-serie-btn") as HTMLButtonElement).disabled).toBe(false);
  });

  it("GIVEN Reps vacías WHEN se pulsa registrar THEN no se registra ninguna serie", () => {
    montar([ejercicioBase()]);
    const ui = render(<EjercicioActivo />);
    fireEvent.change(ui.getByLabelText("Cantidad de repeticiones"), { target: { value: "" } });

    const btn = ui.getByTestId("registrar-serie-btn");
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(completadas("ej-press")).toBe(1);

    fireEvent.click(ui.getByTestId("reps-increment-btn"));
    expect((ui.getByTestId("registrar-serie-btn") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("GOZS-1096 · B3 doble click registra exactamente 1 serie", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("crearCandadoRegistro descarta las acciones dentro de la ventana y libera al vencer", () => {
    let t = 1_000;
    const conCandado = crearCandadoRegistro(600, () => t);
    const accion = vi.fn();
    expect(conCandado(accion)).toBe(true);
    t += 120;
    expect(conCandado(accion)).toBe(false);
    expect(accion).toHaveBeenCalledTimes(1);
    t += 600;
    expect(conCandado(accion)).toBe(true);
    expect(accion).toHaveBeenCalledTimes(2);
  });

  it("GIVEN Peso 60 y Reps 6 en Serie 2 WHEN doble click rápido THEN el conteo sube exactamente +1", () => {
    montar([ejercicioBase()]);
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("registrar-serie-btn").textContent).toContain("Registrar serie 2");

    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    // El segundo click cae sobre el botón ya re-renderizado (Serie 3): debe descartarse.
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));

    expect(completadas("ej-press")).toBe(2);
    const series = useAthleteStore.getState().currentSession.ejercicios[0]!.series;
    expect(series.find((s) => s.numero_serie === 2)!.completada).toBe(true);
    expect(series.find((s) => s.numero_serie === 3)!.completada).toBe(false);
  });
});

describe("GOZS-1096 · B4 sin rpe_objetivo prescrito no se inventa RPE 8", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("GIVEN rpe_objetivo_prescripto null (store con fallback 8) WHEN vista Técnica THEN no muestra RPE objetivo", () => {
    montar([ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: null })], "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('data-testid="vista-tecnica"');
    expect(html).not.toContain("prescrito por tu coach");
    expect(html).not.toContain('data-testid="rpe-prescribed-badge"');
    expect(html).not.toContain('data-testid="input-rpe"');
  });

  it("GIVEN rpe_objetivo_prescripto 7,5 WHEN vista Técnica THEN muestra el RPE del coach", () => {
    montar([ejercicioBase({ rpe_objetivo: 7.5, rpe_objetivo_prescripto: 7.5 })], "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('aria-label="RPE objetivo 7,5, prescrito por tu coach"');
  });
});

describe("GOZS-1096 · C2 Superserie con peso editable (coma decimal)", () => {
  beforeEach(() => vi.restoreAllMocks());

  const ss = (id: string, nombre: string): EjercicioConfig =>
    ejercicioBase({
      id,
      ejercicio_id: `cat-${id}`,
      nombre,
      es_superserie: true,
      grupo_superserie: 1,
      series: [
        { ...serieBase(1), peso_kg: 0 },
        { ...serieBase(2), peso_kg: 0 },
      ],
    });

  it("GIVEN una Superserie WHEN el atleta escribe 82,5 THEN el input numérico guarda 82.5 kg", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")]);
    const ui = render(<EjercicioActivo />);
    const input = ui.getByTestId("ss-peso-input-ss-a-U") as HTMLInputElement;
    expect(input.tagName.toLowerCase()).toBe("input");
    expect(input.getAttribute("inputmode")).toBe("decimal");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "82,5" } });
    fireEvent.blur(input);
    const st = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ss-a")!.series[0]!;
    expect(st.peso_kg).toBe(82.5);
  });

  it("GIVEN un peso de Superserie borrado WHEN se pulsa registrar THEN no se registra la vuelta", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")]);
    const ui = render(<EjercicioActivo />);
    const input = ui.getByTestId("ss-peso-input-ss-b-U");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    const btn = ui.getByTestId("registrar-serie-btn");
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(completadas("ss-a")).toBe(0);
    expect(completadas("ss-b")).toBe(0);
  });
});

describe("GOZS-1096 · C3 targets táctiles >= 48×48 px en pointer: coarse", () => {
  const css = fs.readFileSync(path.join(process.cwd(), "src/app/(athlete)/athlete/athlete-v7.css"), "utf-8");
  const bloque = css.slice(css.indexOf("/* GOZS-1096 C3"));
  const media = bloque.slice(bloque.indexOf("@media (pointer: coarse)"));

  it("define el bloque @media (pointer: coarse)", () => {
    expect(media.startsWith("@media (pointer: coarse)")).toBe(true);
  });

  it("steppers −/+ de Superserie a 48×48", () => {
    expect(media).toMatch(/\.a-mini-step button[\s\S]*?\{\s*width: 48px;\s*height: 48px;/);
  });

  it("pill SS a >= 48×48", () => {
    expect(media).toMatch(/\.a-ss-pill \{\s*min-width: 48px;\s*min-height: 48px;/);
  });

  it("inputs y controles de registro a >= 48 px de alto", () => {
    const regla = media.match(/\.a-mini-input,[\s\S]*?\{\s*min-height: 48px;\s*\}/);
    expect(regla).not.toBeNull();
    for (const sel of [".a-mini-input", ".a-barkg input", ".a-kgwarn .a-mini", ".a-seg.a-seg-compact button"]) {
      expect(regla![0]).toContain(sel);
    }
  });
});
