import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const single = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: () => ({ select: () => ({ eq: () => ({ single: () => single() }) }) }),
  },
}));

const fetchArbolRutinas = vi.fn();
vi.mock("@/store/acciones-rutina-studio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/store/acciones-rutina-studio")>()),
  recargarRutinasAfectadas: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/services/alumnos-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/alumnos-service")>()),
  fetchArbolRutinas: (...args: unknown[]) => fetchArbolRutinas(...args),
}));

import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import { RoutineBuilderModal, type BuilderDay, type BuilderExercise } from "@/components/coach/routine-builder/routine-builder-modal";
import { agregarDiaCopiado, copiarDia, duplicarDia } from "@/lib/copiar-dia";
import { numerosSuperserieDelDia } from "@/lib/superseries";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { recargarRutinasAfectadas } from "@/store/acciones-rutina-studio";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

const ahora = "2026-12-14T00:00:00Z";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- Función de copia ----------

const bex = (id: string, grupo: number | null, extra: Partial<BuilderExercise> = {}): BuilderExercise => ({
  id,
  ejercicio_id: `cat-${id}`,
  nombre: `Ejercicio ${id}`,
  series: 4,
  repeticiones: "8/10",
  descanso_segundos: 90,
  rpe_objetivo: 8,
  tempo: "3-0-1-0",
  tempo_activo: true,
  force_rpe_required: false,
  notas: `nota ${id}`,
  es_superserie: grupo !== null,
  grupo_superserie: grupo,
  tipo_serie: "NORMAL",
  tipo_medicion: "REPS",
  tiempo_objetivo_segundos: null,
  es_unilateral: false,
  ...extra,
});

const bday = (id: string, orden: number, ejercicios: BuilderExercise[]): BuilderDay => ({
  id,
  nombre: `Día ${orden}`,
  orden,
  ejercicios,
});

/** Contenido del día sin IDs ni número interno de grupo (lo que tiene que copiarse igual). */
const contenido = (d: BuilderDay) =>
  d.ejercicios.map(({ id: _id, grupo_superserie, ...resto }) => ({ ...resto, conGrupo: grupo_superserie !== null }));

