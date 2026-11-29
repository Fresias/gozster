import { sembrarPlanAlumno } from "./helpers/plan-alumno-seed";
/**
 * ============================================================================
 * GOZSter Unit & Acceptance Tests: Botón de Notas del Ejercicio en la App Móvil
 * Archivo: src/__tests__/athlete-exercise-notes-button.spec.ts
 * Issue: GOZS-280
 * ============================================================================
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { ExerciseNotesModal } from "@/components/athlete/exercise-notes-modal";
import { useAthleteStore, type LiveWorkoutExercise } from "@/store/use-athlete-store";
import { SINT_ALUMNOS } from "@/__tests__/helpers/datos-sinteticos";

describe("GOZS-280: Botón de notas del ejercicio junto a técnica y reporte", () => {
  beforeEach(() => {
    useAthleteStore.getState().resetSessionToDefaults();
  });

  describe("Criterio 1: Presencia del botón cuando el ejercicio tiene notas y ausencia cuando no tiene", () => {
    const ejercicioActivoPath = path.resolve(__dirname, "../components/athlete/ejercicio-activo.tsx");
    const ejercicioActivoContent = fs.readFileSync(ejercicioActivoPath, "utf-8");

    it("ejercicio-activo.tsx debe importar ExerciseNotesModal (FE-05)", () => {
      expect(ejercicioActivoContent).toContain('import { ExerciseNotesModal } from "@/components/athlete/exercise-notes-modal"');
    });

    it("el botón de indicaciones se ubica en la barra de herramientas junto a video y el reporte de molestia en el ejercicio (02-pantallas.md §3)", () => {
      expect(ejercicioActivoContent).toContain("exercise-notes-btn-${ej.id}");
      expect(ejercicioActivoContent).toContain('aria-label="Indicaciones del ejercicio"');

      const notesButtonIdx = ejercicioActivoContent.indexOf("exercise-notes-btn-${ej.id}");
      const videoButtonIdx = ejercicioActivoContent.indexOf("demo-technique-btn-${ej.id}");
      const painReportIdx = ejercicioActivoContent.indexOf("exercise-pain-report-btn-${ej.id}");

      expect(notesButtonIdx).toBeGreaterThan(0);
      expect(videoButtonIdx).toBeGreaterThan(notesButtonIdx);
      expect(painReportIdx).toBeGreaterThan(videoButtonIdx);
    });

    it("GOZS-949: el video vive en .a-tools justo antes de reportar molestia, solo si existe y fuera de SS; sin duplicado junto a 'Serie X de Y'", () => {
      expect(ejercicioActivoContent).toContain("Boolean(ej.url_video?.trim()) && !esCicloSS && (");
      expect(ejercicioActivoContent).not.toContain("!(abierta && serie)");

      // Un único botón de video por ejercicio individual, dentro de .a-tools.
      const ocurrencias = ejercicioActivoContent.split("demo-technique-btn-${ej.id}").length - 1;
      expect(ocurrencias).toBe(1);
      const toolsIdx = ejercicioActivoContent.indexOf('className="a-tools"');
      const videoIdx = ejercicioActivoContent.indexOf("demo-technique-btn-${ej.id}");
      const painIdx = ejercicioActivoContent.indexOf("exercise-pain-report-btn-${ej.id}");
      expect(toolsIdx).toBeGreaterThan(0);
      expect(videoIdx).toBeGreaterThan(toolsIdx);
      expect(painIdx).toBeGreaterThan(videoIdx);
      // Entre el video y el reporte de molestia no queda ningún otro botón (p. ej. el chip de descanso).
      const entre = ejercicioActivoContent.slice(videoIdx, painIdx);
      expect(entre.match(/<button/g)?.length ?? 0).toBe(1);

      const pillIdx = ejercicioActivoContent.indexOf("Serie {serie.numero_serie} de {ej.series.length}");
      expect(pillIdx).toBeGreaterThan(0);
      const tras = ejercicioActivoContent.slice(pillIdx, pillIdx + 600);
      expect(tras).not.toContain("demo-technique-btn");
      expect(tras).not.toContain('aria-label="Video del ejercicio"');

      // En ciclo SS el video es por ejercicio (item), no en la barra superior.
      expect(ejercicioActivoContent).toContain("demo-technique-btn-${item.id}");
    });

    it("el botón de notas solo se renderiza con condición booleana si existen notas o comentario", () => {
      // GIVEN un ejercicio con notas THEN aparece el botón; sin notas no aparece
      expect(ejercicioActivoContent).toContain(
        "Boolean(ej.notas?.trim() || ej.comentario?.trim())"
      );
    });

    it("ejercicio-activo.tsx debe incluir el modal ExerciseNotesModal renderizado condicionalmente", () => {
      expect(ejercicioActivoContent).toContain("<ExerciseNotesModal");
      expect(ejercicioActivoContent).toContain("exercise={notesExercise}");
      expect(ejercicioActivoContent).toContain("isOpen");
      expect(ejercicioActivoContent).toContain("onClose={() => setNotesExercise(null)}");
    });
  });

  describe("Criterio 2: Componente ExerciseNotesModal (apertura y contenido)", () => {
    const mockExerciseWithNotes: LiveWorkoutExercise = {
      id: "ej-test-1",
      nombre: "Sentadilla Trasera con Barra",
      musculos_principales: ["Cuádriceps", "Glúteos"],
      descanso_segundos: 90,
      rpe_objetivo: 8,
      repeticiones_objetivo: "6-8",
      series: [],
      notas: "Mantener el pecho erguido y bajar hasta 90 grados.",
      comentario: null,
    };

    const mockExerciseWithoutNotes: LiveWorkoutExercise = {
      id: "ej-test-2",
      nombre: "Press Militar",
      musculos_principales: ["Deltoides"],
      descanso_segundos: 60,
      rpe_objetivo: 8,
      repeticiones_objetivo: "10",
      series: [],
      notas: null,
      comentario: null,
    };

    it("no debe renderizar nada si isOpen es false o exercise es null", () => {
      const htmlClosed = renderToStaticMarkup(
        createElement(ExerciseNotesModal, {
          exercise: mockExerciseWithNotes,
          isOpen: false,
          onClose: () => {},
        })
      );
      expect(htmlClosed).toBe("");

      const htmlNullExercise = renderToStaticMarkup(
        createElement(ExerciseNotesModal, {
          exercise: null,
          isOpen: true,
          onClose: () => {},
        })
      );
      expect(htmlNullExercise).toBe("");
    });

    it("debe renderizar el modal con rol dialog y contenido accesible cuando isOpen es true", () => {
      const html = renderToStaticMarkup(
        createElement(ExerciseNotesModal, {
          exercise: mockExerciseWithNotes,
          isOpen: true,
          onClose: () => {},
        })
      );

      expect(html).toContain('role="dialog"');
      expect(html).toContain('aria-modal="true"');
      expect(html).toContain('data-testid="exercise-notes-modal"');
      expect(html).toContain("Sentadilla Trasera con Barra");
      expect(html).toContain("Cuádriceps, Glúteos");
      expect(html).toContain("Mantener el pecho erguido y bajar hasta 90 grados.");
      expect(html).toContain('data-testid="exercise-notes-content"');
      expect(html).toContain('data-testid="close-notes-modal-btn"');
      expect(html).toContain('data-testid="return-to-workout-from-notes-btn"');
    });

    it("debe mostrar notas de biblioteca si provienen de comentario", () => {
      const exerciseWithLibraryNotes: LiveWorkoutExercise = {
        ...mockExerciseWithoutNotes,
        comentario: "Técnica estricta: codos a 45 grados sin balancear el torso.",
      };

      const html = renderToStaticMarkup(
        createElement(ExerciseNotesModal, {
          exercise: exerciseWithLibraryNotes,
          isOpen: true,
          onClose: () => {},
        })
      );

      expect(html).toContain("Técnica estricta: codos a 45 grados sin balancear el torso.");
      expect(html).toContain("Indicaciones del ejercicio");
      expect(html).toContain("Volver al ejercicio");
    });

    it("debe mostrar tanto notas del coach como de biblioteca (De la biblioteca) si ambas están presentes y difieren", () => {
      const exerciseWithBoth: LiveWorkoutExercise = {
        ...mockExerciseWithNotes,
        notas: "Foco en tempo 3-1-0 en las primeras dos series.",
        comentario: "Configuración: Pies al ancho de hombros, barra apoyada en trapecios.",
      };

      const html = renderToStaticMarkup(
        createElement(ExerciseNotesModal, {
          exercise: exerciseWithBoth,
          isOpen: true,
          onClose: () => {},
        })
      );

      expect(html).toContain("Foco en tempo 3-1-0 en las primeras dos series.");
      expect(html).toContain("De la biblioteca");
      expect(html).toContain("Configuración: Pies al ancho de hombros, barra apoyada en trapecios.");
    });

    it("formatea Pasos, Puntos clave, Errores comunes y Tempo y respiración con parseIndicaciones (D-49)", () => {
      const structured: LiveWorkoutExercise = {
        ...mockExerciseWithoutNotes,
        notas: [
          "Consejo inicial.",
          "Pasos:",
          "1. Barra apoyada en los trapecios.",
          "2. Bajá controlado.",
          "Puntos clave:",
          "- Rodillas hacia afuera.",
          "Errores comunes:",
          "- Despegar los talones.",
          "Tempo: 3-1-X-1",
          "Respiración: inspirá arriba y soltá al subir.",
        ].join("\n"),
      };

      const html = renderToStaticMarkup(
        createElement(ExerciseNotesModal, {
          exercise: structured,
          isOpen: true,
          onClose: () => {},
        })
      );

      expect(html).toContain("Consejo inicial.");
      expect(html).toContain("Pasos");
      expect(html).toContain("a-steps");
      expect(html).toContain("Barra apoyada en los trapecios.");
      expect(html).toContain("Puntos clave");
      expect(html).toContain("Rodillas hacia afuera.");
      expect(html).toContain("Errores comunes");
      expect(html).toContain("a-err");
      expect(html).toContain("Despegar los talones.");
      expect(html).toContain("Tempo y respiración");
      expect(html).toContain("3-1-X-1");
      expect(html).toContain("inspirá arriba y soltá al subir.");
    });
  });

  describe("Criterio 3: Integración de notas en el store de la app de atletas (useAthleteStore)", () => {
    it("los ejercicios de la sesión por defecto deben tener notas disponibles", () => {
      const session = useAthleteStore.getState().currentSession;
      expect(session.ejercicios.length).toBeGreaterThan(0);

      const ejercicioConNotas = session.ejercicios.find((e) => Boolean(e.notas || e.comentario));
      expect(ejercicioConNotas).toBeDefined();
      expect(ejercicioConNotas?.notas || ejercicioConNotas?.comentario).toBeTruthy();
    });

    it("loadStudentSession debe preservar y mapear las notas del constructor y de biblioteca", () => {
      const alumno = SINT_ALUMNOS[0];
      expect(alumno).toBeDefined();
      if (!alumno) return;

      sembrarPlanAlumno(alumno.id);
      const ok = useAthleteStore.getState().loadStudentSession(alumno.id);
      expect(ok).toBe(true);

      const session = useAthleteStore.getState().currentSession;
      expect(session.ejercicios.length).toBeGreaterThan(0);

      // Cada ejercicio debe exponer su contrato LiveWorkoutExercise con notas
      for (const ej of session.ejercicios) {
        expect(ej.id).toBeDefined();
        expect(ej.nombre).toBeDefined();
        // Las notas pueden ser string o null
        expect(ej.notas === null || typeof ej.notas === "string").toBe(true);
      }
    });
  });
});
