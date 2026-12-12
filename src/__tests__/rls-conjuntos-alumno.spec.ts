import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { definirSuiteConjuntos, U } from "./helpers/rls-conjuntos";

/**
 * GOZS-1451 (T-30b, ADR-006): datos del alumno por conjuntos (actividades, cuestionario, historial de
 * dolor, consentimientos, errores, rachas) y el UPDATE de perfiles, donde la fila ES el alumno y
 * alcanza con comparar sus dos columnas de entrenador. Migraciones en `${MIGRATIONS_DIR}`.
 */
definirSuiteConjuntos(
  {
    migracion: "20261216150000_rls_conjuntos_alumno.sql",
    tablas: [
      "alumno_actividades",
      "alumno_cuestionario_inicial",
      "alumno_historial_dolor",
      "consentimientos_datos",
      "errores_app",
      "logros_racha",
      "perfiles",
    ],
    politicas: [
      "alumno_actividades.alumno_actividades_delete_staff",
      "alumno_actividades.alumno_actividades_insert_staff",
      "alumno_actividades.alumno_actividades_select",
      "alumno_actividades.alumno_actividades_update_staff",
      "alumno_cuestionario_inicial.alumno_cuestionario_inicial_select",
      "alumno_historial_dolor.alumno_historial_dolor_delete",
      "alumno_historial_dolor.alumno_historial_dolor_insert",
      "alumno_historial_dolor.alumno_historial_dolor_select",
      "alumno_historial_dolor.alumno_historial_dolor_update",
      "consentimientos_datos.consentimientos_datos_select",
      "errores_app.errores_app_select_staff",
      "logros_racha.logros_racha_select_alumno_o_entrenador",
      "perfiles.perfiles_update_propio_o_entrenador",
    ],
    consultasPlan: [
      `SELECT * FROM public.alumno_historial_dolor`,
      `SELECT * FROM public.alumno_actividades`,
      `SELECT * FROM public.errores_app`,
      `SELECT * FROM public.logros_racha`,
    ],
    anclas: [
      [U.COACH_A, "alumno_historial_dolor:select", 2],
      [U.APOYO, "alumno_historial_dolor:delete", 1],
      [U.AUX, "alumno_historial_dolor:select", 0],
      [U.ALUMNO_B, "alumno_historial_dolor:insert:0:A", "42501"],
      [U.COACH_A, "errores_app:select", 2],
      [U.ADMIN, "perfiles:update", 11],
      [U.COACH_A, "perfiles:update", 3], // él, A y D
      [U.APOYO, "perfiles:update", 2], // él y A
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
);
