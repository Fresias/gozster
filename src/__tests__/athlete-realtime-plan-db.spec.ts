import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

/**
 * GOZS-1443 (T-13): `planes_entrenamiento` publicada en `supabase_realtime`, y cada edición del árbol
 * hecha con `guardar_rutina` toca la fila del plan del alumno (y solo la suya). PGlite no tiene
 * replicación lógica: los cambios de fila que Realtime emitiría se registran con un trigger de prueba.
 */

const MIGRACION = "20261218100000_realtime_planes_entrenamiento.sql";
const MIGRACION_QUICK_SWAP = "20261218110000_quick_swap_toca_plan.sql";
const COACH = "00000000-0000-0000-0000-000000001443";
const ALUMNO_1 = "00000000-0000-0000-0000-000000002443";
const ALUMNO_2 = "00000000-0000-0000-0000-000000003443";
const EJ_PRESS = "10000000-0000-0000-0000-000000001443";
const EJ_REMO = "10000000-0000-0000-0000-000000002443";

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function guardar(payload: Record<string, unknown>): Promise<string> {
  const res = await como<{ id: string }>(COACH, `SELECT public.guardar_rutina($1::jsonb)::text AS id`, [JSON.stringify(payload)]);
  return res.rows[0]!.id;
}

async function arbol(planId: string) {
  const dia = (await db.query<{ id: string }>(`SELECT id::text FROM public.dias_rutina WHERE plan_id = $1`, [planId])).rows[0]!;
  const ej = (await db.query<{ id: string }>(`SELECT id::text FROM public.ejercicios_en_rutina WHERE dia_id = $1`, [dia.id])).rows[0]!;
  const plan = (await db.query<{ updated_at: string }>(`SELECT updated_at::text FROM public.planes_entrenamiento WHERE id = $1`, [planId])).rows[0]!;
  return { diaId: dia.id, ejId: ej.id, version: plan.updated_at };
}

/** Cambios de fila en `planes_entrenamiento` desde la última lectura: (operación, alumno_id). */
async function cambiosDelPlan() {
  const res = await db.query<{ op: string; alumno_id: string | null }>(`SELECT op, alumno_id::text FROM cambios_plan ORDER BY n`);
  await db.query(`DELETE FROM cambios_plan`);
  return res.rows;
}

/** Edición en sitio que solo cambia las series de un ejercicio del árbol (no el plan). */
async function editarSeries(planId: string, series: number) {
  const { diaId, ejId, version } = await arbol(planId);
  await guardar({
    plan_id: planId,
    como_nueva: false,
    version,
    nombre: "Plan",
    dias: [{ id: diaId, nombre: "Día 1", ejercicios: [{ id: ejId, ejercicio_id: EJ_PRESS, series, repeticiones: "10", descanso_segundos: 90 }] }],
  });
}

let plan1: string;
let plan2: string;

