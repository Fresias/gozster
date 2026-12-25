import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1577 (C2, C3, C4 y orden del historial, hallazgos de T08):
 * - la superserie lleva la misma etiqueta en el constructor y en la ficha, y la ficha sigue el orden del plan;
 * - el historial muestra los ejercicios en el orden del plan (Press → Remo);
 * - Inicio y el detalle del día de Athlete muestran la misma duración;
 * - Atrás con «Alta de alumno» abierto cierra solo el modal.
 */

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    from: vi.fn(),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
function hookConGetState<T extends { getState: () => unknown }>(store: T) {
  return Object.assign((sel?: (s: any) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
}
vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  return { ...mod, useAthleteStore: hookConGetState(mod.useAthleteStore) };
});
vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  return { ...mod, useOfflineQueueStore: hookConGetState(mod.useOfflineQueueStore) };
});
vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  return { ...mod, useChatStore: hookConGetState(mod.useChatStore) };
});
vi.mock("@/store/use-clases-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-clases-store")>();
  return { ...mod, useClasesStore: hookConGetState(mod.useClasesStore) };
});
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  return { ...mod, useCobrosStore: hookConGetState(mod.useCobrosStore) };
});

import { IslaRoutineWorkbench } from "@/components/coach/student-detail/islas/isla-routine-workbench";
import { RoutineBuilderModal } from "@/components/coach/routine-builder/routine-builder-modal";
import { InviteStudentModal } from "@/components/coach/invite-student-modal";
import { HistorialSesiones } from "@/components/athlete/historial-sesiones";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { HistoricalLoadEntry } from "@/types/historial";

const ALUMNO = "11111111-1111-4111-8111-111111111577";
const PLAN = "44444444-4444-4444-8444-444444441577";
const DIA = "22222222-2222-4222-8222-222222221577";
const PRESS = "66666666-6666-4666-8666-666666666601";
const REMO = "66666666-6666-4666-8666-666666666602";
const SENTADILLA = "66666666-6666-4666-8666-666666666603";

// Grupo 7 en la base (el número interno que la ficha mostraba como «G7»): es la 1.ª superserie del día.
// El array llega desordenado (Remo antes que Press), como puede llegar de la sincronización delta.
const EJERCICIOS_EN_RUTINA = [
  { id: "er-remo", dia_id: DIA, ejercicio_id: REMO, orden: 2, series: 3, repeticiones: "10", descanso_segundos: 90, es_superserie: true, grupo_superserie: 7 },
  { id: "er-press", dia_id: DIA, ejercicio_id: PRESS, orden: 1, series: 3, repeticiones: "8", descanso_segundos: 90, es_superserie: true, grupo_superserie: 7 },
] as any[];

const CATALOGO = [
  { id: PRESS, nombre: "Press banca", musculos_principales: ["Pecho"] },
  { id: REMO, nombre: "Remo con barra", musculos_principales: ["Espalda"] },
  { id: SENTADILLA, nombre: "Sentadilla", musculos_principales: ["Cuádriceps"] },
] as any[];

const DIAS = [{ id: DIA, plan_id: PLAN, orden: 1, nombre: "DÍA 1", created_at: "", updated_at: "" }] as any[];

describe("GOZS-1577 · C2: la superserie tiene la misma etiqueta y el mismo orden en el constructor y en la ficha", () => {
  it("GIVEN una superserie (grupo 7) WHEN se ve en el constructor y en la ficha THEN ambas dicen «Superserie A1» y la ficha va Press → Remo", () => {
    const ficha = renderToStaticMarkup(
      <IslaRoutineWorkbench
        rutinaActiva={{ id: PLAN, nombre: "Plan", estado: "ACTIVO" } as any}
        dias={DIAS}
        ejerciciosEnRutina={EJERCICIOS_EN_RUTINA}
        ejerciciosCatalogo={CATALOGO}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );
    expect(ficha).toContain("Superserie A1");
    expect(ficha).not.toContain("Superserie G7");
    expect(ficha.indexOf("Press banca")).toBeGreaterThan(-1);
    expect(ficha.indexOf("Press banca")).toBeLessThan(ficha.indexOf("Remo con barra"));

    const constructor = render(
      <RoutineBuilderModal
        isOpen
        onClose={() => {}}
        planInicial={{ id: PLAN, nombre: "Plan", estado: "ACTIVO" } as any}
        catalogoEjercicios={CATALOGO}
        diasIniciales={DIAS}
        ejerciciosEnRutinaIniciales={EJERCICIOS_EN_RUTINA}
      />,
    );
    expect(constructor.getAllByText("Superserie A1").length).toBeGreaterThan(0);
    expect(constructor.queryByText("Superserie A7")).toBeNull();
  });
});

