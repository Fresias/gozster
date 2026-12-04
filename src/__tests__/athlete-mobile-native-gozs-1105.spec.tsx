import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1105 (Refs #843): Athlete App mobile-native — safe-areas PWA, Superserie sin zoom iOS,
// cronómetro en cuenta regresiva y feedback táctil de serie.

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

import { viewport } from "@/app/layout";
import {
  ATHLETE_THEME_COLOR_DARK,
  ATHLETE_THEME_COLOR_LIGHT,
  syncThemeColorMeta,
} from "@/components/athlete/athlete-theme-button";
import { RestTimer, resolverFaseDescanso } from "@/components/athlete/rest-timer";
import {
  DURACION_FEEDBACK_SERIE_MS,
  EjercicioActivo,
  parsearRepsEntero,
} from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

const athleteCss = fs.readFileSync(
  path.join(process.cwd(), "src/app/(athlete)/athlete/athlete-v7.css"),
  "utf-8",
);
const globalsCss = fs.readFileSync(
  path.join(process.cwd(), "src/app/globals.css"),
  "utf-8",
);

function serieBase(n: number, completada = false) {
  return { numero_serie: n, peso_kg: 60, reps_hechas: 10, rpe_real: null, completada, estimated1RM: 80 };
}

function ejercicioBase(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-press",
    ejercicio_id: "cat-press",
    nombre: "Press militar",
    musculos_principales: ["Hombros"],
    descanso_segundos: 90,
    rpe_objetivo: 8,
    repeticiones_objetivo: "8-10",
    series: [serieBase(1), serieBase(2), serieBase(3)],
    ...overrides,
  };
}

function montar(ejercicios: EjercicioConfig[], isOnline = true) {
  const sesion: LiveWorkoutSession = {
    id: "11111111-1111-4111-8111-111111111111",
    nombre_rutina: "Lucía Fernández: DÍA 1",
    fecha: "2026-12-04",
    studentId: "22222222-2222-4222-8222-222222222222",
    studentName: "Lucía Fernández",
    dia_id: "33333333-3333-4333-8333-333333333333",
    molestias: [],
    ejercicios,
  };
  useOfflineQueueStore.setState({ isOnline, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: sesion.dia_id!,
    ejercicioAbiertoId: ejercicios[0]!.id,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: "SIMPLE",
    vistaRecomendadaCoach: "SIMPLE",
    vistaElegidaPorAlumno: "SIMPLE",
    mostrarTimerDescanso: true,
    toastSesion: null,
    ultimaVez: {},
    currentSession: sesion,
    restTimer: {
      isActive: false,
      isPaused: false,
      secondsRemaining: 0,
      totalSeconds: 0,
      exerciseName: "",
      setNumber: 0,
    },
  });
}

