import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-957: Registro de sesión y Registradas sin "En el teléfono" por fila, con lápiz que abre
// la misma hoja compartida "Corregir serie" que usa Historial.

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

vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState()),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});

import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useChatStore, DEFAULT_ATHLETE_SENDER } from "@/store/use-chat-store";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const SESION: LiveWorkoutSession = {
  id: "11111111-1111-4111-8111-111111111111",
  nombre_rutina: "Lucía Fernández: DÍA 1",
  fecha: "2026-11-17",
  studentId: "22222222-2222-4222-8222-222222222222",
  studentName: "Lucía Fernández",
  dia_id: "33333333-3333-4333-8333-333333333333",
  molestias: [],
  ejercicios: [
    {
      id: "ej-sq",
      ejercicio_id: "cat-sq",
      nombre: "Sentadilla con barra",
      musculos_principales: ["Piernas"],
      descanso_segundos: 150,
      rpe_objetivo: 8,
      repeticiones_objetivo: "6-8",
      series: [
        { numero_serie: 1, peso_kg: 62.5, reps_hechas: 7, rpe_real: 8, completada: true, estimated1RM: 77 },
        { numero_serie: 2, peso_kg: 62.5, reps_hechas: 7, rpe_real: 8, completada: false, estimated1RM: 77 },
      ],
    },
    {
      id: "ej-pl",
      ejercicio_id: "cat-pl",
      nombre: "Plancha frontal",
      musculos_principales: ["Core"],
      descanso_segundos: 60,
      rpe_objetivo: 7,
      repeticiones_objetivo: "45s",
      tipo_medicion: "TIEMPO",
      tiempo_objetivo_segundos: 45,
      series: [
        { numero_serie: 1, peso_kg: 0, reps_hechas: 45, rpe_real: 7, completada: true, estimated1RM: 0 },
        { numero_serie: 2, peso_kg: 0, reps_hechas: 45, rpe_real: 7, completada: false, estimated1RM: 0 },
      ],
    },
  ],
};

const PENDIENTE = {
  id: "ev-1",
  action: "WORKOUT_SET_COMPLETED" as const,
  payload: { exerciseId: "ej-sq", setNumber: 1, sessionId: SESION.id },
  createdAt: "2026-11-17T10:00:00Z",
};

const serieEnStore = (ejId: string, n: number) =>
  useAthleteStore
    .getState()
    .currentSession.ejercicios.find((e) => e.id === ejId)
    ?.series.find((s) => s.numero_serie === n);

const eventosActualizados = () =>
  useOfflineQueueStore.getState().pendingEvents.filter((ev) => ev.action === "WORKOUT_SET_UPDATED");

function abrirRegistro() {
  const ui = render(<RutinaDelDia />);
  fireEvent.click(ui.getByTestId("tab-registro-dia"));
  return ui;
}

