import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import {
  buildGuardarRutinaPayload,
  mapPlanToBuilderDays,
  RoutineBuilderModal,
} from "@/components/coach/routine-builder/routine-builder-modal";
import { duplicarDia } from "@/lib/copiar-dia";
import { construirRutinasAsignables } from "@/lib/rutinas-asignables";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

// GOZS-1711: la marca «Repetible» en el constructor de Studio (vista clásica y tablero).
const t = "2026-12-16T00:00:00Z";
const uid = (n: number) => `17110000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const PLAN = {
  id: uid(1), nombre: "Rutina 1711", profesor_id: uid(9), alumno_id: null, estado: "ACTIVO", comentarios: null,
  created_at: t, updated_at: t, fecha_inicio: t, fecha_fin: null, tipo: "PLANTILLA", tags: [],
} as unknown as PlanEntrenamiento;
const dia = (n: number, repetible?: boolean): DiaRutina => ({
  id: uid(10 + n), plan_id: PLAN.id, nombre: `Día ${n}`, orden: n, repetible, created_at: t, updated_at: t,
});
const CATALOGO = [{ id: uid(50), nombre: "Plancha", musculos_principales: [] }] as never[];
const EERS = [1, 2].map((n) => ({
  id: uid(30 + n), dia_id: uid(10 + n), ejercicio_id: uid(50), orden: 1, series: 3, repeticiones: "10",
  descanso_segundos: 60, rpe_objetivo: null, es_superserie: false, grupo_superserie: null, notas: null,
})) as unknown as EjercicioEnRutina[];

const payload = (dias: DiaRutina[]) =>
  buildGuardarRutinaPayload({
    planId: PLAN.id, comoNueva: false, nombre: "n", comentarios: "", days: mapPlanToBuilderDays(PLAN.id, dias, EERS, CATALOGO),
  }).dias;

describe("GOZS-1711 · datos del constructor", () => {
  it("abrir y guardar conserva la marca; la copia local sin el campo no manda `false`", () => {
    const p = payload([dia(1, false), dia(2, true)]);
    expect(p.map((d) => d.repetible)).toEqual([false, true]);
    expect(payload([dia(1), dia(2)]).some((d) => "repetible" in d)).toBe(false);
  });

  it("duplicar un día y listar rutinas asignables la conservan", () => {
    const dias = mapPlanToBuilderDays(PLAN.id, [dia(1, true)], EERS, CATALOGO);
    expect(duplicarDia(dias, 0).map((d) => d.repetible)).toEqual([true, true]);
    const [rutina] = construirRutinasAsignables(
      { planes: [PLAN], dias: [dia(1, false), dia(2, true)], ejerciciosEnRutina: EERS, ejercicios: CATALOGO, alumnos: [] },
      null,
    );
    expect(rutina!.dias.map((d) => d.repetible)).toEqual([false, true]);
  });
});

describe.each([
  ["constructor clásico", "modal"],
  ["tablero semanal", "tablero"],
] as const)("GOZS-1711 · interruptor en el %s", (_n, modo) => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({ data: { plan: PLAN, dias: [], ejercicios_en_rutina: [], otros_planes: [] }, error: null });
    useCoachStudioStore.setState({
      planes: [PLAN], dias: [dia(1, false), dia(2, true)], ejerciciosEnRutina: EERS, ejercicios: CATALOGO,
    } as never);
  });

  it("muestra ↻ solo en el repetible, y al activarlo viaja en el guardado", async () => {
    const r = render(
      <RoutineBuilderModal
        isOpen embedded onClose={() => {}} planInicial={PLAN} initialMode={modo}
        diasIniciales={[dia(1, false), dia(2, true)]} ejerciciosEnRutinaIniciales={EERS} catalogoEjercicios={CATALOGO}
      />,
    );
    const interruptor = () => r.getByTestId("dia-repetible-switch") as HTMLInputElement;
    expect(r.getAllByTestId("dia-repetible-icono")).toHaveLength(1);
    expect(interruptor().checked).toBe(false);
    expect(r.container.textContent).toContain("El alumno puede hacerlo cuando quiera, las veces que quiera");
    fireEvent.change(interruptor(), { target: { value: "on", checked: true } });
    expect(interruptor().checked).toBe(true);
    expect(r.getAllByTestId("dia-repetible-icono")).toHaveLength(2);
    fireEvent.click(r.getByTestId(modo === "modal" ? "save-routine-to-supabase-btn" : "board-save-plan-btn"));
    await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
    const [nombre, args] = rpc.mock.calls[0]! as [string, { p_payload: { dias: { repetible?: boolean }[] } }];
    expect(nombre).toBe("guardar_rutina_con_arbol");
    expect(args.p_payload.dias.map((d) => d.repetible)).toEqual([true, true]);
  });
});