describe("GOZS-1105 · 1. Cimiento PWA global (viewport, theme-color, safe-areas, overscroll, hover gating)", () => {
  it("viewport declara viewportFit='cover', interactiveWidget='resizes-content' y themeColor #FAFAFA / #09090B", () => {
    expect(viewport.viewportFit).toBe("cover");
    expect(viewport.interactiveWidget).toBe("resizes-content");
    expect(viewport.themeColor).toEqual([
      { media: "(prefers-color-scheme: light)", color: "#FAFAFA" },
      { media: "(prefers-color-scheme: dark)", color: "#09090B" },
    ]);
  });

  it("syncThemeColorMeta sincroniza todos los <meta name='theme-color'> al alternar oscuro/claro", () => {
    const metas: Array<{ attrs: Record<string, string>; setAttribute: (k: string, v: string) => void; getAttribute: (k: string) => string | null }> = [];
    const fakeDoc = {
      querySelectorAll: () => metas,
      createElement: () => {
        const attrs: Record<string, string> = {};
        return {
          attrs,
          setAttribute: (k: string, v: string) => {
            attrs[k] = v;
          },
          getAttribute: (k: string) => attrs[k] ?? null,
        };
      },
      head: {
        appendChild: (node: (typeof metas)[number]) => {
          metas.push(node);
        },
      },
    } as unknown as Document;

    syncThemeColorMeta(true, fakeDoc);
    expect(metas).toHaveLength(1);
    expect(metas[0]!.getAttribute("name")).toBe("theme-color");
    expect(metas[0]!.getAttribute("content")).toBe(ATHLETE_THEME_COLOR_DARK);

    syncThemeColorMeta(false, fakeDoc);
    expect(metas).toHaveLength(1);
    expect(metas[0]!.getAttribute("content")).toBe(ATHLETE_THEME_COLOR_LIGHT);
  });

  it("globals.css aplica overscroll-behavior: none en html y body para bloquear pull-to-refresh", () => {
    expect(globalsCss).toMatch(/html\s*\{[^}]*overscroll-behavior:\s*none;/);
    expect(globalsCss).toMatch(/body\s*\{[^}]*overscroll-behavior:\s*none;/);
    expect(globalsCss).toMatch(/html\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent;/);
  });

  it("athlete-v7.css aplica env(safe-area-inset-bottom, 0px) en .a-bnav, .a-restbar, .a-sheet y .a-ss-sticky-cta", () => {
    expect(athleteCss).toMatch(/\.a-bnav\s*\{[^}]*calc\(24px \+ env\(safe-area-inset-bottom, 0px\)\)/);
    expect(athleteCss).toMatch(/\.a-restbar\s*\{[^}]*calc\(30px \+ env\(safe-area-inset-bottom, 0px\)\)/);
    expect(athleteCss).toMatch(/\.a-sheet\s*\{[^}]*calc\(34px \+ env\(safe-area-inset-bottom, 0px\)\)/);
    expect(athleteCss).toMatch(/\.a-ss-sticky-cta\s*\{[^}]*env\(safe-area-inset-bottom, 0px\)/);
  });

  it("todas las reglas :hover de athlete-v7.css están encapsuladas en @media (hover: hover) and (pointer: fine)", () => {
    const hoverMatches = [...athleteCss.matchAll(/:hover/g)];
    expect(hoverMatches.length).toBeGreaterThanOrEqual(4);

    // Elimina todos los bloques @media (hover: hover) and (pointer: fine) { ... } y verifica que no quede ningún :hover fuera.
    const sinGated = athleteCss.replace(
      /@media \(hover: hover\) and \(pointer: fine\) \{[\s\S]*?\n\}/g,
      "",
    );
    expect(sinGated).not.toContain(":hover");
  });
});

