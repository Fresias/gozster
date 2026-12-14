import * as React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import { fireEvent, render, within, type RenderResult } from "@/test-utils/no-demo-literals";
import {
  RoutineBuilderModal,
  buildGuardarRutinaPayload,
  mapPlanToBuilderDays,
} from "@/components/coach/routine-builder/routine-builder-modal";
import { sugerirSustitutos, sustituirEjercicioEnDias } from "@/lib/sugerir-sustitutos";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

const ahora = "2026-12-14T00:00:00Z";

const ejercicio = (
  id: string,
  nombre: string,
  patron: string | null,
  enfoque: string | null,
  grupos: string[],
  extra: Partial<Ejercicio> = {},
): Ejercicio =>
  ({
    id,
    nombre,
    patron_movimiento: patron,
    enfoque,
    grupo_muscular_macro: grupos,
    archivado: false,
    comentario: null,
    musculos_principales: [],
    musculos_secundarios: [],
    alias_busqueda: [],
    creado_por: null,
    created_at: ahora,
    updated_at: ahora,
    url_video: null,
    ...extra,
  }) as Ejercicio;

// Orden del catálogo a propósito "en contra": los afines quedan al final.
const catalogo = [
  ejercicio("ej-press", "Press de banca", "Empuje horizontal", "Fuerza", ["Pecho"]),
  ejercicio("ej-curl", "Curl femoral", "Flexión de rodilla", "Hipertrofia", ["Piernas"]),
  ejercicio("ej-prensa", "Prensa 45°", "Dominante de rodilla", "Hipertrofia", ["Piernas"]),
  ejercicio("ej-archivada", "Sentadilla Smith", "Dominante de rodilla", "Fuerza", ["Piernas"], { archivado: true }),
  ejercicio("ej-goblet", "Sentadilla goblet", "Dominante de rodilla", "Fuerza", ["Piernas"]),
  ejercicio("ej-sentadilla", "Sentadilla", "Dominante de rodilla", "Fuerza", ["Piernas"]),
  ejercicio("ej-frontal", "Sentadilla frontal", "dominante de rodilla", "fuerza", ["Piernas"]),
  ejercicio("ej-remo", "Remo con barra", "Tracción horizontal", "Fuerza", ["Espalda"]),
];
const porId = new Map(catalogo.map((e) => [e.id, e]));

const plan = {
  id: "11111111-1111-4111-8111-111111111111",
  profesor_id: "prof-1",
  alumno_id: "alumno-1",
  nombre: "Rutina 1500",
  comentarios: null,
  estado: "ACTIVO",
  fecha_inicio: "2026-12-14",
  fecha_fin: null,
  tags: [],
  created_at: ahora,
  updated_at: ahora,
} as unknown as PlanEntrenamiento;

const DIA_ID = "22222222-2222-4222-8222-222222222222";
const dia = { id: DIA_ID, plan_id: plan.id, nombre: "Día 1", orden: 1, created_at: ahora, updated_at: ahora } as DiaRutina;

const fila = (
  id: string,
  ejercicioId: string,
  orden: number,
  extra: Partial<EjercicioEnRutina> = {},
): EjercicioEnRutina =>
  ({
    id,
    dia_id: DIA_ID,
    ejercicio_id: ejercicioId,
    orden,
    series: 3,
    repeticiones: "10",
    descanso_segundos: 60,
    rpe_objetivo: null,
    notas: null,
    es_superserie: false,
    grupo_superserie: null,
    tipo_serie: "NORMAL",
    tipo_medicion: "REPS",
    tiempo_objetivo_segundos: null,
    es_unilateral: false,
    created_at: ahora,
    updated_at: ahora,
    ...extra,
  }) as EjercicioEnRutina;

const FILA_SENTADILLA = "33333333-3333-4333-8333-333333333331";
const FILA_REMO = "33333333-3333-4333-8333-333333333332";
const FILA_PRESS = "33333333-3333-4333-8333-333333333333";

