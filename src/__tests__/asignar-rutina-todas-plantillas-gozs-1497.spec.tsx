import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type {
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  Perfil,
  PlanEntrenamiento,
} from "@/types/database.types";

// GOZS-1497: «Asignar rutina» ofrece genéricas, mis plantillas y rutinas de otros alumnos (con
// filtros), y el constructor ofrece «Guardar también como plantilla» al crear la rutina de un alumno.

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  single: vi.fn(),
  guardarRutinaComoPlantilla: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }), insert: vi.fn() }),
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
  },
}));

vi.mock("@/services/rutinas-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/rutinas-service")>();
  return { ...actual, guardarRutinaComoPlantilla: mocks.guardarRutinaComoPlantilla };
});

import { AssignRoutinePreviewModal } from "@/components/coach/assign-routine-preview-modal";
import { RoutineBuilderModal } from "@/components/coach/routine-builder/routine-builder-modal";
import { RoutineBuilderWeeklyBoard } from "@/components/coach/routine-builder/routine-builder-weekly-board";
import {
  construirRutinasAsignables,
  filtrarRutinasAsignables,
  type RutinaAsignable,
} from "@/lib/rutinas-asignables";
import { PLANTILLA_ADAPTACION_ID } from "@/services/plantillas-genericas";

const COACH = "00000000-0000-4000-8000-000000149700";
const ANA = "00000000-0000-4000-8000-0000000149a1";
const JUAN = "00000000-0000-4000-8000-0000000149a2";
const PAZ = "00000000-0000-4000-8000-0000000149a3";
const AJENO = "00000000-0000-4000-8000-0000000149ff"; // alumno de otro coach (no está en `alumnos`)
const T = "2026-12-14T10:00:00Z";

const perfil = (id: string, nombre: string): Perfil =>
  ({
    id,
    email: null,
    nombre_completo: nombre,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: COACH,
    fecha_baja: null,
    created_at: T,
    updated_at: T,
  }) as Perfil;

const plan = (id: string, nombre: string, alumno_id: string | null, estado = "ACTIVO"): PlanEntrenamiento =>
  ({
    id,
    profesor_id: COACH,
    alumno_id,
    nombre,
    estado,
    comentarios: null,
    fecha_inicio: T,
    fecha_fin: null,
    tipo: alumno_id ? "DE_ALUMNO" : "PLANTILLA",
    etiqueta: null,
    plan_origen_id: null,
    created_at: T,
    updated_at: T,
  }) as PlanEntrenamiento;

const PLANES = [
  plan("p-mia", "Fuerza base", null),
  plan("p-mia-borrador", "Borrador sin terminar", null, "BORRADOR"),
  plan("p-juan", "Hipertrofia Juan", JUAN),
  plan("p-paz", "Glúteos Paz", PAZ),
  plan("p-ana", "Rutina actual de Ana", ANA),
  plan("p-ajeno", "Rutina de un alumno ajeno", AJENO),
];
const DIAS = [{ id: "d-juan", plan_id: "p-juan", nombre: "Día 1: Empuje", orden: 1 } as DiaRutina];
const EER = [
  {
    id: "e1",
    dia_id: "d-juan",
    ejercicio_id: "ej-press",
    orden: 1,
    series: 4,
    repeticiones: "8",
    descanso_segundos: 90,
    rpe_objetivo: "7-8-9-10",
    notas: null,
  } as unknown as EjercicioEnRutina,
];
const EJERCICIOS = [{ id: "ej-press", nombre: "Press banca" } as Ejercicio];
const ALUMNOS = [perfil(ANA, "Ana Pérez"), perfil(JUAN, "Juan Gómez"), perfil(PAZ, "Paz Ríos")];

const rutinasParaAna = () =>
  construirRutinasAsignables(
    { planes: PLANES, dias: DIAS, ejerciciosEnRutina: EER, ejercicios: EJERCICIOS, alumnos: ALUMNOS },
    ANA,
  );