describe("GOZS-1498 · copiarDia / duplicarDia / agregarDiaCopiado", () => {
  const dia1 = bday("d1", 1, [
    bex("a", 1),
    bex("b", 1),
    bex("c", null, { tipo_medicion: "TIEMPO", tiempo_objetivo_segundos: 45, es_unilateral: true, tipo_serie: "WARMUP" }),
    bex("d", 2, { series: 3 }),
    bex("e", 2, { series: 3 }),
  ]);
  const dia2 = bday("d2", 2, [bex("f", 3), bex("g", 3)]);

  it("GIVEN una rutina con día 1 WHEN duplico el día 1 THEN aparece un día nuevo a continuación con el mismo contenido", () => {
    const r = duplicarDia([dia1, dia2], 0);
    expect(r.map((d) => d.nombre)).toEqual(["Día 1", "Día 1 (copia)", "Día 2"]);
    expect(r.map((d) => d.orden)).toEqual([1, 2, 3]);
    expect(contenido(r[1]!)).toEqual(contenido(dia1));
  });

  it("copia profunda: series, reps en rango, notas, tiempo, unilateral y tipo de serie", () => {
    const copia = copiarDia(dia1, [dia1, dia2]);
    const c = copia.ejercicios[2]!;
    expect(c).toMatchObject({
      repeticiones: "8/10",
      notas: "nota c",
      tipo_medicion: "TIEMPO",
      tiempo_objetivo_segundos: 45,
      es_unilateral: true,
      tipo_serie: "WARMUP",
      descanso_segundos: 90,
      rpe_objetivo: 8,
      tempo: "3-0-1-0",
    });
    expect(copia.ejercicios.map((e) => e.series)).toEqual([4, 4, 4, 3, 3]);
  });

  it("TRAMPA: no comparte IDs; ni el día ni los ejercicios usan IDs persistidos (UUID)", () => {
    const r = duplicarDia([dia1, dia2], 0);
    const copia = r[1]!;
    const originales = new Set([dia1.id, dia2.id, ...dia1.ejercicios.map((e) => e.id), ...dia2.ejercicios.map((e) => e.id)]);
    const nuevos = [copia.id, ...copia.ejercicios.map((e) => e.id)];
    expect(nuevos.some((id) => originales.has(id))).toBe(false);
    expect(new Set(nuevos).size).toBe(nuevos.length);
    expect(nuevos.some((id) => UUID_RE.test(id))).toBe(false);
  });

  it("TRAMPA: editar un ejercicio de la copia no cambia el original", () => {
    const r = duplicarDia([dia1, dia2], 0);
    r[1]!.ejercicios[0]!.series = 9;
    r[1]!.ejercicios[0]!.notas = "editada";
    expect(dia1.ejercicios[0]!.series).toBe(4);
    expect(dia1.ejercicios[0]!.notas).toBe("nota a");
    expect(r[0]!.ejercicios[0]!.series).toBe(4);
  });

  it("TRAMPA: las superseries de la copia son grupos propios y su numeración reinicia por día", () => {
    const r = duplicarDia([dia1, dia2], 0);
    const gruposOriginales = new Set(
      [...dia1.ejercicios, ...dia2.ejercicios].map((e) => e.grupo_superserie).filter((g) => g !== null)
    );
    const gruposCopia = r[1]!.ejercicios.map((e) => e.grupo_superserie);
    // Misma estructura (a+b juntos, c suelto, d+e juntos) con números que no usa ningún otro día
    expect(gruposCopia[0]).toBe(gruposCopia[1]);
    expect(gruposCopia[2]).toBeNull();
    expect(gruposCopia[3]).toBe(gruposCopia[4]);
    expect(gruposCopia[0]).not.toBe(gruposCopia[3]);
    expect(gruposCopia.some((g) => g !== null && gruposOriginales.has(g))).toBe(false);
    // Etiqueta visible: A1 y A2 en la copia, igual que en el original
    expect([...numerosSuperserieDelDia(r[1]!.ejercicios).values()]).toEqual([1, 2]);
  });

  it("GIVEN copio el día 2 a otra rutina THEN queda al final de la destino con grupos que no chocan", () => {
    const destino = [bday("x1", 1, [bex("x", 1), bex("y", 1)])];
    const r = agregarDiaCopiado(destino, dia2);
    expect(r.map((d) => d.nombre)).toEqual(["Día 1", "Día 2"]);
    expect(r.map((d) => d.orden)).toEqual([1, 2]);
    expect(r[0]).toEqual(destino[0]);
    expect(contenido(r[1]!)).toEqual(contenido(dia2));
    expect(r[1]!.ejercicios[0]!.grupo_superserie).not.toBe(1);
  });
});

// ---------- Constructor ----------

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

const catalogo = [ejercicio("ej-a", "Press de banca"), ejercicio("ej-b", "Remo con barra"), ejercicio("ej-c", "Sentadilla")];

const planDe = (id: string, nombre: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    profesor_id: "prof-1",
    alumno_id: null,
    nombre,
    comentarios: null,
    etiqueta: null,
    estado: "ACTIVO",
    fecha_inicio: "2026-12-14",
    fecha_fin: null,
    tags: [],
    created_at: ahora,
    updated_at: ahora,
    ...extra,
  }) as unknown as PlanEntrenamiento;

const plan = planDe("plan-origen", "Rutina origen");

