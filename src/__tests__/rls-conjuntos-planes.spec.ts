import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { definirSuiteConjuntos, U } from "./helpers/rls-conjuntos";

/**
 * GOZS-1451 (T-30b, ADR-006): planes por conjuntos. `es_entrenador_de(alumno_id)` por fila pasa a
 * `alumno_id IN (SELECT private.mis_alumnos())` en planes, días, ejercicios en rutina y sustituciones.
 * `plan_compartido_conmigo` se mantiene: solo se evalúa en plantillas (alumno_id NULL).
 * Migraciones en `${MIGRATIONS_DIR}`.
 */
definirSuiteConjuntos(
  {
    migracion: "20261216130000_rls_conjuntos_planes.sql",
    tablas: ["planes_entrenamiento", "dias_rutina", "ejercicios_en_rutina", "sustituciones_ejercicios"],
    politicas: [
      "dias_rutina.dias_rutina_insert_entrenador",
      "dias_rutina.dias_rutina_select_acceso_plan",
      "dias_rutina.dias_rutina_update_entrenador",
      "ejercicios_en_rutina.ejercicios_en_rutina_insert_entrenador",
      "ejercicios_en_rutina.ejercicios_en_rutina_select_acceso_plan",
      "ejercicios_en_rutina.ejercicios_en_rutina_update_entrenador",
      "planes_entrenamiento.planes_insert_entrenador_o_admin",
      "planes_entrenamiento.planes_select_alumno_o_entrenador",
      "planes_entrenamiento.planes_update_entrenador_o_admin",
      "sustituciones_ejercicios.sustituciones_ejercicios_insert",
      "sustituciones_ejercicios.sustituciones_ejercicios_select",
    ],
    consultasPlan: [
      `SELECT * FROM public.planes_entrenamiento`,
      `SELECT * FROM public.dias_rutina`,
      `SELECT * FROM public.ejercicios_en_rutina`,
      `SELECT * FROM public.sustituciones_ejercicios`,
    ],
    anclas: [
      [U.COACH_A, "planes_entrenamiento:select", 3], // A, D y la plantilla compartida
      [U.APOYO, "planes_entrenamiento:select", 1],
      [U.AUX, "planes_entrenamiento:select", 0],
      [U.ALUMNO_A, "ejercicios_en_rutina:select", 1],
      [U.COACH_A, "ejercicios_en_rutina:update", 2],
      [U.APOYO, "dias_rutina:insert:0:A", 1],
      [U.APOYO, "dias_rutina:insert:0:D", "42501"],
      [U.COACH_A, "sustituciones_ejercicios:insert:0:B", "42501"],
      [U.APOYO, "sustituciones_ejercicios:select", 2], // la de A y la de B que él registró
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
);
