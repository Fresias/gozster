import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Ejercicio, PlanEntrenamiento, Perfil } from "@/types/database.types";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { mensajeErrorReps, pistaRangoReps, validarRutina } from "@/lib/validar-rutina";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

const mocks = vi.hoisted(() => ({
  fetchLiveDatasetFromSupabase: vi.fn(),
  fetchPlanesYArbolAfectado: vi.fn(),
  guardarRutinaComoPlantilla: vi.fn(),
}));

vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/alumnos-service")>();
  return {
    ...actual,
    fetchLiveDatasetFromSupabase: mocks.fetchLiveDatasetFromSupabase,
    fetchPlanesYArbolAfectado: mocks.fetchPlanesYArbolAfectado,
  };
});

vi.mock("@/services/rutinas-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/rutinas-service")>();
  return { ...actual, guardarRutinaComoPlantilla: mocks.guardarRutinaComoPlantilla };
});

import { toastStore } from "@/components/ui/toast";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import {
  RoutineBuilderModal,
  buildGuardarRutinaPayload,
  type BuilderDay,
} from "@/components/coach/routine-builder/routine-builder-modal";
import { RoutineBuilderWeeklyBoard } from "@/components/coach/routine-builder/routine-builder-weekly-board";

const COACH = "coach-1062";
const DIA_UUID = "11111111-2222-4333-8444-555555555555";
const EJ_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const ALUMNA: Perfil = {
  id: "alumno-1062",
  nombre_completo: "Sofía Gómez",
  email: "sofia@gozster.test",
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: COACH,
  fecha_baja: null,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
};

const PLAN_ALUMNA: PlanEntrenamiento = {
  id: "plan-alumna-1062",
  profesor_id: COACH,
  alumno_id: ALUMNA.id,
  nombre: "Hipertrofia Sofía",
  tipo: "DE_ALUMNO",
  estado: "ACTIVO",
  comentarios: null,
  fecha_inicio: "2026-11-01T00:00:00Z",
  fecha_fin: null,
  tags: [],
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
};

const CATALOGO: Ejercicio[] = [];

function buildDataset(over: Partial<LiveSupabaseDataset> = {}): LiveSupabaseDataset {
  return {
    alumnos: [ALUMNA],
    planes: [PLAN_ALUMNA],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: CATALOGO,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    planesCompartidos: [],
    entrenadoresStaff: [],
    ...over,
  };
}

const dia = (id: string, exId: string, repeticiones = "8/12"): BuilderDay => ({
  id,
  nombre: "Día 1",
  orden: 1,
  ejercicios: [
    {
      id: exId,
      ejercicio_id: "e1",
      nombre: "Sentadilla",
      series: 3,
      repeticiones,
      descanso_segundos: 90,
      rpe_objetivo: null,
      tempo: "2-0-1-0",
      tempo_activo: false,
      force_rpe_required: false,
      notas: "",
      es_superserie: false,
      grupo_superserie: null,
      tipo_serie: "NORMAL",
    },
  ],
});

