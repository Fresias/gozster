import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";

// GOZS-1114 (Refs #855): mini-banda tripartita OBJ | RPE OBJ | RPE REG dentro del ciclo de Superserie.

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

import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

type Ej = LiveWorkoutSession["ejercicios"][number];

const serie = (n: number, over: Partial<Ej["series"][number]> = {}) => ({
  numero_serie: n,
  peso_kg: 60,
  reps_hechas: 8,
  rpe_real: null,
  completada: false,
  estimated1RM: 76,
  ...over,
});

function ej(over: Partial<Ej>): Ej {
  return {
    id: "x",
    ejercicio_id: "cat-x",
    nombre: "X",
    musculos_principales: ["Pecho"],
    descanso_segundos: 60,
    rpe_objetivo: 0,
    rpe_objetivo_prescripto: undefined,
    repeticiones_objetivo: "8",
    es_superserie: true,
    grupo_superserie: 1,
    series: [serie(1), serie(2)],
    ...over,
  };
}

function montar(vista: "SIMPLE" | "TECNICA", ejerciciosOverride?: Ej[]) {
  const ejercicios = ejerciciosOverride ?? [
    ej({ id: "a", ejercicio_id: "cat-a", nombre: "Press", rpe_objetivo: 8, force_rpe_required: true }),
    ej({ id: "b", ejercicio_id: "cat-b", nombre: "Remo unilateral", rpe_objetivo: 7.5, es_unilateral: true }),
    ej({ id: "c", ejercicio_id: "cat-c", nombre: "Plancha", tipo_medicion: "TIEMPO", repeticiones_objetivo: "30" }),
  ];
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: "33333333-3333-4333-8333-333333333333",
    ejercicioAbiertoId: ejercicios[0]!.id,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: vista,
    vistaRecomendadaCoach: vista,
    vistaElegidaPorAlumno: vista,
    mostrarTimerDescanso: false,
    toastSesion: null,
    rpeValidationError: null,
    rpeReminderNotification: null,
    ultimaVez: {},
    currentSession: {
      id: "11111111-1111-4111-8111-111111111111",
      nombre_rutina: "DÍA 1",
      fecha: "2026-12-04",
      studentId: "22222222-2222-4222-8222-222222222222",
      studentName: "Lucía",
      dia_id: "33333333-3333-4333-8333-333333333333",
      molestias: [],
      ejercicios,
    },
  });
}

