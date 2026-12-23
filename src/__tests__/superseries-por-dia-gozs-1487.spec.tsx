import * as React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import { RoutineBuilderModal } from "@/components/coach/routine-builder/routine-builder-modal";
import { igualarSeriesAlPrimero, numerosSuperserieDelDia } from "@/lib/superseries";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

const ahora = "2026-12-14T00:00:00Z";

const ejercicio = (id: string, nombre: string): Ejercicio =>
  ({
    id,
    nombre,
    comentario: null,
    musculos_principales: [],
    musculos_secundarios: [],
    creado_por: null,
    created_at: ahora,
    updated_at: ahora,
    url_video: null,
  }) as Ejercicio;

const catalogo = [
  ejercicio("ej-a", "Press de banca"),
  ejercicio("ej-b", "Remo con barra"),
  ejercicio("ej-c", "Sentadilla"),
  ejercicio("ej-d", "Peso muerto"),
];

const plan = {
  id: "plan-1487",
  profesor_id: "prof-1",
  alumno_id: null,
  nombre: "Rutina superseries",
  comentarios: null,
  estado: "ACTIVO",
  fecha_inicio: "2026-12-14",
  fecha_fin: null,
  tags: [],
  created_at: ahora,
  updated_at: ahora,
} as unknown as PlanEntrenamiento;

const dia = (id: string, orden: number): DiaRutina =>
  ({ id, plan_id: plan.id, nombre: `Día ${orden}`, orden, created_at: ahora, updated_at: ahora }) as DiaRutina;

const ex = (id: string, diaId: string, ejercicioId: string, orden: number, series: number, grupo: number | null = null) =>
  ({
    id,
    dia_id: diaId,
    ejercicio_id: ejercicioId,
    orden,
    series,
    repeticiones: "10",
    descanso_segundos: 60,
    rpe_objetivo: null,
    notas: null,
    es_superserie: grupo !== null,
    grupo_superserie: grupo,
    tipo_serie: "NORMAL",
    tipo_medicion: "REPS",
    tiempo_objetivo_segundos: null,
    es_unilateral: false,
    created_at: ahora,
    updated_at: ahora,
  }) as EjercicioEnRutina;

function montar(dias: DiaRutina[], ejercicios: EjercicioEnRutina[]): RenderResult {
  return render(
    <RoutineBuilderModal
      isOpen
      onClose={() => {}}
      planInicial={plan}
      catalogoEjercicios={catalogo}
      diasIniciales={dias}
      ejerciciosEnRutinaIniciales={ejercicios}
    />
  );
}

/** Series visibles de cada tarjeta, en el orden del día. */
const seriesVisibles = (r: RenderResult) =>
  r.getAllByTestId("exercise-series-input").map((i) => (i as HTMLInputElement).value);

/** Orden en que aparecen los nombres en el día visible. */
const nombresVisibles = (r: RenderResult, nombres: string[]) => {
  const texto = r.container.textContent ?? "";
  return [...nombres].sort((x, y) => texto.indexOf(x) - texto.indexOf(y));
};

describe("GOZS-1487 · lógica de superseries", () => {
  it("numerosSuperserieDelDia numera los grupos de cada día desde 1, por orden de aparición", () => {
    const item = (g: number | null) => ({ es_superserie: g !== null, grupo_superserie: g });
    expect([...numerosSuperserieDelDia([item(4), item(4), item(null), item(7), item(7)])]).toEqual([
      [4, 1],
      [7, 2],
    ]);
    expect(numerosSuperserieDelDia([item(null)]).size).toBe(0);
  });

  it("igualarSeriesAlPrimero copia las series del primer ejercicio de cada grupo, no las del último", () => {
    const item = (id: string, g: number | null, series: number | null) => ({
      id,
      es_superserie: g !== null,
      grupo_superserie: g,
      series,
    });
    const r = igualarSeriesAlPrimero([item("a", 1, 4), item("x", null, 2), item("b", 1, 3), item("c", 2, 5), item("d", 2, 0)]);
    expect(r.map((e) => `${e.id}:${e.series}`)).toEqual(["a:4", "x:2", "b:4", "c:5", "d:5"]);
  });
});