describe("GOZS-1062: Coach Studio — Editar rutina De alumnos, Guardar como plantilla y rangos '/'", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Biblioteca 'De alumnos': menú …", () => {
    it("muestra 'Editar' (lápiz) y 'Guardar como plantilla'; este último clona a Mis plantillas sin tocar al alumno", async () => {
      mocks.guardarRutinaComoPlantilla.mockResolvedValue("plantilla-nueva");
      mocks.fetchPlanesYArbolAfectado.mockResolvedValue({
        planes: [PLAN_ALUMNA],
        dias: [],
        ejerciciosEnRutina: [],
      });

      const { getByTestId, queryByTestId, container } = render(
        <RutinasLibrary initialDataset={buildDataset()} defaultSubTab="alumnos" />,
      );

      fireEvent.click(getByTestId("rutina-acciones-btn"));
      const editar = getByTestId(`menu-editar-${PLAN_ALUMNA.id}`);
      expect(editar.textContent).toContain("Editar");
      expect(editar.querySelector("svg")).toBeTruthy();
      expect(container.textContent).not.toMatch(/\bAbrir\b/);

      fireEvent.click(getByTestId(`menu-guardar-plantilla-${PLAN_ALUMNA.id}`));
      // Espera el flush real (guardar → recarga liviana → aviso), sin timers arbitrarios
      // Etapa 4: el aviso sale por el canal único de avisos (`toast`), no dentro de la biblioteca.
      const avisos = () => toastStore.getSnapshot().map((a) => String(a.message)).join(" ");
      await vi.waitFor(() => expect(avisos()).toContain("La rutina del alumno no cambió"));

      expect(mocks.guardarRutinaComoPlantilla).toHaveBeenCalledWith(PLAN_ALUMNA.id, "Hipertrofia Sofía (copia)");
      expect(mocks.fetchPlanesYArbolAfectado).toHaveBeenCalledWith(
        // GOZS-1667: el alcance lo decide la RLS; la recarga solo recibe los planes afectados.
        { planIdsAfectados: ["plantilla-nueva"] },
      );
      expect(mocks.fetchLiveDatasetFromSupabase).not.toHaveBeenCalled();
      expect(avisos()).toContain("Mis plantillas");
      expect(queryByTestId(`menu-editar-${PLAN_ALUMNA.id}`)).toBeNull(); // menú cerrado tras la acción
    });
  });

  describe("buildGuardarRutinaPayload", () => {
    it("edición in-place: envía solo los IDs persistidos (UUID) de días y ejercicios", () => {
      const p = buildGuardarRutinaPayload({
        planId: PLAN_ALUMNA.id,
        comoNueva: false,
        nombre: "R",
        comentarios: "",
        days: [dia(DIA_UUID, EJ_UUID), dia("builder-day-1", "be-1")],
      });
      expect(p.dias[0]).toMatchObject({ id: DIA_UUID });
      expect(p.dias[0]!.ejercicios[0]).toMatchObject({ id: EJ_UUID });
      expect(p.dias[1]).not.toHaveProperty("id");
      expect(p.dias[1]!.ejercicios[0]).not.toHaveProperty("id");
    });

    it("como nueva o sin plan no envía IDs", () => {
      const nueva = buildGuardarRutinaPayload({ planId: "p1", comoNueva: true, nombre: "R", comentarios: "", days: [dia(DIA_UUID, EJ_UUID)] });
      expect(nueva.dias[0]).not.toHaveProperty("id");
      const sinPlan = buildGuardarRutinaPayload({ comoNueva: false, nombre: "R", comentarios: "", days: [dia(DIA_UUID, EJ_UUID)] });
      expect(sinPlan.dias[0]!.ejercicios[0]).not.toHaveProperty("id");
    });

    it("modo plantilla: como_plantilla sin alumno_id ni como_nueva ni IDs", () => {
      const p = buildGuardarRutinaPayload({
        planId: PLAN_ALUMNA.id,
        comoNueva: false,
        comoPlantilla: true,
        nombre: "Hipertrofia Sofía (copia)",
        comentarios: "",
        alumnoId: ALUMNA.id,
        estado: "ACTIVO",
        days: [dia(DIA_UUID, EJ_UUID)],
      });
      expect(p).toMatchObject({ plan_id: PLAN_ALUMNA.id, como_plantilla: true, estado: "ACTIVO", nombre: "Hipertrofia Sofía (copia)" });
      expect(p).not.toHaveProperty("alumno_id");
      expect(p).not.toHaveProperty("como_nueva");
      expect(p.dias[0]).not.toHaveProperty("id");
    });
  });

  describe("Constructor Clásico y Tablero Semanal al editar una rutina de alumno", () => {
    const base = {
      isOpen: true,
      onClose: () => {},
      alumnoId: ALUMNA.id,
      alumnoNombre: ALUMNA.nombre_completo,
      planInicial: PLAN_ALUMNA,
      catalogoEjercicios: CATALOGO,
    };

    it("Clásico: indicador de alcance al alumno + botón 'Guardar como plantilla'", () => {
      const html = renderToStaticMarkup(<RoutineBuilderModal {...base} initialMode="modal" />);
      expect(html).toContain('data-testid="builder-scope-alumno"');
      expect(html).toContain("los cambios se aplican solo a esta rutina asignada");
      expect(html).toContain('data-testid="save-routine-as-template-btn"');
      expect(html).toContain("Guardar como plantilla");
    });

    it("Tablero Semanal: indicador de alcance al alumno + botón 'Guardar como plantilla'", () => {
      const html = renderToStaticMarkup(
        <RoutineBuilderWeeklyBoard isOpen catalogoEjercicios={CATALOGO} alumnoNombre={ALUMNA.nombre_completo} planInicial={PLAN_ALUMNA} />,
      );
      expect(html).toContain('data-testid="board-scope-alumno"');
      expect(html).toContain("los cambios se aplican solo a esta rutina asignada");
      expect(html).toContain('data-testid="board-save-as-template-btn"');
    });

    it("plantillas y modo solo lectura no muestran 'Guardar como plantilla'", () => {
      const plantilla = { ...PLAN_ALUMNA, alumno_id: null, tipo: "PLANTILLA" as const };
      expect(renderToStaticMarkup(<RoutineBuilderModal {...base} planInicial={plantilla} />)).not.toContain(
        "save-routine-as-template-btn",
      );
      expect(renderToStaticMarkup(<RoutineBuilderModal {...base} soloLectura />)).not.toContain(
        "save-routine-as-template-btn",
      );
    });

    it("Tablero Semanal: input de reps con placeholder y pista de rango '8/12'", () => {
      const html = renderToStaticMarkup(
        <RoutineBuilderWeeklyBoard
          isOpen
          catalogoEjercicios={CATALOGO}
          planInicial={PLAN_ALUMNA}
          days={[dia("d1", "x1", "8/12")]}
          selectedDayIdx={0}
        />,
      );
      expect(html).toContain('placeholder="10 · 10-8-6 · 8/12"');
      expect(html).toContain('data-testid="board-exercise-reps-range-hint-x1"');
      expect(html).toContain("Rango: 8 a 12 reps");
    });

    it("Tablero Semanal: rango invertido '12/8' muestra el error claro", () => {
      const html = renderToStaticMarkup(
        <RoutineBuilderWeeklyBoard
          isOpen
          catalogoEjercicios={CATALOGO}
          planInicial={PLAN_ALUMNA}
          days={[dia("d1", "x1", "12/8")]}
          selectedDayIdx={0}
        />,
      );
      expect(html).toContain('data-testid="board-exercise-reps-error-x1"');
      expect(html).toContain("Rango invertido");
    });
  });

  describe("validar-rutina: rango '/'", () => {
    it("pista para rango válido y mensaje claro para min > max", () => {
      expect(pistaRangoReps("8/12")).toBe("Rango: 8 a 12 reps");
      expect(pistaRangoReps("10")).toBeNull();
      expect(pistaRangoReps("12/8")).toBeNull();
      expect(mensajeErrorReps("8/12")).toBeNull();
      expect(mensajeErrorReps("12/8")).toBe(
        "Rango invertido: el mínimo (12) no puede superar al máximo (8). Ej. 8/12",
      );
      expect(mensajeErrorReps("10 8")).toMatch(/^Repeticiones:/);
      const { errores } = validarRutina({
        nombre: "R",
        days: [{ id: "d1", nombre: "Día 1", ejercicios: [{ id: "x1", series: 3, repeticiones: "12/8", descanso_segundos: 60, rpe_objetivo: null }] }],
      });
      expect(errores["ej.x1.reps"]).toContain("Rango invertido");
    });
  });
});