const dia = (id: string, planId: string, orden: number): DiaRutina =>
  ({ id, plan_id: planId, nombre: `Día ${orden}`, orden, created_at: ahora, updated_at: ahora }) as DiaRutina;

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
    notas: `nota ${id}`,
    es_superserie: grupo !== null,
    grupo_superserie: grupo,
    tipo_serie: "NORMAL",
    tipo_medicion: "REPS",
    tiempo_objetivo_segundos: null,
    es_unilateral: false,
    created_at: ahora,
    updated_at: ahora,
  }) as EjercicioEnRutina;

const diasOrigen = [dia("d1", plan.id, 1), dia("d2", plan.id, 2)];
const ejerciciosOrigen = [
  ex("e1", "d1", "ej-a", 1, 4, 1),
  ex("e2", "d1", "ej-b", 2, 4, 1),
  ex("e3", "d2", "ej-c", 1, 5, 2),
  ex("e4", "d2", "ej-a", 2, 5, 2),
];

function montar(): RenderResult {
  return render(
    <RoutineBuilderModal
      isOpen
      onClose={() => {}}
      planInicial={plan}
      catalogoEjercicios={catalogo}
      diasIniciales={diasOrigen}
      ejerciciosEnRutinaIniciales={ejerciciosOrigen}
    />
  );
}

const pestanasDias = (r: RenderResult) =>
  r.getAllByRole("button").map((b) => b.textContent ?? "").filter((t) => /^Día \d/.test(t));

const seriesVisibles = (r: RenderResult) =>
  r.getAllByTestId("exercise-series-input").map((i) => (i as HTMLInputElement).value);

describe("GOZS-1498 · constructor: duplicar día", () => {
  it("GIVEN una rutina con día 1 WHEN toco Duplicar día THEN aparece Día 1 (copia) a continuación, seleccionado y con A1", () => {
    const r = montar();
    fireEvent.click(r.getByTestId("duplicate-day"));

    expect(pestanasDias(r)).toEqual(["Día 1 (2)", "Día 1 (copia) (2)", "Día 2 (2)"]);
    expect(r.getAllByText("Superserie A1").length).toBeGreaterThan(0);
    expect(r.queryByText("Superserie A2")).toBeNull();
    expect(seriesVisibles(r)).toEqual(["4", "4"]);
  });

  it("TRAMPA: editar la superserie del día copiado no altera la del original", () => {
    const r = montar();
    fireEvent.click(r.getByTestId("duplicate-day"));
    fireEvent.change(r.getAllByTestId("exercise-series-input")[0]!, { target: { value: "6" } });
    expect(seriesVisibles(r)).toEqual(["6", "6"]);

    fireEvent.click(r.getByText("Día 1 (2)"));
    expect(seriesVisibles(r)).toEqual(["4", "4"]);
  });
});

