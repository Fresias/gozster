import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";

// GOZS-1524: «Asignar rutina» filtra también por etiqueta/enfoque (`planes_entrenamiento.tags`),
// combinable con «Origen» y «Alumno». Una rutina sin etiqueta solo aparece sin filtro de etiqueta.

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(),
    from: () => ({ select: () => ({ eq: () => ({ single: vi.fn() }) }), insert: vi.fn() }),
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
  },
}));

import { AssignRoutinePreviewModal } from "@/components/coach/assign-routine-preview-modal";
import {
  construirRutinasAsignables,
  etiquetasDeRutinas,
  filtrarRutinasAsignables,
  type FiltrosRutinasAsignables,
  type RutinaAsignable,
} from "@/lib/rutinas-asignables";
import { PLANTILLA_ADAPTACION_ID } from "@/services/plantillas-genericas";

const COACH = "00000000-0000-4000-8000-000000152400";
const ANA = "00000000-0000-4000-8000-0000000152a1";
const JUAN = "00000000-0000-4000-8000-0000000152a2";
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

const plan = (id: string, nombre: string, alumno_id: string | null, tags: string[]): PlanEntrenamiento =>
  ({
    id,
    profesor_id: COACH,
    alumno_id,
    nombre,
    estado: "ACTIVO",
    comentarios: null,
    fecha_inicio: T,
    fecha_fin: null,
    tipo: alumno_id ? "DE_ALUMNO" : "PLANTILLA",
    etiqueta: null,
    plan_origen_id: null,
    tags,
    created_at: T,
    updated_at: T,
  }) as PlanEntrenamiento;

const PLANES = [
  plan("p-mia-fuerza", "Fuerza base", null, ["Fuerza"]),
  plan("p-mia-rehab", "Rodilla post-op", null, ["Rehabilitación"]),
  plan("p-juan-rehab", "Hombro Juan", JUAN, ["Rehabilitación", "Peso Corporal"]),
  plan("p-juan-fuerza", "Fuerza Juan", JUAN, ["Fuerza"]),
  plan("p-mia-sin", "Sin etiqueta", null, []),
];
const ALUMNOS = [perfil(ANA, "Ana Pérez"), perfil(JUAN, "Juan Gómez")];

const rutinasParaAna = () =>
  construirRutinasAsignables({ planes: PLANES, dias: [], ejerciciosEnRutina: [], ejercicios: [], alumnos: ALUMNOS }, ANA);

const GENERICA: RutinaAsignable = {
  id: PLANTILLA_ADAPTACION_ID,
  nombre: "Adaptación",
  descripcion: "",
  comentarios: "",
  categoria: "",
  dias: [],
  origen: "generica",
};

const ids = (f: Partial<FiltrosRutinasAsignables>) =>
  filtrarRutinasAsignables([GENERICA, ...rutinasParaAna()], { busqueda: "", origen: "todas", alumnoId: "", ...f })
    .map((r) => r.id)
    .sort();

describe("GOZS-1524 · filtro por etiqueta en lib/rutinas-asignables", () => {
  it("lleva las etiquetas del plan a la rutina asignable", () => {
    const juan = rutinasParaAna().find((r) => r.id === "p-juan-rehab")!;
    expect(juan.tags).toEqual(["Rehabilitación", "Peso Corporal"]);
  });

  it("GIVEN rutinas «Fuerza» y «Rehabilitación» WHEN filtro «Rehabilitación» THEN veo solo esas", () => {
    expect(ids({ etiqueta: "Rehabilitación" })).toEqual(["p-juan-rehab", "p-mia-rehab"]);
    expect(ids({ etiqueta: "Fuerza" })).toEqual(["p-juan-fuerza", "p-mia-fuerza"]);
  });

  it("GIVEN «Origen: de alumno» + «Rehabilitación» THEN se aplican los dos filtros", () => {
    expect(ids({ origen: "alumno", etiqueta: "Rehabilitación" })).toEqual(["p-juan-rehab"]);
    expect(ids({ origen: "mia", etiqueta: "Rehabilitación" })).toEqual(["p-mia-rehab"]);
    expect(ids({ alumnoId: JUAN, etiqueta: "Fuerza" })).toEqual(["p-juan-fuerza"]);
  });

  it("trampa: una rutina sin etiqueta aparece sin filtro y desaparece (sin romper) al filtrar", () => {
    const sinFiltro = ids({ etiqueta: "" });
    expect(sinFiltro).toContain("p-mia-sin");
    expect(sinFiltro).toContain(PLANTILLA_ADAPTACION_ID); // genérica sin `tags`
    expect(ids({})).toEqual(sinFiltro); // filtro ausente = todas
    expect(ids({ etiqueta: "Fuerza" })).not.toContain("p-mia-sin");
    expect(ids({ etiqueta: "Fuerza" })).not.toContain(PLANTILLA_ADAPTACION_ID);
  });

  it("las opciones del filtro son las etiquetas que existen en las rutinas visibles, sin repetir", () => {
    expect(etiquetasDeRutinas([GENERICA, ...rutinasParaAna()])).toEqual(["Fuerza", "Peso Corporal", "Rehabilitación"]);
    expect(etiquetasDeRutinas([GENERICA])).toEqual([]);
  });
});

describe("GOZS-1524 · modal «Asignar rutina» con filtro de enfoque", () => {
  const props = () => ({
    isOpen: true,
    onClose: vi.fn(),
    alumno: ALUMNOS[0]!,
    onConfirmAssign: vi.fn().mockResolvedValue(undefined),
    idsDisponibles: [PLANTILLA_ADAPTACION_ID],
    rutinas: rutinasParaAna(),
  });
  const TODAS = [PLANTILLA_ADAPTACION_ID, ...PLANES.map((p) => p.id)];
  const visibles = (q: (id: string) => HTMLElement | null) =>
    TODAS.filter((id) => q(`opcion-plantilla-${id}`) !== null).sort();

  it("ofrece las etiquetas existentes junto a Origen y Alumno, y filtrar «Rehabilitación» + «De alumnos» deja solo la de Juan", () => {
    const { getByTestId, queryByTestId } = render(<AssignRoutinePreviewModal {...props()} />);
    const select = getByTestId("filtro-etiqueta-rutina") as HTMLSelectElement;
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Todos", "Fuerza", "Peso Corporal", "Rehabilitación"]);
    expect(visibles(queryByTestId)).toContain("p-mia-sin");

    fireEvent.change(select, { target: { value: "Rehabilitación" } });
    expect(visibles(queryByTestId)).toEqual(["p-juan-rehab", "p-mia-rehab"]);

    fireEvent.change(getByTestId("filtro-origen-rutina"), { target: { value: "alumno" } });
    expect(visibles(queryByTestId)).toEqual(["p-juan-rehab"]);
    expect(getByTestId("filtros-rutinas-asignables").textContent).toContain("Enfoque");
  });

  it("sin rutinas etiquetadas no muestra el filtro de enfoque", () => {
    const { queryByTestId } = render(<AssignRoutinePreviewModal {...props()} rutinas={[]} />);
    expect(queryByTestId("filtro-etiqueta-rutina")).toBeNull();
  });
});
