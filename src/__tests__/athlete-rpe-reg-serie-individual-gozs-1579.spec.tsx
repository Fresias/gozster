import * as React from "react";
import { describe, expect, it, vi } from "vitest";

// GOZS-1579: "RPE reg" al lado de "RPE obj" en la serie individual; único lugar donde se registra el RPE.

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

type Ej = LiveWorkoutSession["ejercicios"][number];

const serie = (n: number) => ({
  numero_serie: n,
  peso_kg: 80,
  reps_hechas: 8,
  rpe_real: null,
  completada: false,
  estimated1RM: 101,
});

function ej(over: Partial<Ej> = {}): Ej {
  return {
    id: "sq",
    ejercicio_id: "cat-sq",
    nombre: "Sentadilla",
    musculos_principales: ["Piernas"],
    usa_barra: true,
    descanso_segundos: 120,
    rpe_objetivo: 0,
    rpe_objetivo_prescripto: null,
    repeticiones_objetivo: "8-12",
    series: [serie(1), serie(2)],
    ...over,
  };
}

function montar(vista: "SIMPLE" | "TECNICA", ejercicio: Ej, otros: Ej[] = []) {
  useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: "33333333-3333-4333-8333-333333333333",
    ejercicioAbiertoId: ejercicio.id,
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
      fecha: "2026-12-16",
      studentId: "22222222-2222-4222-8222-222222222222",
      studentName: "Lucía",
      dia_id: "33333333-3333-4333-8333-333333333333",
      molestias: [],
      ejercicios: [ejercicio, ...otros],
    },
  });
}

const rpeReal = () => useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.rpe_real;