const filas = [
  fila(FILA_SENTADILLA, "ej-sentadilla", 1, {
    series: 4,
    repeticiones: "8-10",
    descanso_segundos: 90,
    notas: "Bajar en 3 segundos",
  }),
  // Superserie: Press (posición 1) + Remo (posición 2)
  fila(FILA_PRESS, "ej-press", 2, { es_superserie: true, grupo_superserie: 1, series: 3, repeticiones: "12" }),
  fila(FILA_REMO, "ej-remo", 3, { es_superserie: true, grupo_superserie: 1, series: 3, repeticiones: "12", descanso_segundos: 75 }),
];

function montar(): RenderResult {
  return render(
    <RoutineBuilderModal
      isOpen
      onClose={() => {}}
      alumnoId="alumno-1"
      alumnoNombre="Alumno"
      planInicial={plan}
      catalogoEjercicios={catalogo}
      diasIniciales={[dia]}
      ejerciciosEnRutinaIniciales={filas}
    />,
  );
}

const nombresOpciones = (r: RenderResult) =>
  within(r.getByTestId("sustituir-ejercicio-lista"))
    .getAllByRole("button", { name: /^Sustituir por / })
    .map((b) => b.getAttribute("aria-label")!.replace("Sustituir por ", ""));

describe("GOZS-1500 · sugerencias de sustitutos", () => {
  it("ordena mismo patrón y enfoque, luego mismo patrón, luego mismo grupo muscular; sin el actual, archivados ni ajenos", () => {
    const sugeridos = sugerirSustitutos(porId.get("ej-sentadilla"), catalogo).map((e) => e.id);
    expect(sugeridos).toEqual(["ej-goblet", "ej-frontal", "ej-prensa", "ej-curl"]);
  });

  it("con búsqueda libre ofrece cualquier ejercicio que coincida, nombre exacto primero", () => {
    expect(sugerirSustitutos(porId.get("ej-sentadilla"), catalogo, "remo").map((e) => e.id)).toEqual(["ej-remo"]);
    expect(sugerirSustitutos(porId.get("ej-remo"), catalogo, "sentadilla").map((e) => e.id)).toEqual([
      "ej-sentadilla",
      "ej-goblet",
      "ej-frontal",
    ]);
  });
});