describe("GOZS-1497 · qué se ofrece al asignar", () => {
  it("mis plantillas y las rutinas de OTROS alumnos míos; no la de Ana, ni borradores, ni alumnos ajenos", () => {
    const rutinas = rutinasParaAna();
    expect(rutinas.map((r) => [r.id, r.origen, r.alumnoNombre ?? null])).toEqual([
      ["p-mia", "mia", null],
      ["p-juan", "alumno", "Juan Gómez"],
      ["p-paz", "alumno", "Paz Ríos"],
    ]);
  });

  it("arma el preview con días y ejercicios reales del plan", () => {
    const juan = rutinasParaAna().find((r) => r.id === "p-juan")!;
    expect(juan.categoria).toBe("Rutina de Juan Gómez");
    expect(juan.dias).toEqual([
      {
        id: "d-juan",
        nombre: "Día 1: Empuje",
        orden: 1,
        ejercicios: [
          { nombre: "Press banca", orden: 1, series: 4, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: "7-8-9-10", notas: null },
        ],
      },
    ]);
  });

  it("filtra por origen, por alumno y por nombre (sin distinguir tildes ni mayúsculas)", () => {
    const todas: RutinaAsignable[] = [
      { id: PLANTILLA_ADAPTACION_ID, nombre: "Adaptación", descripcion: "", comentarios: "", categoria: "", dias: [], origen: "generica" },
      ...rutinasParaAna(),
    ];
    const ids = (f: Parameters<typeof filtrarRutinasAsignables>[1]) => filtrarRutinasAsignables(todas, f).map((r) => r.id);
    expect(ids({ busqueda: "", origen: "todas", alumnoId: "" })).toEqual([PLANTILLA_ADAPTACION_ID, "p-mia", "p-juan", "p-paz"]);
    expect(ids({ busqueda: "", origen: "generica", alumnoId: "" })).toEqual([PLANTILLA_ADAPTACION_ID]);
    expect(ids({ busqueda: "", origen: "mia", alumnoId: "" })).toEqual(["p-mia"]);
    expect(ids({ busqueda: "", origen: "alumno", alumnoId: "" })).toEqual(["p-juan", "p-paz"]);
    expect(ids({ busqueda: "", origen: "alumno", alumnoId: PAZ })).toEqual(["p-paz"]);
    expect(ids({ busqueda: "GLUTEOS", origen: "todas", alumnoId: "" })).toEqual(["p-paz"]);
    expect(ids({ busqueda: "nada así", origen: "todas", alumnoId: "" })).toEqual([]);
  });
});

