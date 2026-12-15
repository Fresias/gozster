import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { definirSuiteConjuntos, U } from "./helpers/rls-conjuntos";

/**
 * GOZS-1451 (T-30b, ADR-006): reservas y feedback de clase por conjuntos. `es_entrenador_de` por fila
 * pasa a `alumno_id IN (SELECT private.mis_alumnos())`; `es_profesor_de_clase` se mantiene (el
 * benchmark no lo muestra caro). Migraciones en `${MIGRATIONS_DIR}`.
 */
definirSuiteConjuntos(
  {
    migracion: "20261216160000_rls_conjuntos_clases.sql",
    tablas: ["reservas", "feedback_clase"],
    politicas: ["feedback_clase.feedback_clase_select", "reservas.reservas_select_alumno_o_entrenador"],
    consultasPlan: [`SELECT * FROM public.reservas`, `SELECT * FROM public.feedback_clase`],
    anclas: [
      [U.COACH_A, "reservas:select", 4], // A y D en las dos clases
      [U.COACH_B, "reservas:select", 5], // B en la clase 2 + las 4 de su clase 1
      [U.APOYO, "feedback_clase:select", 5], // A en la clase 1 + las 4 de su clase 2
      [U.AUX, "reservas:select", 0],
      [U.ALUMNO_A, "reservas:select", 2],
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
);
