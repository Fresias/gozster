import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aplicarMigracion } from "./helpers/pglite-migrada";
import { como, crearDbPrevia, F, sqlMigracion, U, USUARIOS } from "./helpers/rls-conjuntos";

/**
 * OPT-17 parte B (GOZS-1648): `private.perfiles_estado_cuota_visibles()` (alcance de `v_estado_alumno`)
 * deja de llamar a `es_entrenador_financiero_de(p.id)` por perfil y usa
 * `es_admin() OR p.id IN mis_alumnos_finanzas()`. Compara, por rol, los ids que devuelven la función y la
 * vista antes y después de la migración, y que la lectura de un plan del alumno no usa más buffers.
 */
const MIGRACION = "20261231140000_opt17_rls_conjuntos_planes_estado_cuota.sql";

// Alumno VENCIDA y alumno en BAJA_ADMINISTRATIVA, como pide el escenario. Más 1.500 planes (con 4 días
// c/u) de otro alumno: con 8 planes el planner convierte el EXISTS de la policy de días en un hashed
// SubPlan sobre toda la tabla y la comparación de buffers mediría eso, no la policy.
const SEMILLA = `
  SET session_replication_role = replica;
  INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado, tipo)
    SELECT '${U.COACH_B}', '${U.ALUMNO_B}', 'Histórico ' || g, 'BORRADOR', 'DE_ALUMNO' FROM generate_series(1, 1500) g;
  INSERT INTO public.dias_rutina (plan_id, nombre, orden)
    SELECT p.id, 'Día', o FROM public.planes_entrenamiento p, generate_series(1, 4) o WHERE p.nombre LIKE 'Histórico %';
  UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = '${U.ALUMNO_D}';
  UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = '${U.ALUMNO_B}';
  SET session_replication_role = origin;
  ANALYZE;
`;

type Vista = { funcion: string[]; vista: string[] };

async function ids(db: PGlite, sql: string): Promise<string[]> {
  return (await db.query<{ id: string }>(sql)).rows.map((r) => r.id).sort();
}

async function leer(db: PGlite, uid: string | null): Promise<Vista> {
  const q = async () => ({
    funcion: await ids(db, `SELECT id FROM private.perfiles_estado_cuota_visibles()`),
    vista: await ids(db, `SELECT alumno_id AS id FROM public.v_estado_alumno`),
  });
  return uid ? como(db, uid, q) : q();
}

async function fotoCuota(db: PGlite): Promise<Record<string, Vista>> {
  const res: Record<string, Vista> = { sin_sesion: await leer(db, null) };
  for (const uid of USUARIOS) res[uid] = await leer(db, uid);
  return res;
}

/** Buffers (hit + read) de la lectura de días y ejercicios del propio plan, como el alumno. */
async function buffersPlanAlumno(db: PGlite): Promise<number> {
  const plan = await como(db, U.ALUMNO_A, async () => {
    await db.exec("SET LOCAL jit = off");
    return (
      await db.query<{ "QUERY PLAN": string }>(`
        EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
        SELECT d.id, er.id FROM public.dias_rutina d
        LEFT JOIN public.ejercicios_en_rutina er ON er.dia_id = d.id
        WHERE d.plan_id = '${F.plan(0)}'`)
    ).rows.map((r) => r["QUERY PLAN"]);
  });
  const total = plan.find((l) => /Buffers:/.test(l)) ?? "";
  const n = (k: string) => Number(new RegExp(`${k}=(\\d+)`).exec(total)?.[1] ?? 0);
  return n("hit") + n("read");
}

describe(MIGRACION, () => {
  let db: PGlite;
  let antes: Record<string, Vista>;
  let buffersAntes: number;

  beforeAll(async () => {
    db = await crearDbPrevia(MIGRACION);
    await db.exec(SEMILLA);
    antes = await fotoCuota(db);
    await buffersPlanAlumno(db); // calienta caché para comparar en igualdad
    buffersAntes = await buffersPlanAlumno(db);
    const sql = sqlMigracion(MIGRACION);
    if (sql) {
      await aplicarMigracion(db, sql);
      await aplicarMigracion(db, sql); // idempotente
    }
  }, 240_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN cada rol WHEN lee el estado de cuota THEN la función y la vista devuelven los mismos alumnos que antes", async () => {
    // Anclas: la foto previa no está vacía ni es igual para todos.
    const todos = [...USUARIOS].sort();
    expect(antes.sin_sesion!.funcion).toEqual(expect.arrayContaining(todos));
    expect(antes[U.ADMIN]!.funcion).toEqual(expect.arrayContaining(todos));
    expect(antes[U.COACH_A]!.funcion).toEqual([U.COACH_A, U.ALUMNO_A, U.ALUMNO_D].sort());
    expect(antes[U.COACH_A]!.vista).toEqual([U.ALUMNO_A, U.ALUMNO_D].sort());
    expect(antes[U.APOYO]!.vista).toEqual([U.ALUMNO_A]);
    expect(antes[U.AUX]!.vista).toEqual([U.ALUMNO_C]); // alumno del ADMIN que lo tiene asignado
    expect(antes[U.AUX_SIN]!.funcion).toEqual([U.AUX_SIN]); // solo él mismo
    expect(antes[U.AUX_SIN]!.vista).toEqual([]);
    expect(antes[U.COACH_B]!.vista).toEqual([]); // sin permiso financiero
    expect(antes[U.ALUMNO_A]!.vista).toEqual([U.ALUMNO_A]);
    expect(antes[U.ALUMNO_D]!.vista).toEqual([U.ALUMNO_D]); // VENCIDA
    expect(antes[U.ALUMNO_B]!.vista).toEqual([U.ALUMNO_B]); // BAJA_ADMINISTRATIVA

    expect(await fotoCuota(db)).toEqual(antes);
  });

  it("GIVEN la migración WHEN se lee la definición THEN no evalúa es_entrenador_financiero_de por perfil", async () => {
    const [{ def }] = (
      await db.query<{ def: string }>(`SELECT pg_get_functiondef('private.perfiles_estado_cuota_visibles()'::regprocedure) AS def`)
    ).rows as [{ def: string }];
    expect(def).not.toMatch(/es_entrenador_financiero_de\(/);
    expect(def).toMatch(/private\.mis_alumnos_finanzas\(\)/);
  });

  it("GIVEN la función THEN sigue SECURITY DEFINER, con search_path vacío y sin EXECUTE para anon", async () => {
    const [fn] = (
      await db.query<{ prosecdef: boolean; proconfig: string[] | null; anon: boolean }>(`
        SELECT p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
        FROM pg_proc p WHERE p.oid = 'private.perfiles_estado_cuota_visibles()'::regprocedure`)
    ).rows;
    expect(fn).toEqual({ prosecdef: true, proconfig: ['search_path=""'], anon: false });
  });

  it("GIVEN A1 y B sin A2 WHEN el alumno lee días y ejercicios de su plan THEN no usa más buffers que antes", async () => {
    expect(buffersAntes).toBeGreaterThan(0);
    await buffersPlanAlumno(db);
    expect(await buffersPlanAlumno(db)).toBeLessThanOrEqual(buffersAntes);
  });
});