describe("GOZS-1497 · modal «Asignar rutina»", () => {
  const props = () => ({
    isOpen: true,
    onClose: vi.fn(),
    alumno: ALUMNOS[0]!,
    onConfirmAssign: vi.fn().mockResolvedValue(undefined),
    idsDisponibles: [PLANTILLA_ADAPTACION_ID],
    rutinas: rutinasParaAna(),
  });

  it("GIVEN plantillas propias y rutinas de otros alumnos WHEN abro «Asignar rutina» THEN veo todas, con filtros y ayuda", () => {
    const html = renderToStaticMarkup(createElement(AssignRoutinePreviewModal, props()));
    for (const id of [PLANTILLA_ADAPTACION_ID, "p-mia", "p-juan", "p-paz"]) {
      expect(html).toContain(`data-testid="opcion-plantilla-${id}"`);
    }
    expect(html).not.toContain('data-testid="opcion-plantilla-p-ana"');
    expect(html).not.toContain('data-testid="opcion-plantilla-p-ajeno"');
    expect(html).toContain("Rutinas para asignar (4)");
    expect(html).toContain('data-testid="buscar-rutina-asignable"');
    expect(html).toContain('data-testid="filtro-origen-rutina"');
    expect(html).toContain('data-testid="filtro-alumno-rutina"');
    expect(html).toContain("Rutina de Juan Gómez");
    expect(html).toContain("Mi plantilla");
    expect(html).toMatch(/plantilla<\/strong> es una rutina base sin alumno/);
    expect(html).toContain("recibe una copia propia: editarla no cambia el original");
  });

  it("filtrar por alumno deja solo sus rutinas y asigna la elegida (clonada por la RPC) a Ana", async () => {
    const p = props();
    const { getByTestId, queryByTestId } = render(<AssignRoutinePreviewModal {...p} />);
    fireEvent.change(getByTestId("filtro-alumno-rutina"), { target: { value: JUAN } });
    expect(queryByTestId(`opcion-plantilla-${PLANTILLA_ADAPTACION_ID}`)).toBeNull();
    expect(queryByTestId("opcion-plantilla-p-mia")).toBeNull();
    expect(queryByTestId("opcion-plantilla-p-paz")).toBeNull();
    expect(getByTestId("preview-rutina-generica").textContent).toContain("Press banca");

    fireEvent.click(getByTestId("btn-continuar-confirmacion"));
    expect(getByTestId("seccion-confirmacion-asignacion").textContent).toContain("una copia de «Hipertrofia Juan»");
    fireEvent.click(getByTestId("btn-confirmar-asignacion"));
    await vi.waitFor(() => expect(p.onConfirmAssign).toHaveBeenCalledWith(ANA, "p-juan"));
  });

  it("«Crear rutina nueva» abre el constructor para ese alumno (punto de entrada de la casilla)", () => {
    const onCrearNueva = vi.fn();
    const { getByTestId } = render(<AssignRoutinePreviewModal {...props()} onCrearNueva={onCrearNueva} />);
    fireEvent.click(getByTestId("btn-crear-rutina-nueva"));
    expect(onCrearNueva).toHaveBeenCalledWith(ALUMNOS[0]);
    // Sin quien abra el constructor (p. ej. Métricas) el botón no aparece
    expect(renderToStaticMarkup(createElement(AssignRoutinePreviewModal, props()))).not.toContain("btn-crear-rutina-nueva");
  });

  it("una búsqueda sin coincidencias lo dice y no deja continuar", () => {
    const { getByTestId, queryByTestId } = render(<AssignRoutinePreviewModal {...props()} />);
    fireEvent.change(getByTestId("buscar-rutina-asignable"), { target: { value: "zzz" } });
    expect(getByTestId("rutinas-asignables-sin-resultados")).toBeTruthy();
    expect(queryByTestId("preview-rutina-generica")).toBeNull();
    expect(getByTestId("btn-continuar-confirmacion").hasAttribute("disabled")).toBe(true);
  });
});

