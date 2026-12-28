import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

// Al guardar cambia `updated_at` y el árbol en memoria deja de coincidir con la versión de la lista. El
// constructor abierto no se puede desmontar por eso: perdía el aviso, el candado y el error de la plantilla.

vi.mock("@/lib/supabase/client", () => ({ supabase: { from: () => ({ insert: async () => ({}) }) } }));

const red = vi.hoisted(() => ({ fetchArbolRutinas: vi.fn(), guardarRutinaConArbol: vi.fn() }));

vi.mock("@/services/alumnos-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/alumnos-service")>()),
  fetchArbolRutinas: red.fetchArbolRutinas,
}));
vi.mock("@/services/rutinas-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/rutinas-service")>()),
  guardarRutinaConArbol: red.guardarRutinaConArbol,
}));
vi.mock("@/lib/studio-hidratacion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/studio-hidratacion")>()),
  useCatalogoBajoDemanda: () => {},
}));

import { useCoachStudioStore } from "@/store/use-coach-studio";
import { RoutineBuilderModal } from "@/components/coach/routine-builder/routine-builder-modal";

const COACH = "00000000-0000-4000-8000-0000000c1667";
const ALUMNA = "00000000-0000-4000-8000-0000000000a1";
const PLAN = "50000000-0000-4000-8000-00000000000a";
const EJ = "e0000000-0000-4000-8000-000000000001";
const V1 = "2026-12-10T10:00:00Z";
const V2 = "2026-12-10T11:00:00Z";
const CATALOGO = [{ id: EJ, nombre: "Press banca", musculos_principales: ["Pecho"] }] as unknown as Ejercicio[];

const plan = (updated_at: string, extra: Partial<PlanEntrenamiento> = {}) =>
  ({
    id: PLAN, profesor_id: COACH, alumno_id: null, nombre: "Fuerza Push", tipo: "PLANTILLA", estado: "ACTIVO",
    comentarios: null, fecha_inicio: V1, fecha_fin: null, tags: [], created_at: V1, updated_at, ...extra,
  }) as PlanEntrenamiento;

const arbol = (nombreDia = "Empuje", planId = PLAN) => ({
  dias: [{ id: `d-${planId}`, plan_id: planId, nombre: nombreDia, orden: 1 } as DiaRutina],
  ejerciciosEnRutina: [
    {
      id: `x-${planId}`, dia_id: `d-${planId}`, ejercicio_id: EJ, orden: 1, series: 4, repeticiones: "10",
      descanso_segundos: 90, rpe_objetivo: null, notas: null,
    } as unknown as EjercicioEnRutina,
  ],
});

/** Lista, días y árbol desde el store. Al guardar, la caché queda con la versión vieja: el caso que desmontaba. */
function Constructor({ inicial, onClose = () => {}, alumnoId, catalogo = CATALOGO }: {
  inicial: PlanEntrenamiento | null;
  onClose?: () => void;
  alumnoId?: string;
  catalogo?: Ejercicio[];
}) {
  const dias = useCoachStudioStore((s) => s.dias);
  const ejerciciosEnRutina = useCoachStudioStore((s) => s.ejerciciosEnRutina);
  return (
    <RoutineBuilderModal
      isOpen
      embedded
      onClose={onClose}
      catalogoEjercicios={catalogo}
      planInicial={inicial}
      alumnoId={alumnoId}
      alumnoNombre={alumnoId ? "Alumna Sintética" : undefined}
      nombresExistentes={[]}
      diasIniciales={dias}
      ejerciciosEnRutinaIniciales={ejerciciosEnRutina}
      onRoutineSaved={(g) =>
        useCoachStudioStore.setState((s) => ({
          planes: [g.plan, ...s.planes.filter((p) => p.id !== g.plan.id)],
          dias: g.dias,
          ejerciciosEnRutina: g.ejerciciosEnRutina,
        }))
      }
    />
  );
}

