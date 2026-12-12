import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1105 (Refs #843): Athlete App mobile-native — safe-areas PWA, Superserie sin zoom iOS,
// cronómetro en cuenta regresiva y feedback táctil de serie.

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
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
import { AthleteShell } from "@/components/athlete/athlete-shell";
import { RestTimer, esDescansoVisible, resolverFaseDescanso } from "@/components/athlete/rest-timer";
import { useLiveWorkout } from "@/components/athlete/use-live-workout";
import {
  DURACION_FEEDBACK_SERIE_MS,
  VENTANA_CANDADO_REGISTRO_MS,
  EjercicioActivo,
  draftRepsInvalido,
  parsearRepsEntero,
} from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

const athleteCss = leerCssAthleteV7();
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

  it("parsearRepsEntero convierte enteros >= 1 y devuelve null para 0, vacío o no numérico", () => {
    expect(parsearRepsEntero("12")).toBe(12);
    expect(parsearRepsEntero(" 08 ")).toBe(8);
    expect(parsearRepsEntero("1")).toBe(1);
    expect(parsearRepsEntero("0")).toBeNull();
    expect(parsearRepsEntero("00")).toBeNull();
    expect(parsearRepsEntero("")).toBeNull();
    expect(parsearRepsEntero("abc")).toBeNull();
    expect(parsearRepsEntero("12.5")).toBeNull();
    expect(parsearRepsEntero("-3")).toBeNull();
    expect(draftRepsInvalido("0")).toBe(true);
    expect(draftRepsInvalido("abc")).toBe(true);
    expect(draftRepsInvalido("")).toBe(true);
    expect(draftRepsInvalido("8")).toBe(false);
    expect(draftRepsInvalido(undefined)).toBe(false);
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

  it("GIVEN reps '0' o no numérico en Superserie THEN bloquea Registrar vuelta y no muta reps_hechas en el store", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")]);
    const ui = render(<EjercicioActivo />);
    const repsA = ui.getByTestId("ss-reps-input-ss-a-U") as HTMLInputElement;

    // Escribir "0" no debe guardar 1 en silencio ni dejar el CTA habilitado
    fireEvent.focus(repsA);
    fireEvent.change(repsA, { target: { value: "0" } });
    fireEvent.blur(repsA);

    const btnZero = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(btnZero.disabled).toBe(true);
    expect(ui.getByTestId("ss-reps-input-ss-a-U").getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(btnZero);
    const stAfterZero = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ss-a")!.series[0]!;
    expect(stAfterZero.reps_hechas).toBe(10);
    expect(stAfterZero.completada).toBe(false);

    // Texto no numérico ("abc") también bloquea CTA y conserva reps_hechas
    fireEvent.focus(ui.getByTestId("ss-reps-input-ss-a-U"));
    fireEvent.change(ui.getByTestId("ss-reps-input-ss-a-U"), { target: { value: "abc" } });
    fireEvent.blur(ui.getByTestId("ss-reps-input-ss-a-U"));
    expect((ui.getByTestId("registrar-serie-btn") as HTMLButtonElement).disabled).toBe(true);
    expect(
      useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ss-a")!.series[0]!.reps_hechas,
    ).toBe(10);

    // Al corregir a entero >= 1 se habilita el CTA y actualiza el store
    fireEvent.change(ui.getByTestId("ss-reps-input-ss-a-U"), { target: { value: "12" } });
    fireEvent.blur(ui.getByTestId("ss-reps-input-ss-a-U"));
    expect((ui.getByTestId("registrar-serie-btn") as HTMLButtonElement).disabled).toBe(false);
    expect(
      useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ss-a")!.series[0]!.reps_hechas,
    ).toBe(12);
  });

  it("GIVEN Superserie WHEN doble toque rápido en Registrar vuelta THEN registra exactamente 1 vuelta", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")], true);
    const ui = render(<EjercicioActivo />);
    const btn = ui.getByTestId("registrar-serie-btn");

    fireEvent.click(btn);
    const btnAfterFirst = ui.getByTestId("registrar-serie-btn");
    expect(btnAfterFirst.getAttribute("data-just-logged")).toBe("true");
    expect(btnAfterFirst.textContent).toContain("✓ Serie guardada");

    // Segundo toque inmediato sobre la vuelta siguiente se descarta
    fireEvent.click(btnAfterFirst);
    const ejs = useAthleteStore.getState().currentSession.ejercicios;
    expect(ejs[0]!.series.filter((s) => s.completada)).toHaveLength(1);
    expect(ejs[1]!.series.filter((s) => s.completada)).toHaveLength(1);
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

  it("GIVEN ciclo real del store: tickTimer() hasta 0 THEN fase done visible, A entrenar cierra y +30 s reinicia 30 s en misma serie", () => {
    useAthleteStore.getState().startRestTimer(1, "Sentadilla", 1);
    useAthleteStore.getState().tickTimer();

    // El store conserva isActive: false (contrato existente) pero totalSeconds > 0 → esDescansoVisible = true
    const stDone = useAthleteStore.getState().restTimer;
    expect(stDone.isActive).toBe(false);
    expect(stDone.secondsRemaining).toBe(0);
    expect(stDone.totalSeconds).toBe(1);
    expect(esDescansoVisible(stDone)).toBe(true);

    const ui = render(<RestTimer />);
    const banner = ui.getByTestId("rest-timer-banner");
    expect(banner.getAttribute("data-phase")).toBe("done");
    expect(ui.getByTestId("rest-timer-elapsed").textContent).toBe("0:00");
    expect(ui.getByTestId("rest-timer-phase").textContent).toBe("¡Listo! A la serie 2");

    // +30 s desde fase done inicia nuevo descanso de 30 s conservando ejercicio y serie actual
    fireEvent.click(ui.getByLabelText("Sumar 30 segundos"));
    const stRestarted = useAthleteStore.getState().restTimer;
    expect(stRestarted.isActive).toBe(true);
    expect(stRestarted.secondsRemaining).toBe(30);
    expect(stRestarted.totalSeconds).toBe(30);
    expect(stRestarted.exerciseName).toBe("Sentadilla");
    expect(stRestarted.setNumber).toBe(1);

    ui.rerender(<RestTimer />);
    expect(ui.getByTestId("rest-timer-banner").getAttribute("data-phase")).toBe("running");
    expect(ui.getByTestId("rest-timer-elapsed").textContent).toBe("0:30");

    // Volver a fase done y tocar "A entrenar" → el banner desaparece
    useAthleteStore.getState().startRestTimer(1, "Sentadilla", 1);
    useAthleteStore.getState().tickTimer();
    ui.rerender(<RestTimer />);
    expect(ui.getByTestId("rest-timer-banner").getAttribute("data-phase")).toBe("done");

    const btnEntrenar = ui.getByText("A entrenar");
    fireEvent.click(btnEntrenar);
    expect(esDescansoVisible(useAthleteStore.getState().restTimer)).toBe(false);
    ui.rerender(<RestTimer />);
    expect(ui.queryByTestId("rest-timer-banner")).toBeNull();
  });

  it("GIVEN fase done tras tickTimer() WHEN stopTimer(), volverAlInicio() o fin de sesión THEN el banner no queda huérfano", () => {
    // 1. stopTimer() limpia el banner en fase done
    useAthleteStore.getState().startRestTimer(1, "Press banca", 2);
    useAthleteStore.getState().tickTimer();
    const ui = render(<RestTimer />);
    expect(ui.getByTestId("rest-timer-banner").getAttribute("data-phase")).toBe("done");

    useAthleteStore.getState().stopTimer();
    ui.rerender(<RestTimer />);
    expect(ui.queryByTestId("rest-timer-banner")).toBeNull();

    // 2. volverAlInicio() limpia el banner en fase done
    useAthleteStore.getState().startRestTimer(1, "Press banca", 2);
    useAthleteStore.getState().tickTimer();
    ui.rerender(<RestTimer />);
    expect(ui.getByTestId("rest-timer-banner").getAttribute("data-phase")).toBe("done");

    useAthleteStore.getState().volverAlInicio();
    ui.rerender(<RestTimer />);
    expect(ui.queryByTestId("rest-timer-banner")).toBeNull();
    expect(esDescansoVisible(useAthleteStore.getState().restTimer)).toBe(false);

    // 3. Fin de sesión (última serie completada) limpia el banner en fase done
    montar(
      [
        ejercicioBase({
          id: "ej-ultimo",
          series: [serieBase(1, true), serieBase(2, false)],
        }),
      ],
      false,
    );
    useAthleteStore.getState().startRestTimer(1, "Press militar", 1);
    useAthleteStore.getState().tickTimer();
    ui.rerender(<RestTimer />);
    expect(ui.getByTestId("rest-timer-banner").getAttribute("data-phase")).toBe("done");

    useAthleteStore.getState().completeSet("ej-ultimo", 2);
    ui.rerender(<RestTimer />);
    expect(ui.queryByTestId("rest-timer-banner")).toBeNull();
    expect(esDescansoVisible(useAthleteStore.getState().restTimer)).toBe(false);

    // 4. handleTerminarEntrenamiento en fase done (cierre manual / parcial) limpia el banner
    montar(
      [
        ejercicioBase({
          id: "ej-parcial",
          series: [serieBase(1, true), serieBase(2, false)],
        }),
      ],
      false,
    );
    useAthleteStore.getState().startRestTimer(1, "Press militar", 1);
    useAthleteStore.getState().tickTimer();
    let terminarRef: (() => Promise<void>) | null = null;
    function HarnessFinSesion() {
      const { handleTerminarEntrenamiento } = useLiveWorkout();
      terminarRef = handleTerminarEntrenamiento;
      return <RestTimer />;
    }
    const uiFin = render(<HarnessFinSesion />);
    expect(uiFin.getByTestId("rest-timer-banner").getAttribute("data-phase")).toBe("done");

    void terminarRef!();
    uiFin.rerender(<HarnessFinSesion />);
    expect(esDescansoVisible(useAthleteStore.getState().restTimer)).toBe(false);
    expect(uiFin.queryByTestId("rest-timer-banner")).toBeNull();

    // 5. Persistencia: restTimer no se persiste en partialize, así que al recargar nunca reaparece un done viejo
    useAthleteStore.getState().startRestTimer(1, "Press militar", 1);
    useAthleteStore.getState().tickTimer();
    const persisted = useAthleteStore.persist.getOptions().partialize?.(useAthleteStore.getState()) as Record<
      string,
      unknown
    >;
    expect("restTimer" in persisted).toBe(false);
  });

  it("GIVEN fase done tras tickTimer() THEN AthleteShell conserva .a-has-rest hasta cerrar el descanso", () => {
    useAthleteStore.setState({
      onboardingCompletado: true,
      diaActivoId: "33333333-3333-4333-8333-333333333333",
      ejercicioAbiertoId: "ej-press",
      cierreAbierto: false,
      cuestionarioAbierto: false,
      mostrarTimerDescanso: true,
    });
    useAthleteStore.getState().startRestTimer(1, "Sentadilla", 1);
    useAthleteStore.getState().tickTimer();

    const htmlDone = renderToStaticMarkup(
      <AthleteShell>
        <div>Contenido</div>
      </AthleteShell>,
    );
    expect(htmlDone).toContain("a-has-rest");

    useAthleteStore.getState().stopTimer();
    const htmlClosed = renderToStaticMarkup(
      <AthleteShell>
        <div>Contenido</div>
      </AthleteShell>,
    );
    expect(htmlClosed).not.toContain("a-has-rest");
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
    // GOZS-1210: el 100 ms ease-out vive en el token --a-mo-toque (feedback, no escala con el perfil)
    expect(athleteCss).toContain("--a-mo-toque: 100ms ease-out;");
    expect(athleteCss).toContain("transition: transform var(--a-mo-toque)");
    expect(athleteCss).toMatch(/button:active:not\(\[disabled\]\)\s*\{\s*transform:\s*scale\(0\.97\);/);
    expect(athleteCss).toMatch(/\.a-btn\[data-just-logged="true"\]\s*\{[^}]*background:\s*var\(--a-ok-fg\);/);
  });

  it("GIVEN online WHEN toco dos veces rápido registrar-serie-btn THEN registra 1 serie y muestra '✓ Serie guardada' mientras dura el candado", () => {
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

    // Al vencer el feedback (= candado) vuelve a mostrar la serie siguiente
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

describe("GOZS-1285 · registrar-serie-btn: contraste del feedback y sin toques perdidos", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function luminancia(hex: string): number {
    const canal = (i: number) => {
      const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * canal(0) + 0.7152 * canal(1) + 0.0722 * canal(2);
  }

  function contraste(a: string, b: string): number {
    const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
    return (l1! + 0.05) / (l2! + 0.05);
  }

  function resolverToken(bloque: string, token: string): string {
    const m = bloque.match(new RegExp(`${token}:\\s*(#[0-9A-Fa-f]{6});`));
    expect(m, `Falta ${token}`).not.toBeNull();
    return m![1]!;
  }

  it("GIVEN una serie recién registrada WHEN el botón muestra el feedback THEN el texto tiene contraste >= 4,5:1 en tema claro y oscuro", () => {
    const regla = athleteCss.match(/\.a-btn\[data-just-logged="true"\]\s*\{([^}]*)\}/);
    expect(regla).not.toBeNull();
    const fondoVar = regla![1]!.match(/background:\s*var\((--[\w-]+)\)/)![1]!;
    const textoVar = regla![1]!.match(/(?:^|\s)color:\s*var\((--[\w-]+)\)/)![1]!;

    const inicioOscuro = athleteCss.indexOf(".dark .theme-athlete[data-v7]");
    expect(inicioOscuro).toBeGreaterThan(0);
    const claro = athleteCss.slice(0, inicioOscuro);
    const oscuro = athleteCss.slice(inicioOscuro);

    for (const bloque of [claro, oscuro]) {
      const ratio = contraste(resolverToken(bloque, fondoVar), resolverToken(bloque, textoVar));
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("el feedback dura lo mismo que el candado anti doble toque", () => {
    expect(DURACION_FEEDBACK_SERIE_MS).toBe(VENTANA_CANDADO_REGISTRO_MS);
  });

  it("GIVEN el botón muestra otra vez 'Registrar serie N' WHEN el alumno toca THEN la serie se registra", () => {
    montar([ejercicioBase()], true);
    const ui = render(<EjercicioActivo />);
    const completadas = () =>
      useAthleteStore.getState().currentSession.ejercicios[0]!.series.filter((s) => s.completada).length;

    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(completadas()).toBe(1);
    for (const siguiente of [2, 3]) {
      // Avanza en pasos de 10 ms hasta el primer instante en que el botón vuelve a verse listo, y toca ahí.
      let transcurrido = 0;
      while (ui.getByTestId("registrar-serie-btn").getAttribute("data-just-logged") === "true") {
        vi.advanceTimersByTime(10);
        ui.rerender(<EjercicioActivo />);
        transcurrido += 10;
        expect(transcurrido).toBeLessThanOrEqual(5_000);
      }
      const btn = ui.getByTestId("registrar-serie-btn");
      expect(btn.textContent).toContain(`Registrar serie ${siguiente}`);
      fireEvent.click(btn);
      expect(completadas()).toBe(siguiente);
    }
  });
});
