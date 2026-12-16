import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1382: pendientes del dogfood v7.2 (C1 encabezado fijo sin señal, C2 registro con el día
// terminado, C3 error visible de reps, C5 Atrás cierra la hoja «Tengo una molestia»).

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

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
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useChatStore, DEFAULT_ATHLETE_SENDER } from "@/store/use-chat-store";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

type EjercicioConfig = LiveWorkoutSession["ejercicios"][number];

const DIA_ID = "33333333-3333-4333-8333-333333333333";

function serie(n: number, completada = false) {
  return { numero_serie: n, peso_kg: 40, reps_hechas: 10, rpe_real: null, completada, estimated1RM: 50 };
}

function ejercicio(id: string, nombre: string, extra: Partial<EjercicioConfig> = {}): EjercicioConfig {
  return {
    id,
    ejercicio_id: `cat-${id}`,
    nombre,
    musculos_principales: ["Piernas"],
    descanso_segundos: 90,
    rpe_objetivo: 8,
    repeticiones_objetivo: "8-10",
    series: [serie(1), serie(2)],
    ...extra,
  };
}

function montar(ejercicios: EjercicioConfig[], extra: Record<string, unknown> = {}) {
  const sesion: LiveWorkoutSession = {
    id: "11111111-1111-4111-8111-111111111111",
    nombre_rutina: "Lucía Fernández: DÍA 1",
    fecha: new Date().toISOString().slice(0, 10),
    studentId: "22222222-2222-4222-8222-222222222222",
    studentName: "Lucía Fernández",
    dia_id: DIA_ID,
    molestias: [],
    ejercicios,
  };
  useChatStore.getState().resetToDefaults();
  useChatStore.getState().markAsRead(DEFAULT_ATHLETE_SENDER.id);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: DIA_ID,
    ejercicioAbiertoId: null,
    sessionStartedAt: null,
    nivelVistaAlumno: "SIMPLE",
    vistaRecomendadaCoach: "SIMPLE",
    vistaElegidaPorAlumno: "SIMPLE",
    mostrarTimerDescanso: false,
    toastSesion: null,
    ultimaVez: {},
    sesionesCompletadas: [],
    currentSession: sesion,
    restTimer: {
      isActive: false,
      isPaused: false,
      secondsRemaining: 0,
      totalSeconds: 0,
      exerciseName: "",
      setNumber: 0,
    },
    ...extra,
  });
}

describe("GOZS-1382 · C2: Registro de la sesión con el día ya terminado hoy", () => {
  function abrirRegistro() {
    const ui = render(<RutinaDelDia />);
    fireEvent.click(ui.getByTestId("tab-registro-dia"));
    return ui;
  }

  it("GIVEN el día figura terminado hoy y la sesión en curso quedó vacía WHEN abre «Registro de la sesión» THEN no dice que no guardó nada y lleva al historial", () => {
    montar([ejercicio("ej-sq", "Sentadilla")], {
      sesionesCompletadas: [{ id: "ses-hecha", dia_id: DIA_ID, fecha: new Date().toISOString() }],
    });
    const ui = abrirRegistro();
    const registro = ui.getByTestId("registro-dia-container");
    expect(registro.textContent).toContain("Ya terminaste este día hoy");
    expect(registro.textContent).toContain("Tus series quedaron guardadas en tu historial.");
    expect(registro.textContent).not.toContain("Todavía no guardaste ninguna serie hoy");
    expect(ui.getByTestId("registro-dia-ver-historial").getAttribute("href")).toBe("/athlete/historial");
  });

  it("GIVEN el día se terminó otro día de la semana (no hoy) WHEN abre el registro vacío THEN conserva el mensaje de sesión sin series", () => {
    const ayer = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    montar([ejercicio("ej-sq", "Sentadilla")], {
      sesionesCompletadas: [{ id: "ses-vieja", dia_id: DIA_ID, fecha: ayer }],
    });
    const registro = abrirRegistro().getByTestId("registro-dia-container");
    expect(registro.textContent).toContain("Todavía no guardaste ninguna serie hoy");
    expect(registro.textContent).not.toContain("Ya terminaste este día hoy");
  });

  it("GIVEN otro día terminado hoy WHEN abre el registro vacío de este día THEN conserva el mensaje de sesión sin series", () => {
    montar([ejercicio("ej-sq", "Sentadilla")], {
      sesionesCompletadas: [{ id: "ses-otra", dia_id: "otro-dia", fecha: new Date().toISOString() }],
    });
    const registro = abrirRegistro().getByTestId("registro-dia-container");
    expect(registro.textContent).toContain("Todavía no guardaste ninguna serie hoy");
  });
});

