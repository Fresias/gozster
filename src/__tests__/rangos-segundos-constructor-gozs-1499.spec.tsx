import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => {
  const consulta: any = {};
  for (const m of ["select", "insert", "eq", "in", "order", "limit", "single", "maybeSingle"]) {
    consulta[m] = () => consulta;
  }
  consulta.then = (ok: (v: unknown) => unknown) => ok({ data: null, error: null });
  return { supabase: { rpc, from: () => consulta } };
});

import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import {
  RoutineBuilderModal,
  buildGuardarRutinaPayload,
  mapPlanToBuilderDays,
  type BuilderDay,
  type BuilderExercise,
} from "@/components/coach/routine-builder/routine-builder-modal";
import {
  formatRangoSegundos,
  leerRangoSegundos,
  mensajeErrorRangoSegundos,
  pistaRangoSegundos,
} from "@/lib/rango-segundos";
import { claveEjercicio, validarRutina } from "@/lib/validar-rutina";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

const ahora = "2026-12-14T00:00:00Z";
const descanso = { etiqueta: "Descanso", minimo: 0 };
const tiempo = { etiqueta: "Tiempo", minimo: 1 };

describe("GOZS-1499 · parser de rangos en segundos", () => {
  it.each([
    ["30/45", { min: 30, max: 45 }],
    ["30 / 45", { min: 30, max: 45 }],
    ["90", { min: 90, max: null }],
    ["30/30", { min: 30, max: null }], // extremos iguales: se normaliza a fijo
    ["", { min: null, max: null }],
  ])("lee %j", (raw, esperado) => {
    expect(leerRangoSegundos(raw)).toEqual(esperado);
  });

  it("marca lo no numérico y el rango incompleto como NaN (no como 0 ni vacío)", () => {
    expect(leerRangoSegundos("abc").min).toBeNaN();
    expect(leerRangoSegundos("/45").min).toBeNaN();
    expect(leerRangoSegundos("30/").max).toBeNaN();
    expect(leerRangoSegundos("30/45/60").min).toBeNaN();
  });

  it("acepta rangos válidos de descanso y de tiempo", () => {
    expect(mensajeErrorRangoSegundos(leerRangoSegundos("60/90"), descanso)).toBeNull();
    expect(mensajeErrorRangoSegundos(leerRangoSegundos("0/30"), descanso)).toBeNull();
    expect(mensajeErrorRangoSegundos(leerRangoSegundos("120/180"), tiempo)).toBeNull();
    expect(mensajeErrorRangoSegundos(leerRangoSegundos("900"), tiempo)).toBeNull();
  });

  it("TRAMPA: rango invertido (45/30) se rechaza explicando cómo corregirlo", () => {
    expect(mensajeErrorRangoSegundos(leerRangoSegundos("45/30"), tiempo)).toBe(
      "Tiempo: rango invertido, el mínimo (45) no puede superar al máximo (30). Ej. 30/45",
    );
  });

  it("TRAMPA: rango incompleto (30/) se rechaza con un mensaje claro", () => {
    expect(mensajeErrorRangoSegundos(leerRangoSegundos("30/"), descanso)).toBe(
      "Descanso: rango incompleto, escribí los dos valores (ej. 30/45)",
    );
  });

  it.each(["", "abc", "0/30", "30/901", "901"])("tiempo %j fuera de formato o de rango", (raw) => {
    expect(mensajeErrorRangoSegundos(leerRangoSegundos(raw), tiempo)).toBe("Tiempo: entre 1 y 900 s");
  });

  it("formatea y arma la pista solo para un rango válido", () => {
    expect(formatRangoSegundos(30, 45)).toBe("30/45");
    expect(formatRangoSegundos(30, null)).toBe("30");
    expect(pistaRangoSegundos(leerRangoSegundos("30/45"), 1)).toBe("Rango: 30/45 s");
    expect(pistaRangoSegundos(leerRangoSegundos("30"), 1)).toBeNull();
    expect(pistaRangoSegundos(leerRangoSegundos("45/30"), 1)).toBeNull();
  });
});

const ejValidable = (o: Record<string, unknown>) => ({
  id: "e1",
  series: 3,
  repeticiones: "10",
  descanso_segundos: 90,
  rpe_objetivo: null,
  ...o,
});
const errores = (o: Record<string, unknown>) =>
  validarRutina({ nombre: "R", days: [{ id: "d1", nombre: "Día 1", ejercicios: [ejValidable(o) as any] }] }).errores;

