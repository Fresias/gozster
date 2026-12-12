import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { como, definirSuiteConjuntos, U } from "./helpers/rls-conjuntos";

/**
 * GOZS-1451 (T-30b, ADR-006): finanzas por conjuntos. `es_entrenador_financiero_de(alumno_id)` por
 * fila pasa a `alumno_id IN (SELECT private.mis_alumnos_finanzas())`: el mismo conjunto (titular,
 * apoyo y, para el auxiliar, los alumnos del ADMIN que lo tiene asignado), solo con permiso financiero.
 * Migraciones en `${MIGRATIONS_DIR}`.
 */
definirSuiteConjuntos(
  {
    migracion: "20261216170000_rls_conjuntos_finanzas.sql",
    tablas: ["cobros", "contrataciones", "pagos", "auditoria_cambios"],
    politicas: [
      "auditoria_cambios.auditoria_cambios_select_staff",
      "cobros.cobros_insert_entrenador_o_admin",
      "cobros.cobros_select_alumno_o_entrenador",
      "contrataciones.contrataciones_insert_entrenador_o_admin",
      "contrataciones.contrataciones_select_alumno_o_entrenador",
      "contrataciones.contrataciones_update_entrenador_o_admin",
      "pagos.pagos_select_alumno_o_entrenador",
    ],
    consultasPlan: [
      `SELECT * FROM public.cobros`,
      `SELECT * FROM public.pagos`,
      `SELECT * FROM public.contrataciones`,
      `SELECT * FROM public.auditoria_cambios`,
    ],
    anclas: [
      [U.ADMIN, "cobros:select", 4],
      [U.COACH_A, "cobros:select", 2], // A y D
      [U.COACH_B, "cobros:select", 0], // sin permiso financiero
      [U.APOYO, "cobros:select", 1], // apoyo de A, con permiso
      [U.AUX, "cobros:select", 1], // C, alumno del ADMIN
      [U.AUX_SIN, "cobros:select", 0],
      [U.ALUMNO_A, "cobros:select", 1],
      [U.COACH_A, "contrataciones:update", 2],
      [U.COACH_A, "cobros:insert:0:A", 1],
      // Sin acceso, el trigger que valida la contratación no la ve (RLS) y corta con 23514 antes del WITH CHECK.
      [U.COACH_A, "cobros:insert:0:B", "23514"],
      [U.AUX, "cobros:insert:0:C", 1],
      [U.AUX_SIN, "cobros:insert:0:C", "23514"],
      [U.ALUMNO_A, "cobros:insert:0:A", "42501"],
      [U.COACH_A, "auditoria_cambios:select", 11], // A y D (5 entidades c/u) + la plantilla (sin alumno: la ve todo entrenador)
      [U.APOYO, "auditoria_cambios:select", 6], // las 5 de A + la fila que él autorizó
      [U.AUX_SIN, "auditoria_cambios:select", 0],
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
  ({ db }) => {
    it("GIVEN mis_alumnos_finanzas() THEN es STABLE, SECURITY DEFINER, con search_path vacío y el conjunto de cada rol", async () => {
      const [fn] = (
        await db().query<{ provolatile: string; prosecdef: boolean; proconfig: string[] | null }>(`
          SELECT p.provolatile, p.prosecdef, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'private' AND p.proname = 'mis_alumnos_finanzas'`)
      ).rows;
      expect(fn).toEqual({ provolatile: "s", prosecdef: true, proconfig: ['search_path=""'] });
      const conjunto = (uid: string) =>
        como(db(), uid, async () =>
          (await db().query<{ id: string }>(`SELECT private.mis_alumnos_finanzas() AS id ORDER BY 1`)).rows.map((r) => r.id),
        );
      expect(await conjunto(U.COACH_A)).toEqual([U.ALUMNO_A, U.ALUMNO_D].sort());
      expect(await conjunto(U.APOYO)).toEqual([U.ALUMNO_A]);
      // Como `es_entrenador_financiero_de`: "los perfiles del ADMIN que me tiene asignado" incluye al propio
      // auxiliar y a sus pares; no abre dinero de nadie más porque solo los alumnos tienen cobros.
      expect(await conjunto(U.AUX)).toEqual([U.ALUMNO_C, U.AUX, U.AUX_SIN].sort());
      expect(await conjunto(U.AUX_SIN)).toEqual([]);
      expect(await conjunto(U.COACH_B)).toEqual([]);
      expect(await conjunto(U.ALUMNO_A)).toEqual([]);
    });
  },
);
