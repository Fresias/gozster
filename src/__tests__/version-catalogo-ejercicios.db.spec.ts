import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// ADR-007 T10c (GOZS-1565, OPT-10): versión del catálogo de ejercicios desde una fila única
// mantenida por triggers, sin recorrer `public.ejercicios` en `sync_studio`. Datos inventados.

const MIG = "20261229050000_version_catalogo_sin_conteo.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const ADMIN = "00000000-0000-4000-8000-0000001565ad";
const COACH_A = "00000000-0000-4000-8000-0000001565ca";
const COACH_B = "00000000-0000-4000-8000-0000001565cb";
const ALUMNO_B = "00000000-0000-4000-8000-0000001565b1";
const GLOBAL_1 = "30000000-0000-4000-8000-000000156501";
const PROPIO_A = "30000000-0000-4000-8000-000000156502";
const PROPIO_A_2 = "30000000-0000-4000-8000-000000156503";
const PLAN_B = "40000000-0000-4000-8000-0000001565b1";
const DIA_B = "50000000-0000-4000-8000-0000001565b1";
const VOLUMEN = 600;

let db: PGlite;

function como<T>(rol: "authenticated" | "anon", sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

const version = async (sub: string) =>
  (await como<{ v: string }>("authenticated", sub, `SELECT public.version_catalogo_ejercicios() AS v`)).rows[0]!.v;

const versionSync = async (sub: string, versiones: Record<string, string> | null = null) =>
  (
    await como<{ r: { sin_cambios: boolean; versiones: Record<string, string>; bloques: Record<string, unknown> } }>(
      "authenticated",
      sub,
      `SELECT public.sync_studio($1::jsonb) AS r`,
      [versiones === null ? null : JSON.stringify(versiones)],
    )
  ).rows[0]!.r;

const fila = async () =>
  (
    await db.query<{ version: string; version_privados: string; filas: number; privados: number }>(
      `SELECT version::text, version_privados::text, filas, privados FROM private.catalogo_ejercicios_version WHERE id = 1`,
    )
  ).rows[0]!;

/** Lecturas acumuladas (secuenciales e por índice) de `public.ejercicios` según las estadísticas de Postgres. */
async function lecturasEjercicios(): Promise<{ seq: number; idx: number }> {
  await db.query(`SELECT pg_stat_force_next_flush()`);
  await db.query(`SELECT pg_stat_clear_snapshot()`);
  const { rows } = await db.query<{ seq: string; idx: string }>(
    `SELECT seq_scan::text AS seq, COALESCE(idx_scan, 0)::text AS idx FROM pg_stat_user_tables
      WHERE schemaname = 'public' AND relname = 'ejercicios'`,
  );
  return { seq: Number(rows[0]!.seq), idx: Number(rows[0]!.idx) };
}

beforeAll(async () => {
  db = await crearDbMigrada();
  // Idempotencia: se puede volver a aplicar sobre la base ya migrada.
  await aplicarMigracion(db, SQL_MIG);
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${ADMIN}','ad1565@t'),('${COACH_A}','ca1565@t'),('${COACH_B}','cb1565@t'),('${ALUMNO_B}','b1565@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${ADMIN}','ad1565@t','Admin 1565','ADMIN',NULL),
      ('${COACH_A}','ca1565@t','Coach A 1565','ENTRENADOR',NULL),
      ('${COACH_B}','cb1565@t','Coach B 1565','ENTRENADOR',NULL),
      ('${ALUMNO_B}','b1565@t','Alumno B 1565','ALUMNO','${COACH_B}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    -- Seed de volumen: catálogo global grande, sin ejercicios con creador.
    INSERT INTO public.ejercicios (nombre, musculos_principales, creado_por)
    SELECT 'Volumen 1565 #' || g, '{PIERNAS}', NULL FROM generate_series(1, ${VOLUMEN}) g;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${GLOBAL_1}','Global 1565','{PECHO}',NULL);
    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, estado) VALUES
      ('${PLAN_B}','Plan B 1565','${ALUMNO_B}','${COACH_B}','ACTIVO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA_B}','${PLAN_B}','Día B',1);
  `);
}, 120_000);

describe("GOZS-1565 · versión del catálogo sin conteo", () => {
  it("sync_studio sobre el seed de volumen no lee public.ejercicios para la versión del catálogo", async () => {
    // Sin ejercicios con creador: la versión sale solo de la fila única.
    const antes = await lecturasEjercicios();
    const r = await versionSync(COACH_B);
    const despues = await lecturasEjercicios();
    expect(r.versiones.catalogo).toMatch(/^g\d+:p0:$/);
    expect(despues.seq - antes.seq).toBe(0);
    expect(despues.idx - antes.idx).toBe(0);

    // Control: el conteo que hacía la versión anterior sí recorre la tabla (la medición detecta lecturas).
    const c0 = await lecturasEjercicios();
    await como("authenticated", COACH_B, `SELECT md5(count(*)::text || '|' || max(updated_at)::text) FROM public.ejercicios`);
    const c1 = await lecturasEjercicios();
    expect(c1.seq - c0.seq + (c1.idx - c0.idx)).toBeGreaterThan(0);

    // La migración nueva ya no contiene el conteo sobre ejercicios dentro de sync_studio.
    const { rows } = await db.query<{ def: string }>(
      `SELECT pg_get_functiondef('public.sync_studio(jsonb)'::regprocedure) AS def`,
    );
    expect(rows[0]!.def).toContain("public.version_catalogo_ejercicios()");
    expect(rows[0]!.def).not.toMatch(/FROM public\.ejercicios/);
  });

  it("un ejercicio global insertado, editado o borrado cambia versiones.catalogo de sync_studio", async () => {
    let previo = await versionSync(COACH_B);
    const pasos = [
      `INSERT INTO public.ejercicios (id, nombre, musculos_principales) VALUES ('30000000-0000-4000-8000-000000156599', 'Global nuevo 1565', '{PECHO}')`,
      `UPDATE public.ejercicios SET nombre = 'Global 1565 editado' WHERE id = '${GLOBAL_1}'`,
      `DELETE FROM public.ejercicios WHERE id = '30000000-0000-4000-8000-000000156599'`,
    ];
    for (const sql of pasos) {
      await db.query(sql);
      const r = await versionSync(COACH_B, previo.versiones);
      expect(r.versiones.catalogo).not.toBe(previo.versiones.catalogo);
      previo = r;
    }
    // Sin cambios, la versión se mantiene.
    expect((await versionSync(COACH_B, previo.versiones)).versiones.catalogo).toBe(previo.versiones.catalogo);
  });

  it("una sentencia que inserta varios globales sube la versión global una sola vez", async () => {
    const antes = await fila();
    await db.query(
      `INSERT INTO public.ejercicios (nombre, musculos_principales) SELECT 'Lote 1565 #' || g, '{ESPALDA}' FROM generate_series(1, 3) g`,
    );
    const despues = await fila();
    expect(Number(despues.version)).toBe(Number(antes.version) + 1);
    expect(despues.version_privados).toBe(antes.version_privados);
    expect(despues.filas).toBe(antes.filas + 3);
  });

  it("trampa: un ejercicio privado de A que cambia no altera la versión de B, que no lo ve; la de A sí", async () => {
    const bAntes = await version(COACH_B);
    const aAntes = await version(COACH_A);

    // Alta del primer privado de la base (pasa de 0 a 1 ejercicios con creador).
    await como("authenticated", COACH_A, `INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES ($1, 'Propio A 1565', '{PECHO}', $2)`, [PROPIO_A, COACH_A]);
    const bTrasAlta = await version(COACH_B);
    const aTrasAlta = await version(COACH_A);
    expect(bTrasAlta).toBe(bAntes);
    expect(aTrasAlta).not.toBe(aAntes);

    // Edición y otra alta privada de A.
    await como("authenticated", COACH_A, `UPDATE public.ejercicios SET nombre = 'Propio A 1565 editado' WHERE id = $1`, [PROPIO_A]);
    await como("authenticated", COACH_A, `INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES ($1, 'Propio A2 1565', '{PECHO}', $2)`, [PROPIO_A_2, COACH_A]);
    expect(await version(COACH_B)).toBe(bAntes);
    const aTrasEdicion = await version(COACH_A);
    expect(aTrasEdicion).not.toBe(aTrasAlta);

    // sync_studio de B sigue sin cambios en el catálogo.
    const rB = await versionSync(COACH_B);
    expect(rB.versiones.catalogo).toBe(bAntes);

    // El ADMIN (ve todo) sí ve el cambio.
    const adminAntes = await version(ADMIN);
    await como("authenticated", COACH_A, `DELETE FROM public.ejercicios WHERE id = $1`, [PROPIO_A_2]);
    expect(await version(ADMIN)).not.toBe(adminAntes);
    expect(await version(COACH_B)).toBe(bAntes);
  });

  it("trampa: un ejercicio ajeno que pasa a estar en uso en una rutina de B cambia su versión sin tocar ejercicios", async () => {
    const bAntes = await version(COACH_B);
    const filaAntes = await fila();
    await db.query(
      `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos) VALUES ($1, $2, 1, 3, '8', 90)`,
      [DIA_B, PROPIO_A],
    );
    expect(await fila()).toEqual(filaAntes);
    expect(await version(COACH_B)).not.toBe(bAntes);
  });

  it("un privado que pasa a global sube las dos versiones", async () => {
    const antes = await fila();
    await db.query(`UPDATE public.ejercicios SET creado_por = NULL WHERE id = $1`, [PROPIO_A]);
    const despues = await fila();
    expect(Number(despues.version)).toBe(Number(antes.version) + 1);
    expect(Number(despues.version_privados)).toBe(Number(antes.version_privados) + 1);
  });

  it("la fila desincronizada a mano vuelve al valor correcto con la reconciliación", async () => {
    const bien = await fila();
    await db.query(`UPDATE private.catalogo_ejercicios_version SET filas = 1, privados = 99 WHERE id = 1`);
    const { rows } = await db.query<{ hubo: boolean }>(`SELECT private.catalogo_version_reconciliar() AS hubo`);
    expect(rows[0]!.hubo).toBe(true);
    const reconciliada = await fila();
    expect(reconciliada.filas).toBe(bien.filas);
    expect(reconciliada.privados).toBe(bien.privados);

    // Una segunda corrida no encuentra deriva.
    expect((await db.query<{ hubo: boolean }>(`SELECT private.catalogo_version_reconciliar() AS hubo`)).rows[0]!.hubo).toBe(false);

    // Alta con triggers apagados (restore): la reconciliación la detecta y cambia la versión visible.
    const bAntes = await version(COACH_B);
    await db.exec(`
      SET session_replication_role = replica;
      INSERT INTO public.ejercicios (nombre, musculos_principales) VALUES ('Restaurado 1565', '{PIERNAS}');
      SET session_replication_role = origin;
    `);
    expect(await version(COACH_B)).toBe(bAntes);
    expect((await db.query<{ hubo: boolean }>(`SELECT private.catalogo_version_reconciliar() AS hubo`)).rows[0]!.hubo).toBe(true);
    expect(await version(COACH_B)).not.toBe(bAntes);
  });

  it("anon no ejecuta la versión y authenticated no lee la tabla privada", async () => {
    await expect(como("anon", null, `SELECT public.version_catalogo_ejercicios()`)).rejects.toThrow(/permission denied/);
    await expect(como("authenticated", COACH_B, `SELECT * FROM private.catalogo_ejercicios_version`)).rejects.toThrow(/permission denied/);
  });

  it("version_catalogo_global devuelve solo la parte global, igual para todos", async () => {
    const vA = (await como<{ v: string }>("authenticated", COACH_A, `SELECT public.version_catalogo_global() AS v`)).rows[0]!.v;
    const vB = (await como<{ v: string }>("authenticated", COACH_B, `SELECT public.version_catalogo_global() AS v`)).rows[0]!.v;
    expect(vA).toMatch(/^g\d+$/);
    expect(vA).toBe(vB);
    expect(vA).toBe(`g${(await fila()).version}`);
  });
});
