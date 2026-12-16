import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1103 (Dogfood C-N1 + C-N3, Refs #839):
// - Targets táctiles >= 48×48 px residuales bajo pointer: coarse (inputs, header, molestia, navegación, Tooltip1RM, ? RPE)
// - Layout de Vista técnica sin superposición entre ? de TU RPE y botón 8
// - CTA de Superserie usa descanso real de ronda (último ejercicio del grupo)
// - Pluralización en Historial de sesiones (1 ejercicio · 1 serie vs N ejercicios · M series)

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

vi.mock("@/components/athlete/historial-clases", () => ({
  HistorialClases: () => null,
  useAsistenciasClases: () => ({ asistencias: [], cargando: false }),
}));

import { EjercicioActivo, resolverDescansoRondaSuperserie } from "@/components/athlete/ejercicio-activo";
import {
  HistorialSesiones,
  formatearResumenSesion,
  pluralizarConteo,
} from "@/components/athlete/historial-sesiones";
import { Tooltip1RM } from "@/components/athlete/tooltip-1rm";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

function serieBase(n: number, completada = false) {
  return { numero_serie: n, peso_kg: 60, reps_hechas: 8, rpe_real: null, completada, estimated1RM: 76 };
}

function ejercicioBase(overrides: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id: "ej-sentadilla",
    ejercicio_id: "cat-sentadilla",
    nombre: "Sentadilla con Barra",
    musculos_principales: ["Cuádriceps"],
    descanso_segundos: 90,
    rpe_objetivo: 8,
    rpe_objetivo_prescripto: null,
    repeticiones_objetivo: "8",
    series: [serieBase(1), serieBase(2)],
    ...overrides,
  };
}