const SESION_ID = "77777777-7777-4777-8777-777777771577";
function serie(id: string, ejercicio_id: string, ejercicioNombre: string, numero_serie: number) {
  return {
    id, sesion_id: SESION_ID, ejercicio_id, ejercicioNombre, numero_serie, peso_kg: 50, reps_hechas: 8,
    rpe_real: null, completada: true, set_type: "NORMAL", created_at: "", updated_at: "",
  } as any;
}

describe("GOZS-1577 · Orden del historial: respeta el orden del plan", () => {
  beforeEach(() => {
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  });

  it("GIVEN la superserie Press → Remo y series que llegan con Remo primero WHEN se abre la sesión THEN el historial muestra Press antes que Remo", () => {
    // Las dos tienen numero_serie 1: el orden de llegada (Remo primero) era el que veía el alumno.
    const entrada: HistoricalLoadEntry = {
      sesion: { id: SESION_ID, alumno_id: ALUMNO, dia_id: DIA, fecha: "2026-12-10T10:00:00-03:00", duracion_minutos: 40 } as any,
      series: [
        serie("s-remo-1", REMO, "Remo con barra", 1),
        serie("s-press-1", PRESS, "Press banca", 1),
        serie("s-remo-2", REMO, "Remo con barra", 2),
        serie("s-press-2", PRESS, "Press banca", 2),
      ],
    };
    useAthleteStore.setState({
      historialSesiones: [entrada],
      planAlumno: { alumnos: [{ id: ALUMNO }], planes: [], dias: DIAS, ejerciciosEnRutina: EJERCICIOS_EN_RUTINA, ejercicios: CATALOGO } as any,
    });
    const ui = render(<HistorialSesiones />);
    fireEvent.click(ui.getByTestId(`btn-expand-sesion-${SESION_ID}`));
    const html = ui.container.innerHTML;
    expect(html.indexOf("Press banca")).toBeGreaterThan(-1);
    expect(html.indexOf("Press banca")).toBeLessThan(html.indexOf("Remo con barra"));
  });
});

describe("GOZS-1577 · C3: la duración del día es la misma en Inicio y en el detalle", () => {
  // Sentadilla 3 × 90 s: (3·35 + 2·90 + 60) s ≈ 5,75 min → «~5 min». El detalle decía «~10 min».
  const plan: LiveSupabaseDataset = {
    alumnos: [{ id: ALUMNO, nombre_completo: "Alumno", rol: "ALUMNO", onboarding_completado: true } as any],
    planes: [{ id: PLAN, alumno_id: ALUMNO, nombre: "Plan", estado: "ACTIVO", tipo: "DE_ALUMNO", fecha_inicio: "2026-11-02" } as any],
    dias: DIAS,
    ejerciciosEnRutina: [
      { id: "er-sent", dia_id: DIA, ejercicio_id: SENTADILLA, orden: 1, series: 3, repeticiones: "8", descanso_segundos: 90, es_superserie: false } as any,
    ],
    ejercicios: CATALOGO,
  };
  const sesion: LiveWorkoutSession = {
    id: "88888888-8888-4888-8888-888888881577",
    nombre_rutina: "DÍA 1",
    fecha: "2026-12-16",
    studentId: ALUMNO,
    dia_id: DIA,
    molestias: [],
    ejercicios: [
      {
        id: "er-sent", ejercicio_id: SENTADILLA, nombre: "Sentadilla", musculos_principales: ["Cuádriceps"],
        descanso_segundos: 90, rpe_objetivo: 8, repeticiones_objetivo: "8",
        series: [1, 2, 3].map((n) => ({ numero_serie: n, peso_kg: 60, reps_hechas: 8, rpe_real: 8, completada: false, estimated1RM: 0 })),
      } as any,
    ],
  };

  beforeEach(() => {
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.setState({
      planAlumno: plan,
      onboardingCompletado: true,
      sesionesCompletadas: [],
      diaActivoId: DIA,
      ejercicioAbiertoId: null,
      sessionStartedAt: null,
      currentSession: structuredClone(sesion),
    });
  });

  it("GIVEN un día de rutina WHEN se ve en Inicio y en el detalle de Athlete THEN ambos dicen «~5 min»", () => {
    const inicio = renderToStaticMarkup(<InicioMisDias />);
    const detalle = renderToStaticMarkup(<RutinaDelDia />);
    expect(inicio).toContain("1 ejercicio · ~5 min");
    expect(detalle).toMatch(/1 ejercicio · ~(<!-- -->)?5(<!-- -->)? min/);
    expect(detalle).not.toMatch(/~(<!-- -->)?10(<!-- -->)? min/);
  });
});