describe("GOZS-1579 · RPE reg en la serie individual", () => {
  it("Vista normal + RPE obligatorio: banda de 3 celdas y la hoja guarda rpe_real precargada con el RPE objetivo", () => {
    montar("SIMPLE", ej({ rpe_objetivo: 8, rpe_objetivo_prescripto: undefined, force_rpe_required: true }));
    const ui = render(<EjercicioActivo />);
    const banda = ui.getByTestId("rpe-tri-sq");
    expect(banda.textContent).toContain("Objetivo");
    expect(banda.textContent).toContain("RPE obj");
    expect(ui.getByTestId("rpe-prescribed-badge").textContent).toBe("8");
    const reg = ui.getByTestId("rpe-reg-sq");
    expect(reg.className).toContain("a-req");
    expect(reg.textContent).toContain("Oblig.");

    fireEvent.click(reg);
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8");
    fireEvent.click(ui.getByTestId("ss-rpe-plus"));
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    expect(rpeReal()).toBe(8.5);
    expect(ui.getByTestId("rpe-reg-sq").textContent).toContain("8,5");
    expect(ui.getByTestId("rpe-reg-sq").textContent).toContain("Editar");
  });

  it("Vista normal + RPE obligatorio sin RPE objetivo: Objetivo | RPE reg, sin RPE obj ni —, y la hoja arranca en 8", () => {
    montar("SIMPLE", ej({ force_rpe_required: true }));
    const ui = render(<EjercicioActivo />);
    const banda = ui.getByTestId("rpe-tri-sq");
    expect(banda.className).toContain("a-tri-2");
    expect(banda.textContent).not.toContain("RPE obj");
    expect(banda.textContent).toContain("Oblig.");
    expect(banda.textContent?.replace("RPE reg—", "")).not.toContain("—");
    expect(ui.queryByTestId("input-rpe")).toBeNull();
    fireEvent.click(ui.getByTestId("rpe-reg-sq"));
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8");
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    expect(rpeReal()).toBe(8);
  });

  it("Vista normal sin RPE obligatorio: sin RPE reg; 2 celdas con RPE objetivo y sin banda si no lo hay", () => {
    montar("SIMPLE", ej({ rpe_objetivo: 8, rpe_objetivo_prescripto: undefined }));
    const ui = render(<EjercicioActivo />);
    expect(ui.queryByTestId("rpe-reg-sq")).toBeNull();
    expect(ui.queryByTestId("rpe-tri-sq")).toBeNull();
    expect(ui.getByTestId("input-rpe")).toBeTruthy();
    ui.unmount();

    montar("SIMPLE", ej());
    const ui2 = render(<EjercicioActivo />);
    expect(ui2.queryByTestId("rpe-reg-sq")).toBeNull();
    expect(ui2.queryByTestId("input-rpe")).toBeNull();
    expect(ui2.queryByText("RPE obj")).toBeNull();
  });

  it("Vista técnica sin RPE objetivo ni obligatorio: Objetivo | RPE reg opcional, sin RPE obj; sin 'Tu RPE' en el desplegable", () => {
    montar("TECNICA", ej());
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("rpe-tri-sq").className).toContain("a-tri-2");
    expect(ui.getByTestId("rpe-tri-sq").textContent).not.toContain("RPE obj");
    const reg = ui.getByTestId("rpe-reg-sq");
    expect(reg.className).not.toContain("a-req");
    expect(reg.textContent).toContain("Opcional");
    const tec = ui.getByTestId("vista-tecnica");
    expect(tec.textContent).not.toContain("Tu RPE");
    expect(tec.textContent).toContain("Tipo de serie");
    expect(tec.textContent).toContain("1RM estimado");
    expect(tec.textContent).toContain("Calculadora de barra y discos");
    expect(ui.queryByRole("group", { name: "Tu RPE" })).toBeNull();
  });

  it("Vista técnica + RPE obligatorio: RPE reg obligatorio y la ayuda de RPE vive en la hoja", () => {
    montar("TECNICA", ej({ rpe_objetivo: 7, rpe_objetivo_prescripto: undefined, force_rpe_required: true }));
    const ui = render(<EjercicioActivo />);
    expect(ui.getByTestId("rpe-reg-sq").className).toContain("a-req");
    fireEvent.click(ui.getByTestId("rpe-reg-sq"));
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("7");
    fireEvent.click(ui.getByRole("button", { name: "Qué es RPE" }));
    expect(ui.getByText(/RPE 7 de 10:/)).toBeTruthy();
  });

  it("Ejercicio por tiempo: sin banda de RPE en ninguna vista", () => {
    for (const vista of ["SIMPLE", "TECNICA"] as const) {
      montar(
        vista,
        ej({
          tipo_medicion: "TIEMPO",
          tiempo_objetivo_segundos: 45,
          repeticiones_objetivo: "45s",
          rpe_objetivo: 8,
          force_rpe_required: true,
        }),
      );
      const ui = render(<EjercicioActivo />);
      expect(ui.queryByTestId("rpe-tri-sq")).toBeNull();
      expect(ui.queryByTestId("rpe-reg-sq")).toBeNull();
      expect(ui.queryByTestId("input-rpe")).toBeNull();
      ui.unmount();
    }
  });

  it("RPE obligatorio en las dos vistas: completeSet bloquea sin rpe_real válido", () => {
    for (const vista of ["TECNICA", "SIMPLE"] as const) {
      montar(vista, ej({ force_rpe_required: true }));
      useAthleteStore.getState().completeSet("sq", 1);
      expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(false);
      expect(useAthleteStore.getState().rpeValidationError).toContain("Sentadilla");
    }
  });

  it("Vista normal: 'Registrar serie' sin RPE obligatorio no registra y avisa señalando RPE reg; con RPE registra", () => {
    montar("SIMPLE", ej({ force_rpe_required: true }));
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(false);
    expect(ui.getByTestId("rpe-obligatorio-error").textContent).toContain("RPE reg");
    expect(ui.getByTestId("rpe-reg-sq").getAttribute("aria-invalid")).toBe("true");
    expect(ui.getByTestId("rpe-reg-sq").getAttribute("aria-describedby")).toBe("rpe-obligatorio-error");

    fireEvent.click(ui.getByTestId("rpe-reg-sq"));
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    expect(ui.queryByTestId("rpe-obligatorio-error")).toBeNull();
    // El candado anti doble toque (600 ms) es por montaje: se remonta para el segundo intento, como al volver a la tarjeta.
    ui.unmount();
    const ui2 = render(<EjercicioActivo />);
    fireEvent.click(ui2.getByTestId("registrar-serie-btn"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
  });

  it("Vista técnica sin RPE obligatorio: registra la serie aunque no cargue el RPE", () => {
    montar("TECNICA", ej());
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
    expect(ui.queryByTestId("rpe-obligatorio-error")).toBeNull();
  });

  it("Ejercicio por tiempo con RPE obligatorio: no hay celda RPE reg, así que no bloquea", () => {
    montar("SIMPLE", ej({ tipo_medicion: "TIEMPO", tiempo_objetivo_segundos: 45, repeticiones_objetivo: "45s", force_rpe_required: true }));
    useAthleteStore.getState().completeSet("sq", 1);
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
  });

  it("QA r1 · el aviso de RPE obligatorio no queda pegado al abrir otro ejercicio obligatorio", () => {
    const pm = ej({ id: "pm", ejercicio_id: "cat-pm", nombre: "Press militar", force_rpe_required: true });
    montar("SIMPLE", ej({ force_rpe_required: true }), [pm]);
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(ui.getByTestId("rpe-obligatorio-error").textContent).toContain("Sentadilla");
    ui.unmount();

    // El alumno vuelve y abre Press militar sin intentar registrarlo todavía.
    useAthleteStore.setState({ ejercicioAbiertoId: "pm" });
    const ui2 = render(<EjercicioActivo />);
    expect(ui2.getByTestId("rpe-reg-pm")).toBeTruthy();
    expect(ui2.queryByTestId("rpe-obligatorio-error")).toBeNull();
    expect(ui2.getByTestId("rpe-reg-pm").getAttribute("aria-invalid")).toBeNull();

    // Al intentar registrar Press militar, el aviso aparece con su nombre.
    fireEvent.click(ui2.getByTestId("registrar-serie-btn"));
    expect(ui2.getByTestId("rpe-obligatorio-error").textContent).toContain("Press militar");
    expect(ui2.getByTestId("rpe-obligatorio-error").textContent).not.toContain("Sentadilla");
  });

  it("QA r1 · unilateral con el mismo peso: sin RPE obligatorio no registra ni guarda el par", () => {
    montar("SIMPLE", ej({ es_unilateral: true, force_rpe_required: true }));
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    const st = useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!;
    expect(st.completada).toBe(false);
    expect(st.peso_kg).toBe(80);
    expect(ui.getByTestId("rpe-obligatorio-error").textContent).toContain("RPE reg");
    expect(ui.queryByTestId("log-row-sq-1")).toBeNull();
  });

  it("QA r1 · unilateral con D/I separados: sin RPE obligatorio no registra y conserva los lados cargados", () => {
    montar("SIMPLE", ej({ es_unilateral: true, force_rpe_required: true }));
    const ui = render(<EjercicioActivo />);
    fireEvent.click(ui.getByTestId("uni-mode-split"));
    fireEvent.click(ui.getByRole("button", { name: "Sumar 2,5 kg izquierda" }));
    fireEvent.click(ui.getByRole("button", { name: "Restar una repetición izquierda" }));
    expect(ui.getByTestId("uni-side-I").textContent).toMatch(/\b7\s*reps/);

    fireEvent.click(ui.getByTestId("registrar-serie-btn"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.completada).toBe(false);
    expect(ui.getByTestId("rpe-obligatorio-error")).toBeTruthy();

    // Los lados siguen como los cargó el alumno: D/I activo, izquierda 82,5 kg × 7.
    expect(ui.getByTestId("uni-mode-split").getAttribute("aria-pressed")).toBe("true");
    expect(ui.getByLabelText("Peso izquierda en kilogramos").getAttribute("value")).toBe("82,5");
    expect(ui.getByTestId("uni-side-I").textContent).toMatch(/\b7\s*reps/);
    expect(useAthleteStore.getState().currentSession.ejercicios[0]!.series[0]!.peso_kg).toBe(80);
  });
});
