import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1096: registro de serie robusto (campos vacíos, doble click), RPE objetivo sin fallback
// inventado y Superseries táctiles (peso editable con coma + targets >= 48 px en pointer: coarse).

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
import { REGISTRO_LOCK_MS } from "@/components/athlete/use-live-workout";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];
type SerieConfig = EjercicioConfig["series"][number];

function serieBase(numero: number, overrides: Partial<SerieConfig> = {}): SerieConfig {
  return {
    numero_serie: numero,
    peso_kg: 60,
    reps_hechas: 6,
    rpe_real: null,
    completada: false,
    estimated1RM: 70,
    ...overrides,
  } as SerieConfig;
}

function ejercicioBase(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-sq",
    ejercicio_id: "cat-sq",
    nombre: "Sentadilla con barra",
    musculos_principales: ["Piernas"],
    usa_barra: true,
    descanso_segundos: 120,
    rpe_objetivo: 8,
    repeticiones_objetivo: "6",
    series: [
      serieBase(1, { completada: true }),
      serieBase(2),
      serieBase(3),
    ],
    ...overrides,
  };
}

function montarEstado(
  ejercicios: EjercicioConfig[],
  nivelVistaAlumno: "SIMPLE" | "TECNICA" = "SIMPLE",
) {
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: "33333333-3333-4333-8333-333333333333",
    ejercicioAbiertoId: ejercicios[0]!.id,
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
    currentSession: {
      id: "11111111-1111-4111-8111-111111111111",
      nombre_rutina: "Lucía Fernández: DÍA 1",
      fecha: "2026-12-09",
      studentId: "22222222-2222-4222-8222-222222222222",
      studentName: "Lucía Fernández",
      dia_id: "33333333-3333-4333-8333-333333333333",
      molestias: [],
      ejercicios,
    },
  });
}

function completadas(exId = "ej-sq"): number {
  const ej = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === exId);
  return ej ? ej.series.filter((s) => s.completada).length : 0;
}

function serieEnStore(exId: string, numero: number) {
  return useAthleteStore
    .getState()
    .currentSession.ejercicios.find((e) => e.id === exId)!
    .series.find((s) => s.numero_serie === numero)!;
}

describe("GOZS-1096 · B3 campos vacíos bloquean registrar-serie-btn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    montarEstado([ejercicioBase()]);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("Peso vaciado: el botón queda deshabilitado, avisa y no registra (ni pisa el peso precargado con 0)", () => {
    const ui = render(<EjercicioActivo />);
    const antes = completadas();
    fireEvent.change(ui.getByLabelText("Peso en kilogramos"), { target: { value: "" } });
    fireEvent.blur(ui.getByLabelText("Peso en kilogramos"));

    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(ui.getByTestId("registrar-vacio-hint").textContent).toContain("Completá peso y repeticiones");
    fireEvent.click(btn);
    // Aun invocando el handler directamente (p. ej. Enter en un form), no registra.
    (btn as any).__reactProps.onClick?.({});

    expect(completadas()).toBe(antes);
    expect((ui.getByLabelText("Peso en kilogramos") as HTMLInputElement).value).toBe("");
  });

  it("Reps vaciadas: el botón queda deshabilitado y no registra", () => {
    const ui = render(<EjercicioActivo />);
    const antes = completadas();
    fireEvent.change(ui.getByTestId("reps-input"), { target: { value: "" } });

    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(completadas()).toBe(antes);
  });

  it("Al volver a completar el peso, el botón se habilita y registra el valor tipeado", () => {
    const ui = render(<EjercicioActivo />);
    fireEvent.change(ui.getByLabelText("Peso en kilogramos"), { target: { value: "" } });
    expect((ui.getByTestId("registrar-serie-btn") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(ui.getByLabelText("Peso en kilogramos"), { target: { value: "62,5" } });

    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(completadas()).toBe(2);
    expect(serieEnStore("ej-sq", 2).peso_kg).toBe(62.5);
  });
});

describe("GOZS-1096 · B3 doble click registra exactamente 1 serie", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    montarEstado([ejercicioBase()]);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("Serie 2 con 60 kg × 6: dos clicks en el mismo tick (antes del re-render) suman +1", () => {
    const ui = render(<EjercicioActivo />);
    const antes = completadas();
    const onClick = (ui.getByTestId("registrar-serie-btn") as any).__reactProps.onClick as (e: unknown) => void;
    onClick({});
    onClick({});
    expect(completadas()).toBe(antes + 1);
    expect(serieEnStore("ej-sq", 3).completada).toBe(false);
  });

  it("Serie 2: segundo click tras el re-render (Serie 3 en pantalla) tampoco registra", () => {
    const ui = render(<EjercicioActivo />);
    const antes = completadas();
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    (btn as any).__reactProps.onClick?.({});
    expect(completadas()).toBe(antes + 1);
  });

  it("El candado se libera: pasada la ventana, la Serie 3 se registra normalmente", () => {
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(completadas()).toBe(2);
    vi.advanceTimersByTime(REGISTRO_LOCK_MS);
    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    (btn as any).__reactProps.onClick?.({});
    expect(completadas()).toBe(3);
  });
});

