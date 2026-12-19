import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

// GOZS-1667 · OPT-15 PR-B: el árbol de rutinas se pide por plan al abrirlo, con caché por `updated_at`.
// Antes se bajaba el árbol de todos los planes al entrar a Rutinas (7,3 MB para un entrenador con 595).

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

const red = vi.hoisted(() => ({
  fetchArbolRutinas: vi.fn(),
}));

vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/services/alumnos-service")>();
  return { ...real, fetchArbolRutinas: red.fetchArbolRutinas };
});

import { useCoachStudioStore } from "@/store/use-coach-studio";
import { MAX_ARBOLES_PLAN } from "@/lib/arbol-de-plan";
import { RoutineBuilderModal } from "@/components/coach/routine-builder/routine-builder-modal";

const COACH = "00000000-0000-4000-8000-0000000c1667";
const OTRO = "00000000-0000-4000-8000-0000000c1668";
const PLAN_A = "50000000-0000-4000-8000-00000000000a";
const PLAN_B = "50000000-0000-4000-8000-00000000000b";
const EJ = "e0000000-0000-4000-8000-000000000001";

const plan = (id: string, updated_at: string, nombre = `Plan ${id.slice(-1)}`): PlanEntrenamiento => ({
  id,
  profesor_id: COACH,
  alumno_id: null,
  nombre,
  tipo: "PLANTILLA",
  estado: "ACTIVO",
  comentarios: null,
  fecha_inicio: "2026-12-01T00:00:00Z",
  fecha_fin: null,
  tags: [],
  created_at: "2026-12-01T00:00:00Z",
  updated_at,
} as PlanEntrenamiento);

const dia = (id: string, plan_id: string, orden: number, nombre = `Día ${orden}`) =>
  ({ id, plan_id, nombre, orden }) as DiaRutina;
const eer = (id: string, dia_id: string, orden: number) =>
  ({
    id,
    dia_id,
    ejercicio_id: EJ,
    orden,
    series: 4,
    repeticiones: "8-10",
    descanso_segundos: 90,
    rpe_objetivo: null,
    notas: null,
  }) as unknown as EjercicioEnRutina;

function arbolDe(planId: string, nombreDia = "Empuje") {
  const d = dia(`d-${planId.slice(-1)}`, planId, 1, nombreDia);
  return { dias: [d], ejerciciosEnRutina: [eer(`x-${planId.slice(-1)}`, d.id, 1)] };
}

function estadoBase(planes: PlanEntrenamiento[]) {
  useCoachStudioStore.setState({
    planes,
    dias: [],
    ejerciciosEnRutina: [],
    arbolesPlan: {},
    isLiveDatabase: true,
    planesPendientes: false,
    planesError: null,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
  });
}

beforeEach(() => {
  red.fetchArbolRutinas.mockReset();
  red.fetchArbolRutinas.mockImplementation(async (ids: string[]) => {
    const arboles = ids.map((id) => arbolDe(id));
    return {
      dias: arboles.flatMap((a) => a.dias),
      ejerciciosEnRutina: arboles.flatMap((a) => a.ejerciciosEnRutina),
    };
  });
});