describe("GOZS-1487 · constructor: numeración por día", () => {
  it("GIVEN el día 1 tiene tres superseries WHEN creo una en el día 2 THEN su etiqueta arranca en A1", () => {
    const r = montar(
      [dia("d1", 1), dia("d2", 2)],
      [
        ex("e1", "d1", "ej-a", 1, 3, 1),
        ex("e2", "d1", "ej-b", 2, 3, 1),
        ex("e3", "d1", "ej-c", 3, 3, 2),
        ex("e4", "d1", "ej-d", 4, 3, 2),
        ex("e5", "d1", "ej-a", 5, 3, 3),
        ex("e6", "d1", "ej-b", 6, 3, 3),
        ex("e7", "d2", "ej-c", 1, 3),
        ex("e8", "d2", "ej-d", 2, 3),
      ]
    );
    expect(r.getAllByText("Superserie A3").length).toBeGreaterThan(0);

    fireEvent.click(r.getByText(/^Día 2/));
    fireEvent.click(r.getByTestId("superserie-toggle-e7"));
    fireEvent.click(r.getByTestId("superserie-toggle-e8"));
    fireEvent.click(r.getByTestId("superserie-toggle-e7")); // cierra el circuito

    expect(r.queryByText("Superserie A1")).not.toBeNull();
    expect(r.queryByText(/Bloque de superserie A1 /)).not.toBeNull();
    expect(r.queryByText("Superserie A4")).toBeNull();
    expect(r.queryByText(/Bloque de superserie A4/)).toBeNull();
  });
});

describe("GOZS-1487 · constructor: el primer ejercicio define las series", () => {
  it("GIVEN un ejercicio con 4 series WHEN toco Superserie y agrego otro THEN el segundo queda con 4", () => {
    const r = montar([dia("d1", 1)], [ex("e1", "d1", "ej-a", 1, 4)]);
    fireEvent.click(r.getByTestId("superserie-toggle-e1"));
    fireEvent.click(r.getByTestId("open-exercise-catalog-btn"));
    fireEvent.click(r.getByTestId("catalog-add-ej-b"));

    expect(seriesVisibles(r)).toEqual(["4", "4"]);
  });

  it("GIVEN una superserie armada WHEN cambio las series del primero a 5 THEN todo el grupo pasa a 5", () => {
    const r = montar(
      [dia("d1", 1)],
      [ex("e1", "d1", "ej-a", 1, 3, 1), ex("e2", "d1", "ej-b", 2, 3, 1), ex("e3", "d1", "ej-c", 3, 2)]
    );
    fireEvent.change(r.getAllByTestId("exercise-series-input")[0]!, { target: { value: "5" } });

    expect(seriesVisibles(r)).toEqual(["5", "5", "2"]);
  });

  it("TRAMPA: B (3 series) antes que A (4); agrupados con A primero THEN todo el grupo queda con 4", () => {
    const r = montar([dia("d1", 1)], [ex("eB", "d1", "ej-b", 1, 3), ex("eA", "d1", "ej-a", 2, 4)]);
    fireEvent.click(r.getByTestId("superserie-toggle-eA")); // abre el circuito con A
    fireEvent.click(r.getByTestId("superserie-toggle-eB")); // B se une detrás de A

    expect(nombresVisibles(r, ["Remo con barra", "Press de banca"])).toEqual(["Press de banca", "Remo con barra"]);
    expect(seriesVisibles(r)).toEqual(["4", "4"]);
  });

  it("la regla se mantiene al sumar un 3.er ejercicio existente y al reordenar el grupo", () => {
    const r = montar(
      [dia("d1", 1)],
      [ex("e1", "d1", "ej-a", 1, 4, 1), ex("e2", "d1", "ej-b", 2, 4, 1), ex("e3", "d1", "ej-c", 3, 2)]
    );
    // 3.er ejercicio: se suma al grupo con el selector "Mover a otra superserie"
    fireEvent.change(r.getByLabelText("Mover a otra superserie"), { target: { value: "1" } });
    expect(seriesVisibles(r)).toEqual(["4", "4", "4"]);

    // Cambio las series del primero y después subo el segundo al primer lugar: manda el nuevo primero
    fireEvent.change(r.getAllByTestId("exercise-series-input")[1]!, { target: { value: "6" } });
    expect(seriesVisibles(r)).toEqual(["4", "6", "4"]);
    fireEvent.click(r.getByLabelText("Subir orden de Remo con barra"));
    expect(nombresVisibles(r, ["Press de banca", "Remo con barra", "Sentadilla"])).toEqual([
      "Remo con barra",
      "Press de banca",
      "Sentadilla",
    ]);
    expect(seriesVisibles(r)).toEqual(["6", "6", "6"]);
  });
});