describe("GOZS-1382 · C3: reps vacías en la superserie explican por qué «Registrar vuelta» está deshabilitado", () => {
  const ss = (id: string, nombre: string) =>
    ejercicio(id, nombre, { es_superserie: true, grupo_superserie: 1 });

  it("GIVEN reps vacías WHEN se mira la vuelta THEN hay un texto visible, el campo y el CTA lo referencian, y desaparece al corregir", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")], { ejercicioAbiertoId: "ss-a" });
    const ui = render(<EjercicioActivo />);
    expect(ui.queryByTestId("ss-campos-error")).toBeNull();

    const reps = ui.getByTestId("ss-reps-input-ss-b-U");
    fireEvent.focus(reps);
    fireEvent.change(reps, { target: { value: "" } });
    fireEvent.blur(reps);

    const error = ui.getByTestId("ss-campos-error");
    expect(error.textContent).toContain("Completá peso y reps (1 o más) en cada ejercicio para registrar la vuelta.");
    const id = error.getAttribute("id");
    expect(id).toBeTruthy();
    const campo = ui.getByTestId("ss-reps-input-ss-b-U");
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(campo.getAttribute("aria-describedby")).toBe(id);
    const cta = ui.getByTestId("registrar-serie-btn") as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
    expect(cta.getAttribute("aria-describedby")).toBe(id);

    fireEvent.change(ui.getByTestId("ss-reps-input-ss-b-U"), { target: { value: "8" } });
    fireEvent.blur(ui.getByTestId("ss-reps-input-ss-b-U"));
    expect(ui.queryByTestId("ss-campos-error")).toBeNull();
    expect(ui.getByTestId("ss-reps-input-ss-b-U").getAttribute("aria-describedby")).toBeNull();
    expect((ui.getByTestId("registrar-serie-btn") as HTMLButtonElement).disabled).toBe(false);
  });

  it("GIVEN peso borrado WHEN se mira la vuelta THEN el campo de peso queda inválido y referencia el mismo texto", () => {
    montar([ss("ss-a", "Press banca"), ss("ss-b", "Remo con barra")], { ejercicioAbiertoId: "ss-a" });
    const ui = render(<EjercicioActivo />);
    const peso = ui.getByTestId("ss-peso-input-ss-a-U");
    fireEvent.focus(peso);
    fireEvent.change(peso, { target: { value: "" } });

    const id = ui.getByTestId("ss-campos-error").getAttribute("id");
    const campo = ui.getByTestId("ss-peso-input-ss-a-U");
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(campo.getAttribute("aria-describedby")).toBe(id);
  });
});

describe("GOZS-1382 · C5: Atrás con la hoja «Tengo una molestia» abierta la cierra sin salir de la app", () => {
  let popstate: Set<() => void>;
  let pila: unknown[];
  let idx: number;

  beforeEach(() => {
    vi.useFakeTimers();
    popstate = new Set();
    pila = [{ __NA: true }];
    idx = 0;
    vi.stubGlobal("window", {
      history: {
        get state() {
          return pila[idx];
        },
        pushState: (s: unknown) => {
          pila.splice(idx + 1);
          pila.push(s);
          idx += 1;
        },
        back: () => {
          idx = Math.max(0, idx - 1);
          popstate.forEach((l) => l());
        },
        go: (d: number) => {
          idx = Math.max(0, idx + d);
          popstate.forEach((l) => l());
        },
      },
      addEventListener: (t: string, l: () => void) => t === "popstate" && popstate.add(l),
      removeEventListener: (t: string, l: () => void) => t === "popstate" && popstate.delete(l),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("GIVEN la hoja abierta WHEN el usuario pulsa Atrás THEN llama a onClose y queda en la entrada de /athlete", () => {
    const onClose = vi.fn();
    const ui = render(
      <PainReportModal isOpen onClose={onClose} exerciseName="Sentadilla" onSavePainReport={vi.fn()} />,
    );
    expect(pila).toHaveLength(2);

    (window as unknown as { history: { back: () => void } }).history.back();
    expect(onClose).toHaveBeenCalledTimes(1);

    ui.rerender(
      <PainReportModal isOpen={false} onClose={onClose} exerciseName="Sentadilla" onSavePainReport={vi.fn()} />,
    );
    vi.runAllTimers();
    expect(idx).toBe(0); // no retrocede de más: sigue en la app
    ui.unmount();
  });
});

describe("GOZS-1382 · C1: sin señal, el encabezado con la píldora queda fijo arriba", () => {
  it("la regla sin señal fija .a-ahead (sticky, top 0) por debajo de las hojas y con fondo", () => {
    const css = leerCssAthleteV7();
    const regla = css.match(/\.a-app:has\(\.a-net-btn\.a-sin\) \.a-ahead\s*\{([^}]*)\}/);
    expect(regla).not.toBeNull();
    const cuerpo = regla![1]!;
    expect(cuerpo).toMatch(/position:\s*sticky/);
    expect(cuerpo).toMatch(/top:\s*0/);
    expect(cuerpo).toMatch(/z-index:\s*10/); // las hojas (.a-sheet-wrap) usan 20
    expect(cuerpo).toMatch(/background:\s*var\(--a-bg\)/);
  });
});