describe("GOZS-1443: planes_entrenamiento como señal de Realtime (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}', 'senal-coach@t'), ('${ALUMNO_1}', 'senal-al1@t'), ('${ALUMNO_2}', 'senal-al2@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH}', 'senal-coach@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${ALUMNO_1}', 'senal-al1@t', 'Alumno 1', 'ALUMNO', '${COACH}', 'ACTIVA'),
        ('${ALUMNO_2}', 'senal-al2@t', 'Alumno 2', 'ALUMNO', '${COACH}', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
      INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_PRESS}', 'Press Banca'), ('${EJ_REMO}', 'Remo');
    `);
    const nuevo = (alumno: string) => ({
      alumno_id: alumno,
      nombre: "Plan",
      dias: [{ nombre: "Día 1", ejercicios: [{ ejercicio_id: EJ_PRESS, series: 3, repeticiones: "10", descanso_segundos: 90 }] }],
    });
    plan1 = await guardar(nuevo(ALUMNO_1));
    plan2 = await guardar(nuevo(ALUMNO_2));
    await db.exec(`
      CREATE TABLE cambios_plan (n serial PRIMARY KEY, op text, alumno_id uuid);
      GRANT ALL ON cambios_plan TO authenticated;
      GRANT USAGE ON SEQUENCE cambios_plan_n_seq TO authenticated;
      CREATE FUNCTION registrar_cambio_plan() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $f$
      BEGIN
        INSERT INTO cambios_plan (op, alumno_id) VALUES (TG_OP, NEW.alumno_id);
        RETURN NEW;
      END $f$;
      CREATE TRIGGER trg_prueba_cambios_plan AFTER INSERT OR UPDATE ON public.planes_entrenamiento
        FOR EACH ROW EXECUTE FUNCTION registrar_cambio_plan();
    `);
  }, 120_000);

  it("planes_entrenamiento está en supabase_realtime (INSERT y UPDATE); el árbol no se publica", async () => {
    const pub = await db.query<{ tablename: string; pubinsert: boolean; pubupdate: boolean }>(
      `SELECT pt.tablename, p.pubinsert, p.pubupdate
       FROM pg_publication_tables pt JOIN pg_publication p ON p.pubname = pt.pubname
       WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public'
         AND pt.tablename IN ('planes_entrenamiento', 'dias_rutina', 'ejercicios_en_rutina')`,
    );
    expect(pub.rows).toEqual([{ tablename: "planes_entrenamiento", pubinsert: true, pubupdate: true }]);
  });

  it("la migración es idempotente y tiene versión mayor que sync_alumno", async () => {
    expect(MIGRACION > "20261217100000_sync_alumno.sql").toBe(true);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();
    const n = await db.query(
      `SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'planes_entrenamiento'`,
    );
    expect(n.rows).toHaveLength(1);
  });

  it("GIVEN el coach edita solo un ejercicio con guardar_rutina THEN la fila del plan del alumno cambia (UPDATE) y su updated_at avanza", async () => {
    const antes = (await arbol(plan1)).version;
    await cambiosDelPlan();
    await editarSeries(plan1, 5);
    expect(await cambiosDelPlan()).toEqual([{ op: "UPDATE", alumno_id: ALUMNO_1 }]);
    const despues = (await arbol(plan1)).version;
    expect(despues).not.toBe(antes);
    const series = await db.query<{ series: number }>(
      `SELECT er.series FROM public.ejercicios_en_rutina er JOIN public.dias_rutina d ON d.id = er.dia_id WHERE d.plan_id = $1`,
      [plan1],
    );
    expect(series.rows).toEqual([{ series: 5 }]);
  });

  it("GIVEN el coach guarda una versión nueva THEN hay un INSERT del plan nuevo con el alumno_id del alumno", async () => {
    const { diaId, ejId, version } = await arbol(plan1);
    await cambiosDelPlan();
    const nuevo = await guardar({
      plan_id: plan1,
      como_nueva: true,
      version,
      nombre: "Plan v2",
      dias: [{ id: diaId, nombre: "Día 1", ejercicios: [{ id: ejId, ejercicio_id: EJ_REMO, series: 4, repeticiones: "8", descanso_segundos: 90 }] }],
    });
    expect(nuevo).not.toBe(plan1);
    const cambios = await cambiosDelPlan();
    // INSERT de la nueva (y UPDATE de la anterior si estaba ACTIVA): todo con el alumno_id del dueño.
    expect(cambios).toContainEqual({ op: "INSERT", alumno_id: ALUMNO_1 });
    expect(cambios.every((c) => c.alumno_id === ALUMNO_1)).toBe(true);
    plan1 = nuevo;
  });

  it("GIVEN el coach edita la rutina de otro alumno THEN no cambia ninguna fila con alumno_id del primero, y la RLS no le muestra ese plan", async () => {
    await cambiosDelPlan();
    await editarSeries(plan2, 6);
    const cambios = await cambiosDelPlan();
    expect(cambios).toEqual([{ op: "UPDATE", alumno_id: ALUMNO_2 }]);
    expect(cambios.some((c) => c.alumno_id === ALUMNO_1)).toBe(false);

    // Realtime aplica la RLS de SELECT de quien escucha: el alumno 1 ve su plan y no el del alumno 2.
    const propio = await como<{ id: string }>(ALUMNO_1, `SELECT id::text FROM public.planes_entrenamiento WHERE id = $1`, [plan1]);
    expect(propio.rows).toHaveLength(1);
    const ajeno = await como<{ id: string }>(ALUMNO_1, `SELECT id::text FROM public.planes_entrenamiento WHERE id = $1`, [plan2]);
    expect(ajeno.rows).toHaveLength(0);
  });

  it("GIVEN el coach hace el cambio rápido de ejercicio (quick_swap_ejercicio) THEN la fila del plan del alumno cambia (UPDATE) y su updated_at avanza", async () => {
    const { ejId, version } = await arbol(plan2);
    await cambiosDelPlan();
    await como(COACH, `SELECT public.quick_swap_ejercicio($1::uuid, $2::uuid, NULL, 'molestia')`, [ejId, EJ_REMO]);
    expect(await cambiosDelPlan()).toEqual([{ op: "UPDATE", alumno_id: ALUMNO_2 }]);
    expect((await arbol(plan2)).version).not.toBe(version);
    const ej = await db.query<{ ejercicio_id: string }>(`SELECT ejercicio_id::text FROM public.ejercicios_en_rutina WHERE id = $1`, [ejId]);
    expect(ej.rows).toEqual([{ ejercicio_id: EJ_REMO }]);
  });

  it("la migración de quick_swap_ejercicio es idempotente y conserva firma, DEFINER, search_path y permisos", async () => {
    expect(MIGRACION_QUICK_SWAP > MIGRACION).toBe(true);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION_QUICK_SWAP), "utf-8");
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();
    const fn = await db.query<{ prosecdef: boolean; proconfig: string[] | null; anon: boolean; auth: boolean }>(
      `SELECT p.prosecdef, p.proconfig,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
       FROM pg_proc p WHERE p.oid = 'public.quick_swap_ejercicio(uuid, uuid, uuid, text)'::regprocedure`,
    );
    expect(fn.rows).toEqual([{ prosecdef: true, proconfig: ["search_path=public"], anon: false, auth: true }]);
  });
});