describe("GOZS-1105 · 2. Superserie sin zoom iOS (>= 16 px), reps editables, auto-selección y CTA sticky", () => {
  const ss = (id: string, nombre: string): EjercicioConfig =>
    ejercicioBase({
      id,
      ejercicio_id: `cat-${id}`,
      nombre,
      es_superserie: true,
      grupo_superserie: 1,
      descanso_segundos: 90,
      series: [
        { ...serieBase(1), peso_kg: 40, reps_hechas: 10 },
        { ...serieBase(2), peso_kg: 40, reps_hechas: 10 },
      ],
    });

  it(".a-mini-input usa 1.125rem (18 px >= 16 px) para evitar auto-zoom de iOS Safari", () => {
    expect(athleteCss).toMatch(/\.a-mini-input\s*\{[^}]*font:\s*700\s+1\.125rem\/1\.1/);
  });

  it("parsearRepsEntero convierte texto numérico a entero >= 1", () => {
    expect(parsearRepsEntero("12")).toBe(12);
    expect(parsearRepsEntero(" 08 ")).toBe(8);
    expect(parsearRepsEntero("0")).toBe(1);
    expect(parsearRepsEntero("abc")).toBe(1);
  });

  it("GIVEN Superserie WHEN enfoco peso o reps THEN auto-selecciona, abre teclado numérico y enterKeyHint es next/done", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")]);
    const ui = render(<EjercicioActivo />);

    const pesoA = ui.getByTestId("ss-peso-input-ss-a-U") as HTMLInputElement;
    const repsA = ui.getByTestId("ss-reps-input-ss-a-U") as HTMLInputElement;
    const pesoB = ui.getByTestId("ss-peso-input-ss-b-U") as HTMLInputElement;
    const repsB = ui.getByTestId("ss-reps-input-ss-b-U") as HTMLInputElement;

    expect(pesoA.getAttribute("inputmode")).toBe("decimal");
    expect(pesoA.getAttribute("enterkeyhint")).toBe("next");
    expect(repsA.getAttribute("inputmode")).toBe("numeric");
    expect(repsA.getAttribute("enterkeyhint")).toBe("next");
    expect(pesoB.getAttribute("enterkeyhint")).toBe("next");
    expect(repsB.getAttribute("enterkeyhint")).toBe("done");

    const selectPesoSpy = vi.fn();
    const selectRepsSpy = vi.fn();
    pesoA.select = selectPesoSpy;
    repsA.select = selectRepsSpy;

    fireEvent.focus(pesoA);
    expect(selectPesoSpy).toHaveBeenCalledTimes(1);

    fireEvent.focus(repsA);
    expect(selectRepsSpy).toHaveBeenCalledTimes(1);

    fireEvent.change(repsA, { target: { value: "14" } });
    fireEvent.blur(repsA);
    const stA = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ss-a")!.series[0]!;
    expect(stA.reps_hechas).toBe(14);

    // CTA anclado abajo en .a-ss-sticky-cta
    const sticky = ui.getByTestId("ss-sticky-cta");
    expect(sticky.getAttribute("class")).toContain("a-ss-sticky-cta");
    expect(ui.getByTestId("registrar-serie-btn")).toBeTruthy();
  });

  it("GIVEN reps de Superserie borradas WHEN pulso registrar THEN el botón queda deshabilitado", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")]);
    const ui = render(<EjercicioActivo />);
    const repsB = ui.getByTestId("ss-reps-input-ss-b-U");
    fireEvent.focus(repsB);
    fireEvent.change(repsB, { target: { value: "" } });
    fireEvent.blur(repsB);

    const btn = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});

