import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { como, definirSuiteConjuntos, F, U } from "./helpers/rls-conjuntos";

/**
 * OPT-17 parte A1 (GOZS-1648): `planes_select_alumno_o_entrenador` deja de llamar a
 * `plan_compartido_conmigo(id)` por fila y usa `id IN (SELECT private.planes_compartidos_conmigo())`.
 * Días y ejercicios en rutina no cambian de policy (A2 queda fuera), pero leen planes en su EXISTS:
 * su foto también tiene que quedar idéntica. Migraciones en `${MIGRATIONS_DIR}`.
 *
 * Trampas sembradas: ALUMNO_A figura como `profesor_id` en `planes_compartidos` de la plantilla (no la
 * tiene que ver: la regla exige staff), ALUMNO_D está VENCIDA y ALUMNO_B en BAJA_ADMINISTRATIVA (ven su
 * día y ningún ejercicio).
 */
const SEMILLA = `
  SET session_replication_role = replica;
  INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ('${F.PLANTILLA}', '${U.ALUMNO_A}', '${U.COACH_B}');
  UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = '${U.ALUMNO_D}';
  UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = '${U.ALUMNO_B}';
  SET session_replication_role = origin;
`;

definirSuiteConjuntos(
  {
    migracion: "20261231140000_opt17_rls_conjuntos_planes_estado_cuota.sql",
    tablas: ["planes_entrenamiento", "dias_rutina", "ejercicios_en_rutina"],
    politicas: ["planes_entrenamiento.planes_select_alumno_o_entrenador"],
    consultasPlan: [`SELECT * FROM public.planes_entrenamiento`],
    semillaExtra: SEMILLA,
    anclas: [
      [U.COACH_A, "planes_entrenamiento:select", 3], // A, D y la plantilla compartida
      [U.COACH_B, "planes_entrenamiento:select", 2], // B y su plantilla
      [U.APOYO, "planes_entrenamiento:select", 1],
      [U.AUX, "planes_entrenamiento:select", 0],
      [U.ADMIN, "planes_entrenamiento:select", 8], // los 5 sembrados + las plantillas genéricas de las migraciones
      [U.COACH_A, "dias_rutina:select", 3],
      [U.COACH_A, "ejercicios_en_rutina:select", 3],
      [U.ALUMNO_A, "planes_entrenamiento:select", 1], // en planes_compartidos, pero no es staff
      [U.ALUMNO_A, "dias_rutina:select", 1],
      [U.ALUMNO_A, "ejercicios_en_rutina:select", 1],
      [U.ALUMNO_D, "dias_rutina:select", 1], // VENCIDA: ve su día...
      [U.ALUMNO_D, "ejercicios_en_rutina:select", 0], // ...y ningún ejercicio
      [U.ALUMNO_B, "dias_rutina:select", 1], // BAJA_ADMINISTRATIVA
      [U.ALUMNO_B, "ejercicios_en_rutina:select", 0],
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
  ({ db }) => {
    it("GIVEN un ALUMNO en planes_compartidos WHEN lee planes THEN no ve la plantilla ajena", async () => {
      const ids = await como(db(), U.ALUMNO_A, async () =>
        (await db().query<{ id: string }>(`SELECT id FROM public.planes_entrenamiento ORDER BY id`)).rows.map((r) => r.id),
      );
      expect(ids).toEqual([F.plan(0)]);
      const compartidos = await como(db(), U.ALUMNO_A, async () =>
        (await db().query(`SELECT private.planes_compartidos_conmigo()`)).rows.length,
      );
      expect(compartidos).toBe(0);
    });

    it("GIVEN el entrenador con quien se compartió WHEN pide el conjunto THEN recibe la plantilla", async () => {
      const ids = await como(db(), U.COACH_A, async () =>
        (await db().query<{ id: string }>(`SELECT private.planes_compartidos_conmigo() AS id`)).rows.map((r) => r.id),
      );
      expect(ids).toEqual([F.PLANTILLA]);
    });

    it("GIVEN planes_compartidos_conmigo() THEN es STABLE, SECURITY DEFINER, search_path vacío y sin EXECUTE para anon", async () => {
      const [fn] = (
        await db().query<{ provolatile: string; prosecdef: boolean; proconfig: string[] | null; anon: boolean }>(`
          SELECT p.provolatile, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'private' AND p.proname = 'planes_compartidos_conmigo'`)
      ).rows;
      expect(fn).toEqual({ provolatile: "s", prosecdef: true, proconfig: ['search_path=""'], anon: false });
    });

    it("GIVEN la policy de planes WHEN se lee THEN ya no llama a plan_compartido_conmigo por fila", async () => {
      const [p] = (
        await db().query<{ qual: string }>(
          `SELECT qual FROM pg_policies WHERE tablename = 'planes_entrenamiento' AND policyname = 'planes_select_alumno_o_entrenador'`,
        )
      ).rows;
      expect(p!.qual).not.toMatch(/plan_compartido_conmigo\(/);
      expect(p!.qual).toMatch(/planes_compartidos_conmigo\(\)/);
    });
  },
);