describe("GOZS-1500 · constructor: Sustituir", () => {
  it("GIVEN toco Sustituir en una sentadilla THEN las primeras sugerencias son del mismo patrón", () => {
    const r = montar();
    fireEvent.click(r.getByTestId(`builder-sustituir-btn-${FILA_SENTADILLA}`));
    expect(r.getByTestId("sustituir-ejercicio-modal")).toBeTruthy();
    const opciones = nombresOpciones(r);
    expect(opciones.slice(0, 3)).toEqual(["Sentadilla goblet", "Sentadilla frontal", "Prensa 45°"]);
    expect(opciones).not.toContain("Sentadilla");
    expect(opciones).not.toContain("Sentadilla Smith");
    expect(opciones).not.toContain("Press de banca");
  });

  it("el buscador libre permite elegir un ejercicio fuera de las sugerencias", () => {
    const r = montar();
    fireEvent.click(r.getByTestId(`builder-sustituir-btn-${FILA_SENTADILLA}`));
    fireEvent.change(r.getByTestId("sustituir-ejercicio-busqueda"), { target: { value: "remo" } });
    expect(nombresOpciones(r)).toEqual(["Remo con barra"]);
  });

  it("GIVEN 4×8-10, descanso 90 y nota WHEN lo sustituyo THEN el nuevo conserva 4×8-10, descanso 90 y la nota", () => {
    const r = montar();
    fireEvent.click(r.getByTestId(`builder-sustituir-btn-${FILA_SENTADILLA}`));
    fireEvent.click(r.getByTestId("sustituir-ejercicio-opcion-ej-goblet"));

    expect(r.queryByTestId("sustituir-ejercicio-modal")).toBeNull();
    expect(r.getByTestId(`preview-ejercicio-${FILA_SENTADILLA}`).textContent).toBe("Sentadilla goblet");
    const valor = (id: string) => (r.getAllByTestId(id)[0] as HTMLInputElement).value;
    expect(valor("exercise-series-input")).toBe("4");
    expect(valor("exercise-reps-input")).toBe("8-10");
    expect(valor("exercise-rest-input")).toBe("90");
    expect((r.getByRole("textbox", { name: "Notas de Sentadilla goblet" }) as HTMLTextAreaElement).value).toBe(
      "Bajar en 3 segundos",
    );
  });

  it("trampa: GIVEN el ejercicio está en una superserie (posición 2) WHEN lo sustituyo THEN queda en el mismo grupo y posición", () => {
    const r = montar();
    fireEvent.click(r.getByTestId(`builder-sustituir-btn-${FILA_REMO}`));
    fireEvent.change(r.getByTestId("sustituir-ejercicio-busqueda"), { target: { value: "curl" } });
    fireEvent.click(r.getByTestId("sustituir-ejercicio-opcion-ej-curl"));

    const texto = r.container.textContent ?? "";
    expect(texto.indexOf("Press de banca")).toBeLessThan(texto.indexOf("Curl femoral"));
    expect(texto).not.toContain("Remo con barra");
    // Ambas tarjetas siguen marcadas como la misma superserie
    expect(r.getAllByText("Superserie A1").length).toBeGreaterThanOrEqual(2);
    expect(r.queryByText("Superserie A2")).toBeNull();
  });
});

describe("GOZS-1500 · persistencia de la sustitución", () => {
  const days = mapPlanToBuilderDays(plan.id, [dia], filas, catalogo);
  const guardar = (d: typeof days) =>
    buildGuardarRutinaPayload({ planId: plan.id, comoNueva: false, nombre: plan.nombre, comentarios: "", days: d });

  it("trampa: superserie posición 2 → mismo grupo, misma posición y misma fila al guardar", () => {
    const fila2 = guardar(sustituirEjercicioEnDias(days, FILA_REMO, porId.get("ej-curl")!)).dias[0]!.ejercicios[2];
    expect(fila2).toMatchObject({
      id: FILA_REMO,
      ejercicio_id: "ej-curl",
      nombre: "Curl femoral",
      es_superserie: true,
      grupo_superserie: 1,
      series: 3,
      repeticiones: "12",
    });
  });

  it("trampa: con sesiones registradas, el historial no se reescribe (se actualiza la fila de la rutina, no registro_series)", () => {
    // registro_series guarda su propio ejercicio_id: lo hecho con la sentadilla sigue siendo sentadilla.
    const historial = [{ sesion_id: "s1", ejercicio_id: "ej-sentadilla", numero_serie: 1, peso_kg: 80, reps_hechas: 8 }];
    const antes = structuredClone(historial);

    const payload = guardar(sustituirEjercicioEnDias(days, FILA_SENTADILLA, porId.get("ej-goblet")!));
    const filaGuardada = payload.dias[0]!.ejercicios[0];

    // Edición en sitio: misma fila (id) con el nuevo ejercicio y la prescripción intacta
    expect(filaGuardada).toMatchObject({
      id: FILA_SENTADILLA,
      ejercicio_id: "ej-goblet",
      series: 4,
      repeticiones: "8-10",
      descanso_segundos: 90,
      notas: "Bajar en 3 segundos",
    });
    // El guardado solo toca el plan: no hay datos de sesiones en el payload
    expect(JSON.stringify(payload)).not.toMatch(/registro_|sesion/);
    expect(historial).toEqual(antes);
    // El estado original del constructor no se muta
    expect(days[0]!.ejercicios[0]!.ejercicio_id).toBe("ej-sentadilla");
  });
});