function abrirConArbol() {
  useCoachStudioStore.setState({
    planes: [plan(V1)],
    ...arbol(),
    arbolesPlan: { [PLAN]: { version: V1, estado: "listo" } },
    isLiveDatabase: true,
    planesPendientes: false,
    planesError: null,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  red.fetchArbolRutinas.mockReset().mockImplementation(() => new Promise(() => {}));
  red.guardarRutinaConArbol.mockReset().mockResolvedValue({ plan: plan(V2), ...arbol(), otrosPlanes: [], plantilla: null });
  abrirConArbol();
});
afterEach(() => {
  vi.useRealTimers();
});

const tocarGuardar = (v: ReturnType<typeof render>) =>
  act(async () => {
    fireEvent.click(v.getByTestId("save-routine-to-supabase-btn"));
    await vi.advanceTimersByTimeAsync(0);
  });

describe("El constructor abierto no se desmonta por su propio guardado", () => {
  it("GIVEN un plan abierto WHEN se guarda THEN se ve «guardada», no se vuelve a guardar y se cierra solo", async () => {
    const onClose = vi.fn();
    const v = render(<Constructor inicial={plan(V1)} onClose={onClose} />);
    await tocarGuardar(v);

    expect(v.queryByTestId("routine-builder-cargando-arbol")).toBeNull();
    expect(v.getByTestId("save-routine-success").textContent).toContain("guardada");
    await tocarGuardar(v);
    expect(red.guardarRutinaConArbol).toHaveBeenCalledTimes(1);

    expect(onClose).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(onClose).toHaveBeenCalledTimes(1);
    v.unmount();
  });

  it("GIVEN la copia como plantilla falla y la pantalla pasa a la rutina recién creada THEN el error sigue y «Cancelar» no habla de cambios sin guardar", async () => {
    red.guardarRutinaConArbol.mockResolvedValue({
      plan: plan(V2, { alumno_id: ALUMNA, tipo: "DE_ALUMNO" }), ...arbol(), otrosPlanes: [], plantilla: null, plantillaError: "x",
    });
    useCoachStudioStore.setState({ planes: [], dias: [], ejerciciosEnRutina: [], arbolesPlan: {} });
    const onClose = vi.fn();
    // Como en la ficha: el plan activo del alumno sale de la lista y aparece al guardar.
    function Ficha() {
      const activo = useCoachStudioStore((s) => s.planes[0] ?? null);
      return <Constructor inicial={activo} alumnoId={ALUMNA} onClose={onClose} />;
    }
    const v = render(<Ficha />);
    fireEvent.change(v.getByTestId("plan-name-input"), { target: { value: "Fuerza Push" } });
    fireEvent.change(v.getByTestId("save-routine-also-template-checkbox"), { target: { value: "on", checked: true } });
    await tocarGuardar(v);

    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(v.getByTestId("save-routine-error").textContent).toContain("no pudimos crear la plantilla");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(v.getByText("Cancelar"));
    expect(onClose).toHaveBeenCalledTimes(1);
    v.unmount();
  });

  it("OPT-15 · GIVEN la rutina cambió en otra pestaña WHEN el árbol se vacía o llega de nuevo THEN no se pierden los días ni lo escrito", async () => {
    const v = render(<Constructor inicial={plan(V1)} />);
    fireEvent.change(v.getByTestId("plan-name-input"), { target: { value: "Nombre a medio escribir" } });
    // Un sync vacía el árbol: el editor no se recarga con «sin días».
    act(() => useCoachStudioStore.setState({ planes: [plan(V2)], dias: [], ejerciciosEnRutina: [], arbolesPlan: {} }));
    expect(v.container.textContent).toContain("Press banca");
    act(() => useCoachStudioStore.setState({ ...arbol("Tirón"), arbolesPlan: { [PLAN]: { version: V2, estado: "listo" } } }));
    expect((v.getByTestId("plan-name-input") as HTMLInputElement).value).toBe("Nombre a medio escribir");

    // Y al guardar viaja la versión que leyó: el servidor detecta el conflicto en vez de pisar la otra pestaña.
    await tocarGuardar(v);
    const payload = red.guardarRutinaConArbol.mock.calls[0]![0];
    expect(payload.dias[0].ejercicios).toHaveLength(1);
    expect(JSON.stringify(payload)).toContain(V1);
    expect(JSON.stringify(payload)).not.toContain(V2);
    v.unmount();
  });

  it("GIVEN el coach ya escribió WHEN llega tarde el catálogo THEN aparecen los nombres y no se pierde lo escrito", () => {
    const v = render(<Constructor inicial={plan(V1)} catalogo={[]} />);
    fireEvent.change(v.getByTestId("plan-name-input"), { target: { value: "Nombre a medio escribir" } });
    v.rerender(<Constructor inicial={plan(V1)} />);
    expect(v.container.textContent).toContain("Press banca");
    expect((v.getByTestId("plan-name-input") as HTMLInputElement).value).toBe("Nombre a medio escribir");
    v.unmount();
  });

  it("OPT-15 · GIVEN el árbol se vació sin cambios escritos THEN tampoco queda un editor sin días", async () => {
    const v = render(<Constructor inicial={plan(V1)} />);
    act(() => useCoachStudioStore.setState({ planes: [plan(V2)], dias: [], ejerciciosEnRutina: [], arbolesPlan: {} }));
    await tocarGuardar(v);
    expect(red.guardarRutinaConArbol.mock.calls[0]![0].dias[0].ejercicios).toHaveLength(1);
    v.unmount();
  });

  it("OPT-15 · GIVEN otro plan sin árbol en el mismo constructor THEN espera su árbol antes de mostrar el editor", () => {
    const v = render(<Constructor inicial={plan(V1)} />);
    v.rerender(<Constructor inicial={plan(V1, { id: "50000000-0000-4000-8000-00000000000b", nombre: "Otro" })} />);
    expect(v.getByTestId("routine-builder-cargando-arbol")).toBeTruthy();
    expect(v.queryByTestId("save-routine-to-supabase-btn")).toBeNull();
    v.unmount();
  });
});