function montarSesion(ejercicios: EjercicioConfig[], vista: "SIMPLE" | "TECNICA" = "SIMPLE") {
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
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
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

describe("GOZS-1103 · C-N1 Tooltip1RM touch target >= 48×48 px en pointer: coarse", () => {
  it("mantiene tamaño compacto en desktop y eleva a >= 48×48 px bajo pointer: coarse", () => {
    for (const size of ["sm", "md"] as const) {
      const ui = render(<Tooltip1RM size={size} />);
      const trigger = ui.getByTestId("tooltip-1rm-trigger");
      expect(trigger.className).toContain("a-tooltip-1rm-trigger");
      expect(trigger.className).toContain("[@media(pointer:coarse)]:min-h-12");
      expect(trigger.className).toContain("[@media(pointer:coarse)]:min-w-12");
      expect(trigger.className).toContain(size === "sm" ? "h-5 w-5" : "h-6 w-6");
      expect(trigger.className).toContain("items-center");
      expect(trigger.className).toContain("justify-center");

      fireEvent.click(trigger);
      expect(ui.getByTestId("tooltip-1rm-content")).toBeTruthy();
      fireEvent.click(trigger);
      expect(ui.queryByTestId("tooltip-1rm-content")).toBeNull();
    }
  });
});

describe("GOZS-1103 · C-N1 reglas @media (pointer: coarse) >= 48×48 px en athlete-v7.css", () => {
  const css = leerCssAthleteV7();
  const bloque = css.slice(css.indexOf("/* GOZS-1096 C3"));
  const media = bloque.slice(bloque.indexOf("@media (pointer: coarse)"));

  it("eleva molestia, header actions (chip-red, theme-toggle, cerrar sesión) y botón ? RPE a 48×48 px", () => {
    const reglaCuadrada = media.match(
      /\.theme-athlete\[data-v7\] \.a-tool\.a-tool-pain,[\s\S]*?\{\s*width: 48px;\s*height: 48px;\s*min-width: 48px;\s*min-height: 48px;\s*\}/,
    );
    expect(reglaCuadrada).not.toBeNull();
    for (const sel of [".a-tool.a-tool-pain", ".a-net-btn", ".a-icon-btn", ".a-q"]) {
      expect(reglaCuadrada![0]).toContain(sel);
    }
  });

  it("eleva link de inicio en header y Tooltip1RM a min-width/min-height 48 px", () => {
    const reglaMin = media.match(
      /\.theme-athlete\[data-v7\] \.a-ahead > a,[\s\S]*?\{\s*min-width: 48px;\s*min-height: 48px;\s*\}/,
    );
    expect(reglaMin).not.toBeNull();
    expect(reglaMin![0]).toContain(".a-ahead > a");
    expect(reglaMin![0]).toContain(".a-tooltip-1rm-trigger");
  });

  it("eleva inputs de peso/reps y botones de navegación/hero secundarios a min-height 48 px", () => {
    const reglaAlto = media.match(
      /\.theme-athlete\[data-v7\] \.a-val input,[\s\S]*?\{\s*min-height: 48px;\s*\}/,
    );
    expect(reglaAlto).not.toBeNull();
    for (const sel of [
      ".a-val input",
      ".a-back",
      ".a-hero .a-hero-ghost",
      ".a-link",
      ".a-fold > .a-fold-sum",
      ".a-racha-btn",
    ]) {
      expect(reglaAlto![0]).toContain(sel);
    }
  });

  it("envuelve el cuerpo de Vista técnica en .a-tec-body (grid con gap) para que ? de TU RPE no se superponga con 8", () => {
    expect(css).toMatch(/\.theme-athlete\[data-v7\] \.a-tec-body\s*\{\s*display: grid;\s*gap: 10px;\s*\}/);
    expect(media).toMatch(/\.theme-athlete\[data-v7\] \.a-tec \.a-lblrow\s*\{\s*min-height: 48px;\s*\}/);

    montarSesion([ejercicioBase()], "TECNICA");
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('<div class="a-tec-body">');
    // GOZS-1579: "Tu RPE" y su "?" salieron de Vista técnica; el RPE se registra en la celda RPE reg.
    expect(html).toMatch(/<div class="a-tec-body"><div class="a-kv">/);
    expect(html).not.toMatch(/<div class="a-tec-body">[\s\S]*?class="a-rpe-row"/);
  });
});

describe("GOZS-1103 · C-N3 (1) CTA de Superserie usa descanso real de ronda (último ejercicio)", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("resolverDescansoRondaSuperserie toma el descanso_segundos del último ejercicio del grupo", () => {
    expect(
      resolverDescansoRondaSuperserie([{ descanso_segundos: 60 }, { descanso_segundos: 90 }], 60),
    ).toBe(90);
    expect(
      resolverDescansoRondaSuperserie(
        [{ descanso_segundos: 30 }, { descanso_segundos: 60 }, { descanso_segundos: 120 }],
        30,
      ),
    ).toBe(120);
    expect(resolverDescansoRondaSuperserie([{ descanso_segundos: 60 }, { descanso_segundos: 0 }], 60)).toBe(0);
    expect(resolverDescansoRondaSuperserie([], 75)).toBe(75);
  });

  it("GIVEN Superserie con 60 s en el 1er ejercicio y 90 s en el último WHEN se renderiza THEN el CTA muestra 'Registrar vuelta 1 · 90 s'", () => {
    const primero = ejercicioBase({
      id: "ss-1",
      ejercicio_id: "cat-press-plano",
      nombre: "Press Plano con Barra",
      es_superserie: true,
      grupo_superserie: 1,
      descanso_segundos: 60,
      series: [serieBase(1), serieBase(2)],
    });
    const ultimo = ejercicioBase({
      id: "ss-2",
      ejercicio_id: "cat-remo",
      nombre: "Remo Inclinado",
      es_superserie: true,
      grupo_superserie: 1,
      descanso_segundos: 90,
      series: [serieBase(1), serieBase(2)],
    });

    montarSesion([primero, ultimo]);
    const ui = render(<EjercicioActivo />);
    const cta = ui.getByTestId("registrar-serie-btn");
    expect(cta.textContent).toContain("Registrar vuelta 1 · 90 s");
    expect(cta.textContent).not.toContain("60 s");
  });
});