describe("GOZS-1114 · mini-banda tripartita en Superserie", () => {
  it("Vista Normal sin RPE obligatorio: 2 celdas de lectura, sin RPE REG y sin banda en TIEMPO", () => {
    montar("SIMPLE");
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("ss-tri-b").className).toContain("a-tri-2");
    expect(ui.getByTestId("ss-rpe-obj-b").textContent).toContain("7,5");
    expect(ui.queryByTestId("ss-rpe-reg-b")).toBeNull();
    expect(ui.queryByTestId("ss-tri-c")).toBeNull();
    expect(ui.queryByTestId("ss-rpe-reg-c")).toBeNull();
  });

  it("GOZS-1579 · Vista Normal con RPE obligatorio: RPE REG obligatorio y se registra igual que en Vista técnica", () => {
    montar("SIMPLE");
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("ss-tri-a").className).not.toContain("a-tri-2");
    expect(ui.getByTestId("ss-rpe-obj-a").textContent).toContain("8");
    const reg = ui.getByTestId("ss-rpe-reg-a");
    expect(reg.className).toContain("a-req");
    expect(reg.textContent).toContain("Oblig.");
    fireEvent.click(reg);
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8");
    fireEvent.click(ui.getByTestId("ss-rpe-plus"));
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    const a = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "a")!;
    expect(a.series[0]!.rpe_real).toBe(8.5);
    expect(ui.getByTestId("ss-rpe-reg-a").textContent).toContain("8,5");
  });

  it("GOZS-1579 · Vista Normal sin RPE objetivo ni obligatorio: sin banda", () => {
    montar("SIMPLE", [
      ej({ id: "a", ejercicio_id: "cat-a", nombre: "Press", rpe_objetivo: 0, rpe_objetivo_prescripto: null }),
      ej({ id: "b", ejercicio_id: "cat-b", nombre: "Remo", rpe_objetivo: 0, rpe_objetivo_prescripto: null }),
    ]);
    const ui = render(<EjercicioActivo />);
    expect(ui.queryByTestId("ss-tri-a")).toBeNull();
    expect(ui.queryByTestId("ss-rpe-reg-a")).toBeNull();
  });

  it("GOZS-1579 · Vista Técnica sin RPE objetivo ni obligatorio: Objetivo | RPE REG opcional, sin RPE obj", () => {
    montar("TECNICA", [
      ej({ id: "a", ejercicio_id: "cat-a", nombre: "Press", rpe_objetivo: 0, rpe_objetivo_prescripto: null }),
      ej({ id: "b", ejercicio_id: "cat-b", nombre: "Remo", rpe_objetivo: 8 }),
    ]);
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("ss-tri-a").className).toContain("a-tri-2");
    expect(ui.queryByTestId("ss-rpe-obj-a")).toBeNull();
    const reg = ui.getByTestId("ss-rpe-reg-a");
    expect(reg.className).not.toContain("a-req");
    expect(reg.textContent).toContain("Opcional");
  });

  it("GOZS-1579 · Vista Normal con RPE obligatorio: Registrar vuelta bloquea sin RPE y registra al cargarlo", () => {
    montar("SIMPLE");
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    let ejs = useAthleteStore.getState().currentSession.ejercicios;
    expect(ejs.find((e) => e.id === "a")!.series[0]!.completada).toBe(false);
    expect(ejs.find((e) => e.id === "b")!.series[0]!.completada).toBe(false);
    expect(ui.getByTestId("rpe-obligatorio-error").textContent).toContain("RPE reg");
    expect(ui.getByTestId("ss-rpe-reg-a").getAttribute("aria-invalid")).toBe("true");
    expect(ui.getByTestId("ss-rpe-reg-a").getAttribute("aria-describedby")).toBe("rpe-obligatorio-error");

    fireEvent.click(ui.getByTestId("ss-rpe-reg-a"));
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    expect(ui.queryByTestId("rpe-obligatorio-error")).toBeNull();
    // El candado anti doble toque (600 ms) es por montaje: se remonta para el segundo intento, como al volver a la tarjeta.
    ui.unmount();
    const ui2 = render(<EjercicioActivo />);
    fireEvent.click(ui2.getByTestId("registrar-serie-btn"));
    ejs = useAthleteStore.getState().currentSession.ejercicios;
    expect(ejs.find((e) => e.id === "a")!.series[0]!.completada).toBe(true);
    expect(ejs.find((e) => e.id === "b")!.series[0]!.completada).toBe(true);
  });

  it("Vista Técnica: RPE REG abre el sheet en el RPE del profe y −0,5 guarda 7,5", () => {
    montar("TECNICA");
    const ui = render(<EjercicioActivo />);
    const reg = ui.getByTestId("ss-rpe-reg-a");
    expect(reg.textContent).toContain("Oblig.");
    fireEvent.click(reg);
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8");
    fireEvent.click(ui.getByTestId("ss-rpe-minus"));
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("7,5");
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    const a = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "a")!;
    expect(a.series[0]!.rpe_real).toBe(7.5);
    expect(ui.getByTestId("ss-rpe-reg-a").textContent).toContain("7,5");
    expect(ui.getByTestId("ss-rpe-reg-a").textContent).toContain("Editar");
  });

  it("force_rpe_required sin rpe_objetivo oculta RPE obj y abre el sheet en default neutro 8", () => {
    montar("TECNICA", [
      ej({
        id: "a",
        ejercicio_id: "cat-a",
        nombre: "Press sin RPE obj",
        rpe_objetivo: 0,
        rpe_objetivo_prescripto: null,
        force_rpe_required: true,
      }),
      ej({ id: "b", ejercicio_id: "cat-b", nombre: "Remo", rpe_objetivo: 8 }),
    ]);
    const ui = render(<EjercicioActivo />);
    // GOZS-1579: sin RPE objetivo no hay celda "RPE obj" (no se usa "—").
    expect(ui.queryByTestId("ss-rpe-obj-a")).toBeNull();
    expect(ui.getByTestId("ss-tri-a").className).toContain("a-tri-2");
    expect(ui.getByTestId("ss-tri-a").textContent).not.toContain("RPE obj");
    fireEvent.click(ui.getByTestId("ss-rpe-reg-a"));
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8");
  });

  it("pirámide de RPE (6-7-8-9) muestra el valor de la vuelta actual (vuelta 1 → 6, vuelta 2 → 7)", () => {
    montar("TECNICA", [
      ej({
        id: "a",
        ejercicio_id: "cat-a",
        nombre: "Sentadilla pirámide",
        rpe_objetivo: "6-7-8-9",
        series: [serie(1), serie(2), serie(3), serie(4)],
      }),
      ej({
        id: "b",
        ejercicio_id: "cat-b",
        nombre: "Remo",
        rpe_objetivo: 8,
        series: [serie(1), serie(2), serie(3), serie(4)],
      }),
    ]);
    const ui1 = render(<EjercicioActivo />);
    expect(ui1.getByTestId("ss-rpe-obj-a").textContent).toContain("6");
    ui1.unmount();

    montar("TECNICA", [
      ej({
        id: "a",
        ejercicio_id: "cat-a",
        nombre: "Sentadilla pirámide",
        rpe_objetivo: "6-7-8-9",
        series: [serie(1, { completada: true }), serie(2), serie(3), serie(4)],
      }),
      ej({
        id: "b",
        ejercicio_id: "cat-b",
        nombre: "Remo",
        rpe_objetivo: 8,
        series: [serie(1, { completada: true }), serie(2), serie(3), serie(4)],
      }),
    ]);
    const ui2 = render(<EjercicioActivo />);
    expect(ui2.getByTestId("ss-rpe-obj-a").textContent).toContain("7");
  });

  it("bloquea completeSet sin rpe_real en TECNICA cuando force_rpe_required es true", () => {
    montar("TECNICA");
    useAthleteStore.getState().completeSet("a", 1);
    let st = useAthleteStore.getState();
    expect(st.currentSession.ejercicios.find((e) => e.id === "a")!.series[0]!.completada).toBe(false);
    expect(st.rpeValidationError).toContain("Press");

    // GOZS-1579: "Registrar vuelta" es atómico; si falta el RPE de Press no se registra ningún ejercicio.
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    st = useAthleteStore.getState();
    expect(st.currentSession.ejercicios.find((e) => e.id === "a")!.series[0]!.completada).toBe(false);
    expect(st.currentSession.ejercicios.find((e) => e.id === "b")!.series[0]!.completada).toBe(false);
    expect(ui.getByTestId("rpe-obligatorio-error").textContent).toContain("Press");
    expect(ui.getByTestId("ss-rpe-reg-a").getAttribute("aria-invalid")).toBe("true");
    expect(ui.getByTestId("ss-rpe-reg-a").getAttribute("aria-describedby")).toBe("rpe-obligatorio-error");
  });

  it("oculta ss-tri y ss-rpe-reg cuando itemSet.completada === true en una vuelta parcialmente completada", () => {
    montar("TECNICA", [
      ej({
        id: "a",
        ejercicio_id: "cat-a",
        nombre: "Press",
        rpe_objetivo: 8,
        force_rpe_required: true,
        series: [serie(1, { completada: false }), serie(2)],
      }),
      ej({
        id: "b",
        ejercicio_id: "cat-b",
        nombre: "Remo unilateral",
        rpe_objetivo: 7.5,
        es_unilateral: true,
        series: [serie(1, { completada: true }), serie(2)],
      }),
    ]);
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("ss-tri-a")).toBeTruthy();
    expect(ui.getByTestId("ss-rpe-reg-a")).toBeTruthy();
    expect(ui.queryByTestId("ss-tri-b")).toBeNull();
    expect(ui.queryByTestId("ss-rpe-reg-b")).toBeNull();
  });

  it("CSS: celdas táctiles de 48 px, ticks apilados en tribanda y sheet 100dvh", () => {
    const css = leerCssAthleteV7();
    expect(css).toMatch(/button\.a-tri-reg\s*\{\s*min-width: 48px;\s*min-height: 48px;/);
    expect(css).toMatch(/\.a-tri-stepper button\s*\{\s*min-width: 48px;\s*min-height: 48px;/);
    expect(css).toMatch(/\.a-tri:not\(\.a-tri-2\) \.a-goal-rpe-row\s*\{[^}]*flex-direction: column;/);
    expect(css).toMatch(/\.a-sheet-wrap\s*\{[^}]*height: 100dvh;/);
  });
});