describe("GOZS-1105 · 3. Cronómetro de descanso en cuenta regresiva (fases running, warning, done, paused)", () => {
  beforeEach(() => {
    useAthleteStore.setState({
      mostrarTimerDescanso: true,
      restTimer: {
        isActive: false,
        isPaused: false,
        secondsRemaining: 0,
        totalSeconds: 0,
        exerciseName: "",
        setNumber: 0,
      },
    });
  });

  it("resolverFaseDescanso clasifica running, warning (<=10s), done (0s) y paused", () => {
    expect(resolverFaseDescanso(36, false)).toBe("running");
    expect(resolverFaseDescanso(10, false)).toBe("warning");
    expect(resolverFaseDescanso(8, false)).toBe("warning");
    expect(resolverFaseDescanso(0, false)).toBe("done");
    expect(resolverFaseDescanso(0, true)).toBe("done");
    expect(resolverFaseDescanso(25, true)).toBe("paused");
  });

  it("GIVEN descanso de 60 s con 24 s transcurridos THEN cifra grande muestra 0:36 y secundaria Total 1:00 · Transc. 0:24", () => {
    useAthleteStore.setState({
      restTimer: {
        isActive: true,
        isPaused: false,
        secondsRemaining: 36,
        totalSeconds: 60,
        exerciseName: "Sentadilla",
        setNumber: 1,
      },
    });
    const html = renderToStaticMarkup(<RestTimer />);
    expect(html).toContain('data-phase="running"');
    expect(html).toContain('data-testid="rest-timer-elapsed">0:36<');
    expect(html).toContain("Total 1:00 · Transc. 0:24");
    expect(html).toContain("Omitir");
  });

  it("GIVEN últimos 10 s (0:08) THEN data-phase='warning' y etiqueta 'Últimos segundos'", () => {
    useAthleteStore.setState({
      restTimer: {
        isActive: true,
        isPaused: false,
        secondsRemaining: 8,
        totalSeconds: 60,
        exerciseName: "Sentadilla",
        setNumber: 1,
      },
    });
    const html = renderToStaticMarkup(<RestTimer />);
    expect(html).toContain('data-phase="warning"');
    expect(html).toContain('data-testid="rest-timer-elapsed">0:08<');
    expect(html).toContain("Últimos segundos");
  });

  it("GIVEN 0:00 THEN data-phase='done', etiqueta '¡Listo! A la serie 2' y CTA 'A entrenar'", () => {
    useAthleteStore.setState({
      restTimer: {
        isActive: true,
        isPaused: false,
        secondsRemaining: 0,
        totalSeconds: 60,
        exerciseName: "Sentadilla",
        setNumber: 1,
      },
    });
    const html = renderToStaticMarkup(<RestTimer />);
    expect(html).toContain('data-phase="done"');
    expect(html).toContain('data-testid="rest-timer-elapsed">0:00<');
    expect(html).toContain("¡Listo! A la serie 2");
    expect(html).toContain("A entrenar");
  });

  it("CSS del restbar usa barra de 8 px y tokens --a-rec-ic (warning/paused punteada) y --a-ok-ic (done)", () => {
    expect(athleteCss).toMatch(/\.a-rb-track\s*\{[^}]*height:\s*8px;/);
    expect(athleteCss).toMatch(/\.a-restbar\[data-phase="warning"\] \.a-rb-track i\s*\{\s*background:\s*var\(--a-rec-ic\);/);
    expect(athleteCss).toMatch(/\.a-restbar\[data-phase="done"\] \.a-rb-track i\s*\{\s*background:\s*var\(--a-ok-ic\);/);
    expect(athleteCss).toMatch(/\.a-restbar\[data-phase="paused"\] \.a-rb-track i\s*\{\s*background:\s*repeating-linear-gradient/);
  });
});

describe("GOZS-1105 · 4. Micro-feedback táctil y confirmación de serie (data-just-logged)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("CSS aplica touch-action: manipulation, user-select: none, :active 100ms ease-out y esmeralda en data-just-logged", () => {
    expect(athleteCss).toContain("touch-action: manipulation;");
    expect(athleteCss).toContain("user-select: none;");
    expect(athleteCss).toContain("transition: transform 100ms ease-out");
    expect(athleteCss).toMatch(/button:active:not\(\[disabled\]\)\s*\{\s*transform:\s*scale\(0\.97\);/);
    expect(athleteCss).toMatch(/\.a-btn\[data-just-logged="true"\]\s*\{[^}]*background:\s*var\(--a-ok-ic\);/);
  });

  it("GIVEN online WHEN toco dos veces rápido registrar-serie-btn THEN registra 1 serie y muestra '✓ Serie guardada' ~450 ms", () => {
    montar([ejercicioBase()], true);
    const ui = render(<EjercicioActivo />);
    const btn = ui.getByTestId("registrar-serie-btn");

    fireEvent.click(btn);
    const btnAfterFirst = ui.getByTestId("registrar-serie-btn");
    expect(btnAfterFirst.getAttribute("data-just-logged")).toBe("true");
    expect(btnAfterFirst.textContent).toContain("✓ Serie guardada");

    // Segundo toque inmediato se descarta
    fireEvent.click(btnAfterFirst);
    const completadas = useAthleteStore
      .getState()
      .currentSession.ejercicios[0]!.series.filter((s) => s.completada).length;
    expect(completadas).toBe(1);

    // Al vencer 450 ms vuelve a mostrar la serie siguiente
    vi.advanceTimersByTime(DURACION_FEEDBACK_SERIE_MS);
    ui.rerender(<EjercicioActivo />);
    const btnAfterReset = ui.getByTestId("registrar-serie-btn");
    expect(btnAfterReset.getAttribute("data-just-logged")).toBeNull();
    expect(btnAfterReset.textContent).toContain("Registrar serie 2");
  });

  it("GIVEN offline WHEN registro una serie THEN muestra '✓ Guardada local' en data-just-logged='true'", () => {
    montar([ejercicioBase()], false);
    const ui = render(<EjercicioActivo />);
    const btn = ui.getByTestId("registrar-serie-btn");

    fireEvent.click(btn);
    const btnAfter = ui.getByTestId("registrar-serie-btn");
    expect(btnAfter.getAttribute("data-just-logged")).toBe("true");
    expect(btnAfter.textContent).toContain("✓ Guardada local");
  });
});