describe("GOZS-1103 · C-N3 (3) Pluralización en Historial de sesiones", () => {
  it("pluralizarConteo y formatearResumenSesion distinguen singular y plural", () => {
    expect(pluralizarConteo(1, "ejercicio", "ejercicios")).toBe("1 ejercicio");
    expect(pluralizarConteo(2, "ejercicio", "ejercicios")).toBe("2 ejercicios");
    expect(pluralizarConteo(0, "serie", "series")).toBe("0 series");
    expect(formatearResumenSesion(1, 1)).toBe("1 ejercicio · 1 serie");
    expect(formatearResumenSesion(1, 4)).toBe("1 ejercicio · 4 series");
    expect(formatearResumenSesion(3, 1)).toBe("3 ejercicios · 1 serie");
    expect(formatearResumenSesion(3, 9)).toBe("3 ejercicios · 9 series");
  });

  it("GIVEN una sesión con 1 ejercicio y 1 serie en /athlete/historial WHEN se renderiza THEN muestra '1 ejercicio · 1 serie'", () => {
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.setState({
      nivelVistaAlumno: "SIMPLE",
      historialSesiones: [
        {
          sesion: {
            id: "ses-singular",
            alumno_id: "22222222-2222-4222-8222-222222222222",
            dia_id: "dia-1",
            dia_sugerido_id: null,
            motivo_cambio_dia: null,
            fecha: "2026-12-03T15:00:00.000Z",
            duracion_minutos: 35,
            volumen_total_kg: 640,
            created_at: "2026-12-03T15:00:00.000Z",
            updated_at: "2026-12-03T15:00:00.000Z",
          },
          series: [
            {
              id: "reg-1",
              sesion_id: "ses-singular",
              ejercicio_id: "cat-sentadilla",
              ejercicioNombre: "Sentadilla con Barra",
              numero_serie: 1,
              peso_kg: 80,
              reps_hechas: 8,
              rpe_real: null,
              completada: true,
              set_type: "NORMAL",
              created_at: "2026-12-03T15:10:00.000Z",
              updated_at: "2026-12-03T15:10:00.000Z",
            },
          ],
        },
        {
          sesion: {
            id: "ses-plural",
            alumno_id: "22222222-2222-4222-8222-222222222222",
            dia_id: "dia-2",
            dia_sugerido_id: null,
            motivo_cambio_dia: null,
            fecha: "2026-12-01T15:00:00.000Z",
            duracion_minutos: 45,
            volumen_total_kg: 1700,
            created_at: "2026-12-01T15:00:00.000Z",
            updated_at: "2026-12-01T15:00:00.000Z",
          },
          series: [
            {
              id: "reg-2",
              sesion_id: "ses-plural",
              ejercicio_id: "cat-press",
              ejercicioNombre: "Press Plano",
              numero_serie: 1,
              peso_kg: 60,
              reps_hechas: 10,
              rpe_real: null,
              completada: true,
              set_type: "NORMAL",
              created_at: "2026-12-01T15:10:00.000Z",
              updated_at: "2026-12-01T15:10:00.000Z",
            },
            {
              id: "reg-3",
              sesion_id: "ses-plural",
              ejercicio_id: "cat-remo",
              ejercicioNombre: "Remo Inclinado",
              numero_serie: 1,
              peso_kg: 55,
              reps_hechas: 10,
              rpe_real: null,
              completada: true,
              set_type: "NORMAL",
              created_at: "2026-12-01T15:15:00.000Z",
              updated_at: "2026-12-01T15:15:00.000Z",
            },
            {
              id: "reg-4",
              sesion_id: "ses-plural",
              ejercicio_id: "cat-remo",
              ejercicioNombre: "Remo Inclinado",
              numero_serie: 2,
              peso_kg: 55,
              reps_hechas: 10,
              rpe_real: null,
              completada: true,
              set_type: "NORMAL",
              created_at: "2026-12-01T15:20:00.000Z",
              updated_at: "2026-12-01T15:20:00.000Z",
            },
          ],
        },
      ],
    });

    const ui = render(<HistorialSesiones />);
    const btnSingular = ui.getByTestId("btn-expand-sesion-ses-singular");
    expect(btnSingular.textContent).toContain("1 ejercicio · 1 serie");
    expect(btnSingular.textContent).not.toContain("1 ejercicios");
    expect(btnSingular.textContent).not.toContain("1 series");
    expect(btnSingular.getAttribute("aria-label")).toContain("1 ejercicio, 1 serie.");

    const btnPlural = ui.getByTestId("btn-expand-sesion-ses-plural");
    expect(btnPlural.textContent).toContain("2 ejercicios · 3 series");
    expect(btnPlural.getAttribute("aria-label")).toContain("2 ejercicios, 3 series.");
  });
});