describe("GOZS-1096 · B4 RPE objetivo solo si el coach lo prescribió", () => {
  it("Sin rpe_objetivo prescrito (fallback 8 de la carga): vista Técnica no muestra 'RPE objetivo 8'", () => {
    montarEstado([ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: null })], "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('data-testid="vista-tecnica"');
    expect(html).not.toContain("RPE objetivo 8, prescrito por tu coach");
    expect(html).not.toContain('data-testid="rpe-prescribed-badge"');
  });

  it("rpe_objetivo prescrito vacío ('') tampoco inventa RPE", () => {
    montarEstado([ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: "" })], "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).not.toContain("prescrito por tu coach");
  });

  it("Con RPE prescrito por el coach se sigue mostrando", () => {
    montarEstado([ejercicioBase({ rpe_objetivo: 8, rpe_objetivo_prescripto: 8 })], "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('aria-label="RPE objetivo 8, prescrito por tu coach"');
  });
});

describe("GOZS-1096 · C2 Superserie con peso editable y coma decimal", () => {
  const ssA = () =>
    ejercicioBase({
      id: "ej-ssa",
      ejercicio_id: "cat-ssa",
      nombre: "Press banca",
      es_superserie: true,
      grupo_superserie: 1,
      series: [serieBase(1, { peso_kg: 80 }), serieBase(2, { peso_kg: 80 })],
    });
  const ssB = () =>
    ejercicioBase({
      id: "ej-ssb",
      ejercicio_id: "cat-ssb",
      nombre: "Remo con barra",
      usa_barra: false,
      es_superserie: true,
      grupo_superserie: 1,
      series: [serieBase(1, { peso_kg: 50 }), serieBase(2, { peso_kg: 50 })],
    });

  beforeEach(() => {
    vi.useFakeTimers();
    montarEstado([ssA(), ssB()]);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("El peso de cada ejercicio es un input decimal editable (no texto plano) que acepta 82,5", () => {
    const ui = render(<EjercicioActivo />);
    const input = ui.getByTestId("ss-peso-input-ej-ssa") as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input.getAttribute("inputmode")).toBe("decimal");
    expect(input.value).toBe("80");

    fireEvent.change(input, { target: { value: "82,5" } });
    expect(serieEnStore("ej-ssa", 1).peso_kg).toBe(82.5);
    expect((ui.getByTestId("ss-peso-input-ej-ssa") as HTMLInputElement).value).toBe("82,5");
  });

  it("Registrar la vuelta guarda el peso tipeado con coma", () => {
    const ui = render(<EjercicioActivo />);
    fireEvent.change(ui.getByTestId("ss-peso-input-ej-ssa"), { target: { value: "82,5" } });
    fireEvent.blur(ui.getByTestId("ss-peso-input-ej-ssa"));
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(serieEnStore("ej-ssa", 1)).toMatchObject({ completada: true, peso_kg: 82.5 });
    expect(serieEnStore("ej-ssb", 1).completada).toBe(true);
  });

  it("Peso vaciado en la Superserie bloquea el registro de la vuelta", () => {
    const ui = render(<EjercicioActivo />);
    fireEvent.change(ui.getByTestId("ss-peso-input-ej-ssb"), { target: { value: "" } });
    fireEvent.blur(ui.getByTestId("ss-peso-input-ej-ssb"));
    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    (btn as any).__reactProps.onClick?.({});
    expect(serieEnStore("ej-ssa", 1).completada).toBe(false);
    expect(serieEnStore("ej-ssb", 1).completada).toBe(false);
  });

  it("Doble click en 'Registrar vuelta' registra una sola vuelta", () => {
    const ui = render(<EjercicioActivo />);
    const onClick = (ui.getByTestId("registrar-serie-btn") as any).__reactProps.onClick as (e: unknown) => void;
    onClick({});
    onClick({});
    expect(completadas("ej-ssa")).toBe(1);
    expect(completadas("ej-ssb")).toBe(1);
  });
});

describe("GOZS-1096 · C3 targets táctiles >= 48×48 px en pointer: coarse", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../app/(athlete)/athlete/athlete-v7.css"), "utf-8");

  function bloquesCoarse(): string {
    const out: string[] = [];
    const re = /@media \(pointer: coarse\) \{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      let depth = 1;
      let i = m.index + m[0].length;
      for (; i < css.length && depth > 0; i += 1) {
        if (css[i] === "{") depth += 1;
        else if (css[i] === "}") depth -= 1;
      }
      out.push(css.slice(m.index, i));
    }
    return out.join("\n");
  }

  function reglaPara(selector: string): string {
    const coarse = bloquesCoarse();
    const rules = [...coarse.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((r) =>
      r[1]!.split(",").some((s) => s.trim() === `.theme-athlete[data-v7] ${selector}`),
    );
    expect(rules.length, `sin regla coarse para ${selector}`).toBeGreaterThan(0);
    return rules.map((r) => r[2]).join(";");
  }

  function px(decl: string, prop: string): number {
    const m = decl.match(new RegExp(`(?:^|[;\\s])${prop}:\\s*(\\d+)px`));
    return m ? Number(m[1]) : 0;
  }

  it.each([
    [".a-mini-step button", ["width", "height"]],
    [".a-ss-pill", ["min-width", "min-height"]],
    [".a-mini-input", ["min-height"]],
    [".a-seg.a-seg-compact button", ["min-height"]],
    [".a-kgwarn .a-mini", ["min-height"]],
    [".a-vid-btn", ["width", "height"]],
    [".a-tool.a-tool-pain", ["width", "height"]],
    [".a-barkg input", ["min-height"]],
  ])("%s mide >= 48 px", (selector, props) => {
    const decl = reglaPara(selector);
    for (const p of props) expect(px(decl, p), `${selector} ${p}`).toBeGreaterThanOrEqual(48);
  });
});