/** Historial mínimo en memoria con la pestaña de Studio como entrada actual (vitest corre en "node"). */
function crearVentanaFalsa() {
  const pila: unknown[] = [{ __NA: true, ruta: "/studio/alumnos" }];
  let idx = 0;
  const listeners = new Set<() => void>();
  const history = {
    get state() {
      return pila[idx];
    },
    get length() {
      return pila.length;
    },
    pushState: vi.fn((state: unknown) => {
      pila.splice(idx + 1);
      pila.push(state);
      idx += 1;
    }),
    back: vi.fn(() => {
      if (idx === 0) return;
      idx -= 1;
      listeners.forEach((l) => l());
    }),
    go: vi.fn((delta: number) => {
      idx = Math.max(0, idx + delta);
      listeners.forEach((l) => l());
    }),
  };
  return {
    history,
    location: { origin: "http://localhost", pathname: "/studio/alumnos" },
    addEventListener: (tipo: string, l: () => void) => tipo === "popstate" && listeners.add(l),
    removeEventListener: (tipo: string, l: () => void) => tipo === "popstate" && listeners.delete(l),
  };
}

describe("GOZS-1577 · C4: Atrás con «Alta de alumno» abierto cierra solo el modal", () => {
  let ventana: ReturnType<typeof crearVentanaFalsa>;

  beforeEach(() => {
    vi.useFakeTimers();
    ventana = crearVentanaFalsa();
    vi.stubGlobal("window", ventana);
    useCobrosStore.setState({ planes: [], isLiveMode: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("GIVEN el modal de alta abierto con datos cargados WHEN el usuario toca Atrás THEN pregunta antes de perderlos; al descartar se cierra el modal y la pestaña no cambia", () => {
    const onClose = vi.fn();
    const ui = render(<InviteStudentModal isOpen onClose={onClose} onInvited={vi.fn(async () => {})} />);
    fireEvent.change(ui.getByTestId("alta-nombre"), { target: { value: "Juana Pérez" } });
    // Al abrir, el modal reserva una entrada de historial con la misma URL.
    expect(ventana.history.length).toBe(2);

    ventana.history.back(); // Atrás del navegador
    // El renderizador de pruebas no redibuja solo cuando el estado cambia fuera de `fireEvent`.
    ui.rerender(<InviteStudentModal isOpen onClose={onClose} onInvited={vi.fn(async () => {})} />);
    expect(onClose).not.toHaveBeenCalled();
    expect(ui.getByTestId("alta-descartar")).toBeTruthy();
    // La pregunta reserva su propia entrada: otro Atrás la cierra a ella, no a la página.
    expect(ventana.history.length).toBe(2);

    fireEvent.click(ui.getByTestId("alta-descartar-confirmar"));
    expect(onClose).toHaveBeenCalledTimes(1);

    ui.rerender(<InviteStudentModal isOpen={false} onClose={onClose} onInvited={vi.fn(async () => {})} />);
    vi.runAllTimers();
    // Cada entrada reservada (modal y pregunta) se consumió una sola vez: ni una de más, ni un Atrás «muerto».
    const consumidas =
      ventana.history.back.mock.calls.length - ventana.history.go.mock.calls.reduce((suma, [delta]) => suma + delta, 0);
    expect(consumidas).toBe(ventana.history.pushState.mock.calls.length);
    expect(ventana.history.state).toEqual({ __NA: true, ruta: "/studio/alumnos" });
  });

  it("GIVEN el modal cerrado con la X/Cancelar THEN descarta su entrada sin cambiar de pestaña", () => {
    const onClose = vi.fn();
    const ui = render(<InviteStudentModal isOpen onClose={onClose} onInvited={vi.fn(async () => {})} />);
    ui.rerender(<InviteStudentModal isOpen={false} onClose={onClose} onInvited={vi.fn(async () => {})} />);
    vi.runAllTimers();
    expect(ventana.history.back).toHaveBeenCalledTimes(1);
    expect(ventana.history.state).toEqual({ __NA: true, ruta: "/studio/alumnos" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
