import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState(),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});
import { StudioShell } from "@/components/coach/studio-shell";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import { AthletePreviewModal } from "@/components/coach/athlete-preview-modal";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { useAthleteStore } from "@/store/use-athlete-store";
import {
  SINT_ALUMNOS,
  SINT_PLANES,
  SINT_DIAS,
  SINT_EJERCICIOS,
  SINT_EJERCICIOS_RUTINA,
} from "@/__tests__/helpers/datos-sinteticos";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

const mockDataset: LiveSupabaseDataset = {
  alumnos: SINT_ALUMNOS,
  planes: SINT_PLANES,
  dias: SINT_DIAS,
  ejerciciosEnRutina: SINT_EJERCICIOS_RUTINA,
  ejercicios: SINT_EJERCICIOS,
};

describe("GOZS-345: Rutinas 2x1 a Pantalla Completa, Simulador Atleta y Recordatorio de Peso", () => {
  describe("1. Rutinas 2x1 en Pantalla Completa & Sidebar Unificado", () => {
    it("elimina el botón modal flotante aislado del sidebar y deja una única sección 'Rutinas & Constructor'", () => {
      const secciones = fs.readFileSync(path.resolve(__dirname, "../lib/secciones-studio.ts"), "utf-8");
      const shellSource = fs.readFileSync(
        path.resolve(__dirname, "../components/coach/studio-shell.tsx"),
        "utf-8",
      );

      // No debe existir el botón aislado con setRoutineBuilderOpen(true)
      expect(shellSource).not.toContain("setRoutineBuilderOpen(true)");

      // Debe existir el enlace unificado a /studio/rutinas con Rutinas
      expect(secciones).toContain('ruta: "/studio/rutinas"');
      expect(secciones).toContain('rotulo: "Rutinas"');
      expect(secciones).toContain('testId: "sidebar-routine-builder-btn"');
    });

    it("RutinasLibrary renderiza los tabs principales 2x1 (Tab 1 Biblioteca & Plantillas, Tab 2 Constructor Visual)", () => {
      const html = renderToStaticMarkup(
        createElement(RutinasLibrary, { initialDataset: mockDataset }),
      );

      // Tabs 2x1 principales
      expect(html).toContain('data-testid="rutinas-main-nav-tabs"');
      expect(html).toContain("Biblioteca &amp; Plantillas");
      expect(html).toContain("Constructor visual");
      expect(html).toContain('data-testid="tab-biblioteca-plantillas"');
      expect(html).toContain('data-testid="tab-constructor-visual"');
      expect(html).toMatch(/Plantillas <span[^>]*>\d+<\/span>/);
    });
  });

  describe("2. Modo Previsualización / Impersonación de Atleta para Coach", () => {
    it("renderiza el simulador móvil con banner de modo entrenador para un alumno", () => {
      const alumnoSintetico = SINT_ALUMNOS.find((a) =>
        a.nombre_completo.includes("Sintetico 1"),
      )!;

      const html = renderToStaticMarkup(
        createElement(AthletePreviewModal, {
          isOpen: true,
          alumnoId: alumnoSintetico.id,
          alumnoNombre: alumnoSintetico.nombre_completo,
          onClose: () => {},
          dataset: mockDataset,
        }),
      );

      // Banner superior con el texto exacto requerido
      expect(html).toContain('data-testid="banner-modo-entrenador"');
      expect(html).toContain("Modo Entrenador: Vista previa de");
      expect(html).toContain("Alumno Sintetico 1");
      expect(html).toContain("Volver a Studio");
      expect(html).toContain('data-testid="return-to-studio-btn"');

      // Marco de dispositivo móvil
      expect(html).toContain('data-testid="mobile-device-frame"');
      expect(html).toContain("GOZSter");
      expect(html).toContain("Athlete");

      // Rutina y días del alumno
      expect(html).toContain("Plan sintetico 1");
      expect(html).toContain('data-testid="preview-dias-list"');
      expect(html).toContain("descanso");
    });

    it("CoachStudioView incluye control de vista previa rápida de alumno", () => {
      const viewSource = fs.readFileSync(
        path.resolve(__dirname, "../components/coach/coach-studio-view.tsx"),
        "utf-8",
      );

      expect(viewSource).toContain('data-testid="preview-athlete-control"');
      expect(viewSource).toContain('data-testid="preview-athlete-select"');
      expect(viewSource).toContain('data-testid="preview-athlete-btn"');
      expect(viewSource).toContain("AthletePreviewModal");
    });
  });

  describe("3. Recordatorio Mensual de Peso Corporal (kg puro)", () => {
    it("GOZS-1642 · muestra tarjeta sutil cuando el alumno tiene 60 días o más sin actualizar peso", () => {
      // Mock de alumno con el último cambio del perfil hace 61 días (umbral de 60, GOZS-1642).
      const hace61Dias = new Date(Date.now() - 61 * 24 * 60 * 60 * 1000).toISOString();
      const mockAlumno: Perfil = {
        id: "test-alumno-peso",
        nombre_completo: "Santiago Gómez",
        email: "santi@gozster.local",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        profesor_asignado_id: null,
        fecha_baja: null,
        created_at: hace61Dias,
        updated_at: hace61Dias,
        peso_corporal_kg: 72.0,
      };

      useAthleteStore.setState({
        planAlumno: {
          alumnos: [mockAlumno],
          planes: [
            {
              id: "plan-test",
              nombre: "Plan Fuerza Test",
              alumno_id: mockAlumno.id,
              profesor_id: "prof-1",
              estado: "ACTIVO",
              comentarios: null,
              fecha_inicio: hace61Dias,
              fecha_fin: null,
              created_at: hace61Dias,
              updated_at: hace61Dias,
            },
          ],
          dias: [],
          ejerciciosEnRutina: [],
          ejercicios: [],
        },
      });

      const html = renderToStaticMarkup(createElement(InicioMisDias));

      expect(html).toContain('data-testid="recordatorio-peso-card"');
      expect(html).toContain(
        "Actualizá tu peso corporal para calibrar tus marcas de fuerza (kg)",
      );
      expect(html).toContain('data-testid="input-peso-corporal"');
      expect(html).toContain('data-testid="btn-guardar-peso-corporal"');
      expect(html).toContain("kg");
    });

    it("GOZS-1642 · no muestra el recordatorio a los 45 días (antes del umbral de 60)", () => {
      // 45 días: con el umbral viejo de 30 se mostraba; con el de 60 todavía no.
      const hace45Dias = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
      const mockAlumnoAlDia: Perfil = {
        id: "test-alumno-aldia",
        nombre_completo: "Lucas Varela",
        email: "lucas@gozster.local",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        profesor_asignado_id: null,
        fecha_baja: null,
        created_at: hace45Dias,
        updated_at: hace45Dias,
        peso_corporal_kg: 80.5,
      };

      useAthleteStore.setState({
        planAlumno: {
          alumnos: [mockAlumnoAlDia],
          planes: [
            {
              id: "plan-test-2",
              nombre: "Plan Hipertrofia Test",
              alumno_id: mockAlumnoAlDia.id,
              profesor_id: "prof-1",
              estado: "ACTIVO",
              comentarios: null,
              fecha_inicio: hace45Dias,
              fecha_fin: null,
              created_at: hace45Dias,
              updated_at: hace45Dias,
            },
          ],
          dias: [],
          ejerciciosEnRutina: [],
          ejercicios: [],
        },
      });

      const html = renderToStaticMarkup(createElement(InicioMisDias));

      expect(html).not.toContain('data-testid="recordatorio-peso-card"');
      expect(html).not.toContain(
        "Actualizá tu peso corporal para calibrar tus marcas de fuerza (kg)",
      );
    });

    // GOZS-1666 (nota de QA en #1165): 45 y 61 días también pasarían con un umbral de 50. Estos dos casos
    // fijan el borde exacto de 60: un umbral de 50 muestra a los 59 y uno de 61 no muestra a los 60.
    it.each([
      { etiqueta: "59 días y 23 h", horas: 59 * 24 + 23, muestra: false },
      { etiqueta: "60 días y 1 h", horas: 60 * 24 + 1, muestra: true },
    ])("GOZS-1666 · borde del umbral: a los $etiqueta muestra=$muestra", ({ horas, muestra }) => {
      const fecha = new Date(Date.now() - horas * 60 * 60 * 1000).toISOString();
      const alumno: Perfil = {
        id: "test-alumno-borde",
        nombre_completo: "Ana Borde",
        email: "ana@gozster.local",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        profesor_asignado_id: null,
        fecha_baja: null,
        created_at: fecha,
        updated_at: fecha,
        peso_corporal_kg: 65,
      };
      useAthleteStore.setState({
        planAlumno: {
          alumnos: [alumno],
          planes: [
            {
              id: "plan-borde",
              nombre: "Plan Borde",
              alumno_id: alumno.id,
              profesor_id: "prof-1",
              estado: "ACTIVO",
              comentarios: null,
              fecha_inicio: fecha,
              fecha_fin: null,
              created_at: fecha,
              updated_at: fecha,
            },
          ],
          dias: [],
          ejerciciosEnRutina: [],
          ejercicios: [],
        },
      });

      const html = renderToStaticMarkup(createElement(InicioMisDias));

      expect(html.includes('data-testid="recordatorio-peso-card"')).toBe(muestra);
    });
  });
});
