import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { definirSuiteConjuntos, U } from "./helpers/rls-conjuntos";

/**
 * GOZS-1451 (T-30b, ADR-006): chat y alertas por conjuntos. `es_entrenador_de(alumno_id)` por fila
 * pasa a `alumno_id IN (SELECT private.mis_alumnos())` en conversaciones, mensajes y alertas.
 * Migraciones en `${MIGRATIONS_DIR}`.
 */
definirSuiteConjuntos(
  {
    migracion: "20261216140000_rls_conjuntos_comunicacion.sql",
    tablas: ["conversaciones", "mensajes", "alertas_entrenador"],
    politicas: [
      "alertas_entrenador.alertas_entrenador_insert",
      "alertas_entrenador.alertas_entrenador_select",
      "alertas_entrenador.alertas_entrenador_update",
      "conversaciones.conversaciones_insert_participantes",
      "conversaciones.conversaciones_select_participantes",
      "conversaciones.conversaciones_update_participantes",
      "mensajes.mensajes_insert_participantes",
      "mensajes.mensajes_select_participantes",
      "mensajes.mensajes_update_participantes",
    ],
    consultasPlan: [`SELECT * FROM public.conversaciones`, `SELECT * FROM public.mensajes`, `SELECT * FROM public.alertas_entrenador`],
    anclas: [
      [U.COACH_A, "mensajes:select", 4], // A y D
      [U.APOYO, "conversaciones:select", 2], // A (apoyo) y B (responsable)
      [U.APOYO, "mensajes:select", 2], // solo A: ser responsable de B no abre sus mensajes
      [U.AUX, "mensajes:select", 0],
      [U.ALUMNO_A, "mensajes:insert:0:A", 1],
      [U.ALUMNO_A, "mensajes:insert:0:B", "42501"],
      [U.ALUMNO_A, "alertas_entrenador:insert:1:A", "42501"], // el alumno no crea alertas ALTA
      [U.COACH_B, "alertas_entrenador:update", "42501"],
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
);