describe("GOZS-1497 · constructor: «Guardar también como plantilla»", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // OPT-07: un solo pedido (`guardar_rutina_con_arbol`); la plantilla, si se pidió, vuelve en la respuesta.
    mocks.rpc.mockImplementation(async (_fn: string, args: { p_plantilla?: { nombre: string } }) => ({
      data: {
        plan: plan("plan-ana-nuevo", "Fuerza Ana", ANA),
        dias: [],
        ejercicios_en_rutina: [],
        otros_planes: [],
        ...(args.p_plantilla
          ? { plantilla: { plan: plan("plantilla-nueva", args.p_plantilla.nombre, null), dias: [], ejercicios_en_rutina: [] } }
          : {}),
      },
      error: null,
    }));
  });

  const abrir = (extra: Partial<React.ComponentProps<typeof RoutineBuilderModal>> = {}) =>
    render(
      <RoutineBuilderModal
        isOpen
        onClose={vi.fn()}
        alumnoId={ANA}
        alumnoNombre="Ana Pérez"
        catalogoEjercicios={[]}
        nombresExistentes={["Fuerza Ana"]}
        {...extra}
      />,
    );

  it("GIVEN rutina nueva para Ana con la casilla marcada WHEN guardo THEN queda la de Ana y, aparte, un clon en Plantillas", async () => {
    const onRoutineSaved = vi.fn();
    const { getByTestId, container } = abrir({ onRoutineSaved });
    fireEvent.change(getByTestId("plan-name-input"), { target: { value: "Fuerza Ana" } });
    fireEvent.change(getByTestId("save-routine-also-template-checkbox"), { target: { value: "on", checked: true } });
    fireEvent.click(getByTestId("save-routine-to-supabase-btn"));

    await vi.waitFor(() => expect(container.textContent).toContain("son independientes"));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.single).not.toHaveBeenCalled();
    const [fn, args] = mocks.rpc.mock.calls[0]!;
    expect(fn).toBe("guardar_rutina_con_arbol");
    expect(args.p_payload).toMatchObject({ nombre: "Fuerza Ana", alumno_id: ANA });
    expect(args.p_payload).not.toHaveProperty("como_plantilla");
    // La plantilla se clona en el servidor desde el plan de Ana ya guardado: es otra fila (otro id)
    expect(args.p_plantilla).toEqual({ nombre: "Fuerza Ana (copia)", estado: "ACTIVO" });
    expect(onRoutineSaved).toHaveBeenCalledTimes(2);
    expect(onRoutineSaved.mock.calls.map((c) => c[0].plan.id)).toEqual(["plan-ana-nuevo", "plantilla-nueva"]);
    expect(container.textContent).toContain("“Fuerza Ana (copia)” en Plantillas");
  });

  it("sin marcar la casilla no crea plantilla", async () => {
    const { getByTestId, container } = abrir();
    fireEvent.change(getByTestId("plan-name-input"), { target: { value: "Fuerza Ana" } });
    fireEvent.click(getByTestId("save-routine-to-supabase-btn"));
    await vi.waitFor(() => expect(container.textContent).toContain("¡Rutina guardada con éxito!"));
    expect(mocks.rpc.mock.calls[0]![1]).not.toHaveProperty("p_plantilla");
  });

  it("si la copia falla, avisa que la rutina de Ana sí se guardó", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        plan: plan("plan-ana-nuevo", "Fuerza Ana", ANA),
        dias: [],
        ejercicios_en_rutina: [],
        otros_planes: [],
        plantilla: null,
        plantilla_error: { code: "GZ010", message: "La rutina necesita un nombre" },
      },
      error: null,
    });
    const { getByTestId } = abrir();
    fireEvent.change(getByTestId("plan-name-input"), { target: { value: "Fuerza Ana" } });
    fireEvent.change(getByTestId("save-routine-also-template-checkbox"), { target: { value: "on", checked: true } });
    fireEvent.click(getByTestId("save-routine-to-supabase-btn"));
    await vi.waitFor(() =>
      expect(getByTestId("save-routine-error").textContent).toContain("La rutina de Ana Pérez se guardó, pero no pudimos crear la plantilla"),
    );
  });

  it("no se ofrece al editar una rutina existente ni en plantillas", () => {
    const editar = renderToStaticMarkup(
      createElement(RoutineBuilderModal, {
        isOpen: true,
        onClose: vi.fn(),
        alumnoId: ANA,
        planInicial: plan("p-ana", "Rutina actual de Ana", ANA),
        catalogoEjercicios: [],
      }),
    );
    expect(editar).not.toContain("save-routine-also-template-checkbox");
    const plantilla = renderToStaticMarkup(
      createElement(RoutineBuilderModal, { isOpen: true, onClose: vi.fn(), catalogoEjercicios: [] }),
    );
    expect(plantilla).not.toContain("save-routine-also-template-checkbox");
  });
});

describe("GOZS-1497 · tablero semanal: «Guardar también como plantilla»", () => {
  const base = { isOpen: true, catalogoEjercicios: [], alumnoId: ANA, alumnoNombre: "Ana Pérez", planInicial: null };

  it("la casilla del tablero escribe en el mismo estado que la vista por pasos", () => {
    const onTambienPlantillaChange = vi.fn();
    const { getByTestId } = render(
      <RoutineBuilderWeeklyBoard {...base} tambienPlantilla={false} onTambienPlantillaChange={onTambienPlantillaChange} />,
    );
    fireEvent.change(getByTestId("board-save-also-template-checkbox"), { target: { value: "on", checked: true } });
    expect(onTambienPlantillaChange).toHaveBeenCalledWith(true);
  });

  it("sin la prop (editar una rutina o plantilla) no se muestra; tras guardar avisa las dos entidades", () => {
    expect(renderToStaticMarkup(createElement(RoutineBuilderWeeklyBoard, base))).not.toContain("board-save-also-template-checkbox");
    const html = renderToStaticMarkup(
      createElement(RoutineBuilderWeeklyBoard, { ...base, days: [], saveSuccess: true, copiaPlantilla: "Fuerza Ana (copia)" }),
    );
    expect(html).toContain("También quedó la plantilla “Fuerza Ana (copia)” en Plantillas: son independientes.");
  });
});