describe("GOZS-1667 · árbol por plan con caché por updated_at (store)", () => {
  it("abrir un plan pide su árbol 1 vez con 1 id; reabrirlo con el mismo updated_at no pide nada", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z"), plan(PLAN_B, "2026-12-10T10:00:00Z")]);

    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(1);
    expect(red.fetchArbolRutinas).toHaveBeenCalledWith([PLAN_A]);
    expect(useCoachStudioStore.getState().dias.map((d) => d.plan_id)).toEqual([PLAN_A]);

    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(1);
  });

  it("dos aperturas simultáneas del mismo plan hacen un solo pedido", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z")]);
    const s = useCoachStudioStore.getState();
    await Promise.all([s.asegurarArbolDePlan(PLAN_A), s.asegurarArbolDePlan(PLAN_A)]);
    expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(1);
  });

  it("TRAMPA · rutina guardada desde otra pestaña: la lista trae otro updated_at y el árbol se vuelve a pedir", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z")]);
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(useCoachStudioStore.getState().dias.map((d) => d.nombre)).toEqual(["Empuje"]);

    // La recarga de la lista trae el plan con el updated_at que dejó el guardado (o quick_swap) de otra pestaña.
    useCoachStudioStore.setState({ planes: [plan(PLAN_A, "2026-12-10T11:00:00Z")] });
    red.fetchArbolRutinas.mockResolvedValueOnce(arbolDe(PLAN_A, "Tirón"));
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);

    expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(2);
    // El árbol viejo se reemplaza: no quedan los dos días.
    expect(useCoachStudioStore.getState().dias.map((d) => d.nombre)).toEqual(["Tirón"]);
  });

  it("abrir otro plan suma su árbol sin pisar el del primero", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z"), plan(PLAN_B, "2026-12-10T10:00:00Z")]);
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_B);
    const s = useCoachStudioStore.getState();
    expect(s.dias.map((d) => d.plan_id).sort()).toEqual([PLAN_A, PLAN_B]);
    expect(s.ejerciciosEnRutina).toHaveLength(2);
  });

  it("si la lectura falla queda en error y reintentar la vuelve a pedir", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z")]);
    red.fetchArbolRutinas.mockResolvedValueOnce(undefined);
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(useCoachStudioStore.getState().arbolesPlan[PLAN_A]?.estado).toBe("error");

    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(2);
    expect(useCoachStudioStore.getState().arbolesPlan[PLAN_A]?.estado).toBe("listo");
  });

  it("R-01: si cambia la cuenta mientras se pide, el árbol no entra al store de la otra cuenta", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z")]);
    let soltar: (v: unknown) => void = () => {};
    red.fetchArbolRutinas.mockImplementationOnce(() => new Promise((r) => (soltar = r)));
    const pedido = useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    await vi.waitFor(() => expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(1));
    useCoachStudioStore.setState({ currentUserId: OTRO, dias: [], ejerciciosEnRutina: [], arbolesPlan: {} });
    soltar(arbolDe(PLAN_A));
    await pedido;
    expect(useCoachStudioStore.getState().dias).toEqual([]);
  });

  it(`con más de ${MAX_ARBOLES_PLAN} planes abiertos se descarta el abierto hace más tiempo`, async () => {
    const ids = Array.from(
      { length: MAX_ARBOLES_PLAN + 1 },
      (_, i) => `50000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    estadoBase(ids.map((id) => plan(id, "2026-12-10T10:00:00Z")));
    red.fetchArbolRutinas.mockImplementation(async ([id]: [string]) => ({
      dias: [dia(`d-${id}`, id, 1)],
      ejerciciosEnRutina: [eer(`x-${id}`, `d-${id}`, 1)],
    }));
    for (const id of ids) await useCoachStudioStore.getState().asegurarArbolDePlan(id);

    const s = useCoachStudioStore.getState();
    expect(Object.keys(s.arbolesPlan)).toHaveLength(MAX_ARBOLES_PLAN);
    expect(s.arbolesPlan[ids[0]!]).toBeUndefined();
    expect(s.dias.some((d) => d.plan_id === ids[0])).toBe(false);
    expect(s.ejerciciosEnRutina.some((e) => e.dia_id === `d-${ids[0]}`)).toBe(false);
    expect(s.dias).toHaveLength(MAX_ARBOLES_PLAN);
  });

  it("aplicarRutinaGuardada deja el árbol devuelto como versión cargada: reabrir no pide nada", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z")]);
    const guardado = plan(PLAN_A, "2026-12-10T12:00:00Z");
    await useCoachStudioStore.getState().aplicarRutinaGuardada({
      plan: guardado,
      ...arbolDe(PLAN_A, "Piernas"),
      otrosPlanes: [],
    } as never);
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(red.fetchArbolRutinas).not.toHaveBeenCalled();
    const s = useCoachStudioStore.getState();
    expect(s.dias.map((d) => d.nombre)).toEqual(["Piernas"]);
    // La tarjeta cuenta desde el árbol que llegó con el guardado.
    expect(s.planes[0]).toMatchObject({ dias_count: 1, ejercicios_count: 1 });
  });

  it("sin base en vivo (demo) no pide nada: el árbol ya está en memoria", async () => {
    estadoBase([plan(PLAN_A, "2026-12-10T10:00:00Z")]);
    useCoachStudioStore.setState({ isLiveDatabase: false });
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_A);
    expect(red.fetchArbolRutinas).not.toHaveBeenCalled();
  });
});

describe("GOZS-1667 · el constructor espera el árbol del plan que abre", () => {
  const CATALOGO = [{ id: EJ, nombre: "Press banca", grupo_muscular: "Pecho" }] as unknown as Ejercicio[];

  function Constructor({ planInicial }: { planInicial: PlanEntrenamiento }) {
    const dias = useCoachStudioStore((s) => s.dias);
    const ejerciciosEnRutina = useCoachStudioStore((s) => s.ejerciciosEnRutina);
    return (
      <RoutineBuilderModal
        isOpen
        embedded
        onClose={() => {}}
        catalogoEjercicios={CATALOGO}
        planInicial={planInicial}
        nombresExistentes={[]}
        diasIniciales={dias}
        ejerciciosEnRutinaIniciales={ejerciciosEnRutina}
      />
    );
  }

  it("GIVEN un plan sin árbol cargado WHEN se abre THEN muestra la carga, pide 1 árbol y después el editor con sus días", async () => {
    const planA = plan(PLAN_A, "2026-12-10T10:00:00Z", "Fuerza Push");
    estadoBase([planA]);
    let soltar: (v: unknown) => void = () => {};
    red.fetchArbolRutinas.mockImplementationOnce(() => new Promise((r) => (soltar = r)));

    const view = render(<Constructor planInicial={planA} />);
    expect(view.getByTestId("routine-builder-cargando-arbol").textContent).toContain("Cargando la rutina");
    // Mientras tanto no hay editor: guardar acá borraría los días.
    expect(view.queryByTestId("routine-builder-view-switcher")).toBeNull();

    soltar(arbolDe(PLAN_A, "Empuje pesado"));
    await vi.waitFor(() => expect(view.queryByTestId("routine-builder-cargando-arbol")).toBeNull());
    expect(view.container.textContent).toContain("Empuje pesado");
    expect(red.fetchArbolRutinas).toHaveBeenCalledTimes(1);
    expect(red.fetchArbolRutinas).toHaveBeenCalledWith([PLAN_A]);
    view.unmount();
  });

  it("GIVEN la lectura falla WHEN se abre THEN muestra «Reintentar» y al tocarlo carga el editor", async () => {
    const planA = plan(PLAN_A, "2026-12-10T10:00:00Z", "Fuerza Push");
    estadoBase([planA]);
    red.fetchArbolRutinas.mockResolvedValueOnce(undefined);

    const view = render(<Constructor planInicial={planA} />);
    const boton = await vi.waitFor(() => view.getByTestId("routine-builder-reintentar-arbol"));
    fireEvent.click(boton);
    await vi.waitFor(() => expect(view.queryByTestId("routine-builder-cargando-arbol")).toBeNull());
    expect(view.container.textContent).toContain("Empuje");
    view.unmount();
  });
});