describe("GOZS-1498 · constructor: copiar día a otra rutina", () => {
  const destino = planDe("plan-destino", "Rutina de Ana", { alumno_id: "al-ana", etiqueta: "Bloque A", updated_at: "2026-12-10T10:00:00Z" });

  beforeEach(() => {
    // OPT-07: un solo pedido (`copiar_dia_a_rutina`) que devuelve la destino con su árbol.
    rpc.mockReset().mockResolvedValue({
      data: {
        plan: { ...destino, updated_at: "2026-12-14T10:00:00Z" },
        dias: [dia("t1", destino.id, 1), dia("t2", destino.id, 2)],
        ejercicios_en_rutina: [ex("t1-e1", "t1", "ej-b", 1, 3, 1), ex("t2-e1", "t2", "ej-c", 1, 5, 2)],
      },
      error: null,
    });
    single.mockReset().mockResolvedValue({ data: destino, error: null });
    fetchArbolRutinas.mockReset().mockResolvedValue({
      dias: [dia("t1", destino.id, 1)],
      ejerciciosEnRutina: [ex("t1-e1", "t1", "ej-b", 1, 3, 1), ex("t1-e2", "t1", "ej-c", 2, 3, 1)],
    });
    useCoachStudioStore.setState({
      currentUserId: "prof-1",
      planes: [
        plan,
        destino,
        planDe("plan-archivado", "Rutina archivada", { estado: "INACTIVO" }),
        planDe("plan-ajeno", "Rutina de otro coach", { profesor_id: "prof-2" }),
      ],
      alumnos: [{ id: "al-ana", nombre_completo: "Ana Pérez" } as any],
      aplicarRutinaGuardada: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("el selector ofrece solo rutinas propias, vigentes y distintas de la actual", () => {
    const r = montar();
    fireEvent.click(r.getByTestId("copy-day-to-routine"));
    const opciones = Array.from(r.getByTestId("copy-day-target-select").children).map((o) => o.textContent);
    expect(opciones).toEqual(["Elegí una rutina", "Rutina de Ana · Ana Pérez"]);
  });

  it("GIVEN copio el día 2 a otra rutina WHEN se guarda THEN la destino conserva lo suyo y tiene ese día al final", async () => {
    const r = montar();
    fireEvent.click(r.getByText("Día 2 (2)"));
    fireEvent.click(r.getByTestId("copy-day-to-routine"));
    fireEvent.change(r.getByTestId("copy-day-target-select"), { target: { value: destino.id } });
    fireEvent.click(r.getByTestId("copy-day-confirm"));

    await vi.waitFor(() => expect(r.getByTestId("copy-day-success").textContent).toContain("Rutina de Ana"));
    // OPT-07: 1 pedido, sin leer la destino (ni plan ni árbol) desde el navegador.
    expect(single).not.toHaveBeenCalled();
    expect(fetchArbolRutinas).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    const [nombreRpc, args] = rpc.mock.calls[0]!;
    expect(nombreRpc).toBe("copiar_dia_a_rutina");
    // La versión que conoce el Studio viaja para detectar un cambio en otra pestaña (GZ011)
    expect(args).toMatchObject({ p_plan_destino_id: destino.id, p_version: destino.updated_at });
    // El día copiado: mismo contenido que el Día 2 de origen, la misma superserie para ambos, sin IDs.
    // La renumeración contra los días de la destino la hace la RPC (guardar-rutina-con-arbol.db.spec.ts).
    const copia = args.p_dia;
    expect(copia.id).toBeUndefined();
    expect(copia.ejercicios.map((e: any) => [e.ejercicio_id, e.series, e.notas, e.id])).toEqual([
      ["ej-c", 5, "nota e3", undefined],
      ["ej-a", 5, "nota e4", undefined],
    ]);
    expect(copia.ejercicios[0].grupo_superserie).not.toBeNull();
    expect(copia.ejercicios[1].grupo_superserie).toBe(copia.ejercicios[0].grupo_superserie);
    // Lo devuelto entra al store sin recargar
    const aplicada = (useCoachStudioStore.getState().aplicarRutinaGuardada as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(aplicada.plan.id).toBe(destino.id);
    expect(aplicada.dias.map((d: DiaRutina) => d.id)).toEqual(["t1", "t2"]);
    expect(recargarRutinasAfectadas).not.toHaveBeenCalled();
    // La rutina abierta no cambia
    expect(pestanasDias(r)).toEqual(["Día 1 (2)", "Día 2 (2)"]);
  });

  it("si la destino no se puede guardar, muestra el error y no da la copia por hecha", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "GZ011", message: "Esta rutina cambió en otra pestaña o dispositivo. Recarga para ver la última versión" } });
    const r = montar();
    fireEvent.click(r.getByTestId("copy-day-to-routine"));
    fireEvent.change(r.getByTestId("copy-day-target-select"), { target: { value: destino.id } });
    fireEvent.click(r.getByTestId("copy-day-confirm"));

    await vi.waitFor(() => expect(r.getByTestId("copy-day-error").textContent).toContain("cambió en otra pestaña"));
    expect(r.queryByTestId("copy-day-success")).toBeNull();
  });
});