describe("GOZS-1499 · validación del constructor", () => {
  it("TIEMPO acepta 30/45 y rangos de más de 100 s (120/180)", () => {
    expect(errores({ tipo_medicion: "TIEMPO", repeticiones: "30/45" })).toEqual({});
    expect(errores({ tipo_medicion: "TIEMPO", repeticiones: "120/180" })).toEqual({});
  });

  it("TIEMPO invertido o incompleto bloquea el guardado en el campo de tiempo", () => {
    expect(errores({ tipo_medicion: "TIEMPO", repeticiones: "45/30" })[claveEjercicio("e1", "reps")]).toMatch(/rango invertido/);
    expect(errores({ tipo_medicion: "TIEMPO", repeticiones: "30/" })[claveEjercicio("e1", "reps")]).toMatch(/rango incompleto/);
  });

  it("descanso 60/90 es válido; 90/60 y 60/ bloquean el guardado", () => {
    expect(errores({ descanso_segundos: 60, descanso_max_segundos: 90 })).toEqual({});
    expect(errores({ descanso_segundos: 90, descanso_max_segundos: 60 })[claveEjercicio("e1", "descanso")]).toMatch(/rango invertido/);
    expect(errores({ descanso_segundos: 60, descanso_max_segundos: NaN })[claveEjercicio("e1", "descanso")]).toMatch(/rango incompleto/);
  });
});

const ejBuilder = (o: Partial<BuilderExercise> = {}): BuilderExercise => ({
  id: "be-1",
  ejercicio_id: "ej-a",
  nombre: "Plancha",
  series: 3,
  repeticiones: "10",
  descanso_segundos: 90,
  rpe_objetivo: null,
  tempo: "2-0-1-0",
  tempo_activo: false,
  force_rpe_required: false,
  notas: "",
  es_superserie: false,
  grupo_superserie: null,
  tipo_serie: "NORMAL",
  ...o,
});
const payloadDe = (ejercicios: BuilderExercise[]) =>
  buildGuardarRutinaPayload({
    comoNueva: false,
    nombre: "R",
    comentarios: "",
    days: [{ id: "d1", nombre: "Día 1", orden: 1, ejercicios } as BuilderDay],
  }).dias[0]!.ejercicios;

describe("GOZS-1499 · payload de guardar_rutina", () => {
  it("TIEMPO 30 / 45 viaja normalizado ('30/45') y el temporizador recibe el mínimo", () => {
    const [e] = payloadDe([ejBuilder({ tipo_medicion: "TIEMPO", repeticiones: "30 / 45", tiempo_objetivo_segundos: null })]);
    expect(e).toMatchObject({ repeticiones: "30/45", tiempo_objetivo_segundos: 30 });
  });

  it("descanso 60/90 viaja como mínimo y tope; un drop set lo fuerza a 0 sin tope", () => {
    const [normal, drop] = payloadDe([
      ejBuilder({ descanso_segundos: 60, descanso_max_segundos: 90 }),
      ejBuilder({ id: "be-2", tipo_serie: "DROPSET", descanso_segundos: 60, descanso_max_segundos: 90 }),
    ]);
    expect(normal).toMatchObject({ descanso_segundos: 60, descanso_max_segundos: 90 });
    expect(drop).toMatchObject({ descanso_segundos: 0, descanso_max_segundos: null });
  });

  it("descanso fijo viaja sin tope (null)", () => {
    expect(payloadDe([ejBuilder()])[0]).toMatchObject({ descanso_segundos: 90, descanso_max_segundos: null });
  });
});

const catalogo = [
  { id: "ej-a", nombre: "Plancha frontal", comentario: null, musculos_principales: [], created_at: ahora, updated_at: ahora, url_video: null },
  { id: "ej-b", nombre: "Remo con barra", comentario: null, musculos_principales: [], created_at: ahora, updated_at: ahora, url_video: null },
] as unknown as Ejercicio[];
const plan = {
  id: "plan-1499",
  profesor_id: "prof-1",
  alumno_id: null,
  nombre: "Rutina con rangos",
  comentarios: null,
  estado: "ACTIVO",
  fecha_inicio: "2026-12-14",
  fecha_fin: null,
  tags: [],
  created_at: ahora,
  updated_at: ahora,
} as unknown as PlanEntrenamiento;
const dia = { id: "d1", plan_id: plan.id, nombre: "Día 1", orden: 1, created_at: ahora, updated_at: ahora } as DiaRutina;
const er = (o: Partial<EjercicioEnRutina>) =>
  ({
    dia_id: "d1",
    orden: 1,
    series: 3,
    repeticiones: "10",
    descanso_segundos: 90,
    descanso_max_segundos: null,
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
    ...o,
  }) as EjercicioEnRutina;