describe("GOZS-957 · Corregir serie en sesión activa (hoja compartida)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useChatStore.getState().resetToDefaults();
    useChatStore.getState().markAsRead(DEFAULT_ATHLETE_SENDER.id);
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [PENDIENTE], syncError: null });
    useAthleteStore.setState({
      onboardingCompletado: true,
      diaActivoId: SESION.dia_id!,
      ejercicioAbiertoId: null,
      sessionStartedAt: Date.now() - 60_000,
      nivelVistaAlumno: "SIMPLE",
      vistaRecomendadaCoach: "SIMPLE",
      vistaElegidaPorAlumno: null,
      mostrarTimerDescanso: false,
      nombrePreferido: "Lu",
      ultimaVez: {},
      currentSession: structuredClone(SESION),
    });
  });

  describe("Registro de la sesión (rutina-del-dia)", () => {
    it("no muestra 'En el teléfono' ni 'Guardada' aun con pendingEvents y ofrece el lápiz accesible", () => {
      const ui = abrirRegistro();
      const fila = ui.getByTestId("log-row-ej-sq-1");
      expect(fila.textContent).not.toContain("En el teléfono");
      expect(fila.textContent).not.toContain("Guardada");
      const lapiz = ui.getByTestId("btn-editar-serie-sesion-ej-sq-1");
      expect(lapiz.className).toBe("a-ed");
      expect(lapiz.getAttribute("aria-label")).toBe("Corregir serie 1 de Sentadilla con barra");
      expect(lapiz.querySelector("svg")).not.toBeNull();
    });

    it("abre la hoja compartida, guarda peso/reps en currentSession y encola WORKOUT_SET_UPDATED", () => {
      const ui = abrirRegistro();
      fireEvent.click(ui.getByTestId("btn-editar-serie-sesion-ej-sq-1"));

      const hoja = ui.getByRole("dialog");
      expect(hoja.className).toContain("a-sheet");
      expect(hoja.getAttribute("aria-modal")).toBe("true");
      expect(hoja.textContent).toContain("Corregir serie");
      expect(hoja.textContent).toContain("Sentadilla con barra · serie 1");

      fireEvent.change(ui.getByTestId("input-peso-ej-sq-1"), { target: { value: "65" } });
      fireEvent.change(ui.getByTestId("input-reps-ej-sq-1"), { target: { value: "6" } });
      fireEvent.click(ui.getByTestId("btn-guardar-serie-ej-sq-1"));

      expect(ui.queryByTestId("form-editar-serie-ej-sq-1")).toBeNull();
      expect(serieEnStore("ej-sq", 1)).toMatchObject({ peso_kg: 65, reps_hechas: 6 });
      const [evento] = eventosActualizados();
      expect(evento?.payload).toMatchObject({ exerciseId: "ej-sq", setNumber: 1, pesoKg: 65, reps: 6 });
      expect(ui.getByTestId("log-row-ej-sq-1").textContent).toContain("65 kg × 6");
    });

    it("valida plausibilidad: un peso fuera de tope bloquea el guardado y muestra el error", () => {
      const ui = abrirRegistro();
      fireEvent.click(ui.getByTestId("btn-editar-serie-sesion-ej-sq-1"));
      fireEvent.change(ui.getByTestId("input-peso-ej-sq-1"), { target: { value: "650" } });
      fireEvent.click(ui.getByTestId("btn-guardar-serie-ej-sq-1"));

      expect(ui.getByTestId("sesion-edit-error").textContent).toContain("500 kg");
      expect(ui.queryByTestId("form-editar-serie-ej-sq-1")).not.toBeNull();
      expect(serieEnStore("ej-sq", 1)).toMatchObject({ peso_kg: 62.5, reps_hechas: 7 });
      expect(eventosActualizados()).toHaveLength(0);
    });

    it("ejercicio por tiempo: edita segundos (en reps_hechas) sin pedir peso", () => {
      const ui = abrirRegistro();
      fireEvent.click(ui.getByTestId("btn-editar-serie-sesion-ej-pl-1"));

      expect(ui.queryByTestId("input-peso-ej-pl-1")).toBeNull();
      expect(ui.queryByTestId("input-reps-ej-pl-1")).toBeNull();
      fireEvent.change(ui.getByTestId("input-segundos-ej-pl-1"), { target: { value: "120" } });
      fireEvent.click(ui.getByTestId("btn-guardar-serie-ej-pl-1"));

      expect(serieEnStore("ej-pl", 1)).toMatchObject({ peso_kg: 0, reps_hechas: 120 });
      expect(eventosActualizados()[0]?.payload).toMatchObject({ exerciseId: "ej-pl", pesoKg: 0, reps: 120 });
      expect(ui.getByTestId("log-row-ej-pl-1").textContent).toContain("120 s");
    });

    it("cierra con el botón X sin guardar", () => {
      const ui = abrirRegistro();
      fireEvent.click(ui.getByTestId("btn-editar-serie-sesion-ej-sq-1"));
      fireEvent.change(ui.getByTestId("input-peso-ej-sq-1"), { target: { value: "70" } });
      fireEvent.click(ui.getByTestId("btn-cancelar-serie-ej-sq-1"));

      expect(ui.queryByTestId("form-editar-serie-ej-sq-1")).toBeNull();
      expect(serieEnStore("ej-sq", 1)?.peso_kg).toBe(62.5);
      expect(eventosActualizados()).toHaveLength(0);
    });
  });

  describe("Registradas (ejercicio-activo)", () => {
    beforeEach(() => {
      useAthleteStore.setState({ ejercicioAbiertoId: "ej-sq" });
    });

    it("no muestra 'En el teléfono' aun con pendingEvents y pone el lápiz al final de la fila", () => {
      const ui = render(<EjercicioActivo />);
      const fila = ui.getByTestId("log-row-ej-sq-1");
      expect(fila.textContent).not.toContain("En el teléfono");
      expect(ui.queryByTestId("serie-en-telefono")).toBeNull();
      expect(ui.queryByTestId("serie-guardada")).toBeNull();
      const lapiz = ui.getByTestId("btn-editar-serie-registrada-ej-sq-1");
      expect(lapiz.getAttribute("aria-label")).toBe("Corregir serie 1 de Sentadilla con barra");
      const hijos = Array.from(fila.children);
      expect(hijos[hijos.length - 1]).toBe(lapiz);
    });

    it("corrige con la misma hoja y encola WORKOUT_SET_UPDATED", () => {
      const ui = render(<EjercicioActivo />);
      fireEvent.click(ui.getByTestId("btn-editar-serie-registrada-ej-sq-1"));
      const hoja = ui.getByRole("dialog");
      expect(hoja.getAttribute("data-testid")).toBe("form-editar-serie-ej-sq-1");

      // Steppers de la hoja (la tarjeta de la serie actual tiene sus propios botones con la misma etiqueta).
      const botonDeHoja = (label: string) =>
        Array.from(hoja.querySelectorAll<HTMLElement>("button")).find((b) => b.getAttribute("aria-label") === label)!;
      fireEvent.click(botonDeHoja("Sumar 2,5 kg"));
      fireEvent.click(botonDeHoja("Restar una repetición"));
      fireEvent.click(ui.getByTestId("btn-guardar-serie-ej-sq-1"));

      expect(serieEnStore("ej-sq", 1)).toMatchObject({ peso_kg: 65, reps_hechas: 6 });
      expect(eventosActualizados()[0]?.payload).toMatchObject({ exerciseId: "ej-sq", setNumber: 1, pesoKg: 65, reps: 6 });
      expect(ui.queryByTestId("form-editar-serie-ej-sq-1")).toBeNull();
      expect(ui.getByTestId("log-row-ej-sq-1").textContent).toContain("65 kg × 6");
    });
  });
});