const guardadas = [
  er({ id: "e-plancha", ejercicio_id: "ej-a", tipo_medicion: "TIEMPO", repeticiones: "30/45", tiempo_objetivo_segundos: 30 }),
  er({ id: "e-remo", ejercicio_id: "ej-b", orden: 2, descanso_segundos: 60, descanso_max_segundos: 90 }),
];

function montar(ejercicios: EjercicioEnRutina[] = guardadas): RenderResult {
  return render(
    <RoutineBuilderModal
      isOpen
      onClose={() => {}}
      planInicial={plan}
      catalogoEjercicios={catalogo}
      diasIniciales={[dia]}
      ejerciciosEnRutinaIniciales={ejercicios}
    />,
  );
}
const valor = (r: RenderResult, testId: string, i = 0) => (r.getAllByTestId(testId)[i] as HTMLInputElement).value;

describe("GOZS-1499 · constructor", () => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "corte del test" } });
  });

  it("mapPlanToBuilderDays conserva el tope del descanso guardado", () => {
    const [d] = mapPlanToBuilderDays(plan.id, [dia], guardadas, catalogo);
    expect(d!.ejercicios[1]).toMatchObject({ descanso_segundos: 60, descanso_max_segundos: 90 });
  });

  it("GIVEN una rutina guardada con 30/45 en tiempo y 60/90 en descanso WHEN la abro THEN se muestran '30/45 s' y '60/90 s'", () => {
    const r = montar();
    expect(valor(r, "exercise-time-input")).toBe("30/45");
    expect(r.getByTestId("exercise-reps-range-hint").textContent).toBe("Rango: 30/45 s");
    expect(valor(r, "exercise-rest-input", 1)).toBe("60/90");
    expect(r.getAllByTestId("exercise-rest-range-hint").map((n) => n.textContent)).toContain("Rango: 60/90 s");
  });

  it("GIVEN escribo 30/45 en tiempo y 60/90 en descanso WHEN guardo THEN la RPC recibe el rango y el mínimo para el temporizador", async () => {
    const r = montar([er({ id: "e-plancha", ejercicio_id: "ej-a", tipo_medicion: "TIEMPO", repeticiones: "30", tiempo_objetivo_segundos: 30 })]);
    fireEvent.change(r.getByTestId("exercise-time-input"), { target: { value: "30/45" } });
    fireEvent.change(r.getByTestId("exercise-rest-input"), { target: { value: "60/90" } });
    expect(valor(r, "exercise-time-input")).toBe("30/45");
    expect(valor(r, "exercise-rest-input")).toBe("60/90");

    fireEvent.click(r.getByTestId("save-routine-to-supabase-btn"));
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    const [nombre, args] = rpc.mock.calls[0]!;
    expect(nombre).toBe("guardar_rutina_con_arbol"); // OPT-07: mismo payload, un solo viaje
    expect(args.p_payload.dias[0].ejercicios[0]).toMatchObject({
      tipo_medicion: "TIEMPO",
      repeticiones: "30/45",
      tiempo_objetivo_segundos: 30,
      descanso_segundos: 60,
      descanso_max_segundos: 90,
    });
  });

  it.each([
    ["exercise-time-input", "45/30", /rango invertido/],
    ["exercise-time-input", "30/", /rango incompleto/],
    ["exercise-rest-input", "90/60", /rango invertido/],
    ["exercise-rest-input", "60/", /rango incompleto/],
  ])("TRAMPA: %s = %j WHEN guardo THEN se rechaza con mensaje y no llama a la RPC", async (testId, raw, mensaje) => {
    const r = montar([er({ id: "e-plancha", ejercicio_id: "ej-a", tipo_medicion: "TIEMPO", repeticiones: "30", tiempo_objetivo_segundos: 30 })]);
    fireEvent.change(r.getByTestId(testId), { target: { value: raw } });
    expect(valor(r, testId)).toBe(raw); // lo tipeado queda a la vista para corregirlo

    fireEvent.click(r.getByTestId("save-routine-to-supabase-btn"));
    await vi.waitFor(() => expect(r.container.textContent).toMatch(mensaje));
    expect(rpc).not.toHaveBeenCalled();
  });
});
