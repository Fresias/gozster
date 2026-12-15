import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, listarMigraciones, MIGRATIONS_DIR, STUBS } from "./helpers/pglite-migrada";

/**
 * GOZS-1450 (T-30a, ADR-006): RLS orientada a conjuntos en las 3 tablas calientes.
 * - `private.mis_alumnos()` da el conjunto de alumnos del entrenador (titular o apoyo) una vez por consulta.
 * - `registro_series.alumno_id` desnormalizado, fijado siempre por trigger desde la sesión.
 * - Policies de `registro_sesiones` (SELECT), `registro_series` (4) y `perfiles` (SELECT) sin `EXISTS`
 *   por fila ni `es_entrenador_de` por fila. No cambia qué ve cada rol: solo cómo se calcula.
 *
 * La base se arma con las migraciones previas, se siembra, se miden los conteos de aislamiento con las
 * policies viejas y recién ahí se aplica la migración (que además backfillea las series sembradas).
 */
const MIGRACION = "20261215120000_rls_conjuntos_registro_series.sql";
const RUTA_MIGRACION = path.join(MIGRATIONS_DIR, MIGRACION);

const ADMIN = "00000000-0000-4000-8000-0000001450a1";
const COACH_A = "00000000-0000-4000-8000-0000001450c1";
const COACH_B = "00000000-0000-4000-8000-0000001450c2";
const APOYO = "00000000-0000-4000-8000-0000001450c3";
const ALUMNO_A = "00000000-0000-4000-8000-0000001450e1";
const ALUMNO_B = "00000000-0000-4000-8000-0000001450e2";
const ALUMNO_C = "00000000-0000-4000-8000-0000001450e3";
const USUARIOS = [ADMIN, COACH_A, COACH_B, APOYO, ALUMNO_A, ALUMNO_B, ALUMNO_C];

const SESION_A = "14500000-0000-4000-8000-0000000000a1";
const SESION_A2 = "14500000-0000-4000-8000-0000000000a2";
const SESION_B = "14500000-0000-4000-8000-0000000000b1";
const SESION_C = "14500000-0000-4000-8000-0000000000c1";
const EJ_1 = "14500000-0000-4000-8000-0000000000f1";
const EJ_2 = "14500000-0000-4000-8000-0000000000f2";

// A: titular COACH_A y apoyo APOYO. B: titular COACH_B. C: titular COACH_A, sin apoyo.
const SEED = `
  SET session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin@t1450'), ('${COACH_A}', 'ca@t1450'), ('${COACH_B}', 'cb@t1450'), ('${APOYO}', 'ap@t1450'),
    ('${ALUMNO_A}', 'ea@t1450'), ('${ALUMNO_B}', 'eb@t1450'), ('${ALUMNO_C}', 'ec@t1450');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id) VALUES
    ('${ADMIN}', 'admin@t1450', 'Admin', 'ADMIN', NULL, NULL),
    ('${COACH_A}', 'ca@t1450', 'Coach A', 'ENTRENADOR', NULL, NULL),
    ('${COACH_B}', 'cb@t1450', 'Coach B', 'ENTRENADOR', NULL, NULL),
    ('${APOYO}', 'ap@t1450', 'Apoyo', 'ENTRENADOR', NULL, NULL),
    ('${ALUMNO_A}', 'ea@t1450', 'Alumno A', 'ALUMNO', '${COACH_A}', '${APOYO}'),
    ('${ALUMNO_B}', 'eb@t1450', 'Alumno B', 'ALUMNO', '${COACH_B}', NULL),
    ('${ALUMNO_C}', 'ec@t1450', 'Alumno C', 'ALUMNO', '${COACH_A}', NULL);
  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_1}', 'Sentadilla 1450'), ('${EJ_2}', 'Press 1450');
  INSERT INTO public.registro_sesiones (id, alumno_id, estado) VALUES
    ('${SESION_A}', '${ALUMNO_A}', 'COMPLETADA'), ('${SESION_A2}', '${ALUMNO_A}', 'COMPLETADA'),
    ('${SESION_B}', '${ALUMNO_B}', 'COMPLETADA'), ('${SESION_C}', '${ALUMNO_C}', 'COMPLETADA');
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
  SELECT s.id, e.id, n, 40 + n, 8, true
  FROM (VALUES ('${SESION_A}'::uuid), ('${SESION_A2}'::uuid), ('${SESION_B}'::uuid), ('${SESION_C}'::uuid)) AS s(id)
  CROSS JOIN (VALUES ('${EJ_1}'::uuid), ('${EJ_2}'::uuid)) AS e(id)
  CROSS JOIN generate_series(1, 3) AS n;
  SET session_replication_role = origin;
`;

let db: PGlite;
let conteosAntes: Record<string, number[]>;
let politicasAntes: Politica[];

interface Politica {
  tablename: string;
  policyname: string;
  cmd: string;
  qual: string | null;
  with_check: string | null;
}

/** Corre `fn` como `authenticated` con los claims de `uid`, dentro de una transacción que se revierte. */
async function como<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec("BEGIN");
  try {
    await db.exec(
      `SELECT set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true); SET LOCAL ROLE authenticated;`,
    );
    return await fn();
  } finally {
    await db.exec("ROLLBACK");
  }
}

async function filas<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** Ejecuta `sql` y devuelve el código de error de Postgres, o `null` si no falló. */
async function codigoError(sql: string, params: unknown[] = []): Promise<string | null> {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (!code) throw e;
    return code;
  }
}

async function conteos(uid: string): Promise<number[]> {
  return como(uid, async () => {
    const [r] = await filas<{ series: number; sesiones: number; perfiles: number }>(`
      SELECT (SELECT count(*)::int FROM public.registro_series) AS series,
             (SELECT count(*)::int FROM public.registro_sesiones) AS sesiones,
             (SELECT count(*)::int FROM public.perfiles WHERE id = ANY($1::uuid[])) AS perfiles`, [USUARIOS]);
    return [r!.series, r!.sesiones, r!.perfiles];
  });
}

async function leerPoliticas(): Promise<Politica[]> {
  await db.exec("SET search_path = ''");
  const res = await filas<Politica>(`
    SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies
    WHERE schemaname = 'public' ORDER BY tablename, policyname`);
  await db.exec("RESET search_path");
  return res;
}

async function seriesVisibles(uid: string, sesionId: string): Promise<number> {
  return como(uid, async () => {
    const [r] = await filas<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`, [
      sesionId,
    ]);
    return r!.n;
  });
}

describe("GOZS-1450 · T-30a: RLS por conjuntos en registro_series, registro_sesiones y perfiles", () => {
  beforeAll(async () => {
    db = await PGlite.create({ extensions: { pgcrypto } });
    await db.exec(STUBS);
    for (const archivo of listarMigraciones().filter((f) => f < MIGRACION)) {
      await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
    }
    await db.exec(SEED);
    conteosAntes = {};
    for (const uid of USUARIOS) conteosAntes[uid] = await conteos(uid);
    politicasAntes = await leerPoliticas();
    if (fs.existsSync(RUTA_MIGRACION)) {
      const sql = fs.readFileSync(RUTA_MIGRACION, "utf-8");
      await aplicarMigracion(db, sql);
      // Idempotente: reaplicarla no falla.
      await aplicarMigracion(db, sql);
    }
  }, 240_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN la migración WHEN se aplica THEN existe y crea mis_alumnos() STABLE, SECURITY DEFINER y con search_path vacío", async () => {
    expect(fs.existsSync(RUTA_MIGRACION)).toBe(true);
    const [fn] = await filas<{ provolatile: string; prosecdef: boolean; proconfig: string[] | null; tipo: string }>(`
      SELECT p.provolatile, p.prosecdef, p.proconfig, format_type(p.prorettype, NULL) || CASE WHEN p.proretset THEN '[]' ELSE '' END AS tipo
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'private' AND p.proname = 'mis_alumnos'`);
    expect(fn).toBeDefined();
    expect(fn!.provolatile).toBe("s");
    expect(fn!.prosecdef).toBe(true);
    expect(fn!.proconfig).toEqual(['search_path=""']);
    expect(fn!.tipo).toBe("uuid[]");
    // Mismo conjunto que es_entrenador_de: titular y apoyo.
    const ids = await como(APOYO, async () =>
      (await filas<{ id: string }>(`SELECT private.mis_alumnos() AS id`)).map((r) => r.id),
    );
    expect(ids).toEqual([ALUMNO_A]);
    const deA = await como(COACH_A, async () =>
      (await filas<{ id: string }>(`SELECT private.mis_alumnos() AS id ORDER BY 1`)).map((r) => r.id),
    );
    expect(deA).toEqual([ALUMNO_A, ALUMNO_C].sort());
  });

  it("GIVEN series previas WHEN se aplica la migración THEN alumno_id queda NOT NULL, con FK a perfiles y backfilleado desde la sesión", async () => {
    const [col] = await filas<{ is_nullable: string }>(`
      SELECT is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'registro_series' AND column_name = 'alumno_id'`);
    expect(col?.is_nullable).toBe("NO");
    const fks = await filas<{ conname: string }>(`
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.registro_series'::regclass AND contype = 'f'
        AND confrelid = 'public.perfiles'::regclass`);
    expect(fks.length).toBe(1);
    const [r] = await filas<{ total: number; distintos: number }>(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE rs.alumno_id IS DISTINCT FROM s.alumno_id)::int AS distintos
      FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id`);
    expect(r!.total).toBe(24);
    expect(r!.distintos).toBe(0);
  });

  it("GIVEN cada rol WHEN cuenta series, sesiones y perfiles THEN los conteos de aislamiento son idénticos a los de antes", async () => {
    for (const uid of USUARIOS) {
      expect({ uid, c: await conteos(uid) }).toEqual({ uid, c: conteosAntes[uid] });
    }
    // Ancla: los conteos esperados (así una policy que no deje ver nada a nadie no pasa por "igual que antes").
    expect(conteosAntes[COACH_A]).toEqual([18, 3, 3]); // A (12) + C (6) | 3 sesiones | él, A y C
    expect(conteosAntes[APOYO]).toEqual([12, 2, 2]);
    expect(conteosAntes[ALUMNO_B]).toEqual([6, 1, 1]);
    expect(conteosAntes[ADMIN]).toEqual([24, 4, 7]);
  });

  it("GIVEN la migración WHEN se comparan las policies THEN solo cambian las 6 del alcance; el resto queda igual", async () => {
    const despues = await leerPoliticas();
    expect(despues.map((p) => `${p.tablename}.${p.policyname}.${p.cmd}`)).toEqual(
      politicasAntes.map((p) => `${p.tablename}.${p.policyname}.${p.cmd}`),
    );
    const cambiadas = despues
      .filter((d, i) => d.qual !== politicasAntes[i]!.qual || d.with_check !== politicasAntes[i]!.with_check)
      .map((p) => `${p.tablename}.${p.policyname}`)
      .sort();
    expect(cambiadas).toEqual(
      [
        "perfiles.perfiles_select_propio_o_entrenador",
        "registro_series.registro_series_delete_propio_alumno",
        "registro_series.registro_series_insert_propio_alumno",
        "registro_series.registro_series_select_alumno_o_entrenador",
        "registro_series.registro_series_update_propio_alumno",
        "registro_sesiones.registro_sesiones_select_alumno_o_entrenador",
      ].sort(),
    );
    for (const p of despues.filter((x) => cambiadas.includes(`${x.tablename}.${x.policyname}`))) {
      const texto = `${p.qual ?? ""} ${p.with_check ?? ""}`;
      expect(texto).not.toMatch(/es_entrenador_de/);
      expect(texto).not.toMatch(/EXISTS/);
    }
  });

  it("GIVEN un coach WHEN lee registro_series THEN el plan usa hashed SubPlan y no consulta registro_sesiones por fila", async () => {
    for (const sql of [
      `SELECT * FROM public.registro_series`,
      `SELECT * FROM public.registro_series WHERE ejercicio_id = '${EJ_1}' ORDER BY peso_kg DESC LIMIT 50`,
    ]) {
      const plan = await como(COACH_A, async () =>
        (await filas<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${sql}`)).map((r) => r["QUERY PLAN"]).join("\n"),
      );
      expect(plan).toMatch(/hashed SubPlan/);
      expect(plan).not.toMatch(/registro_sesiones/);
      expect(plan).not.toMatch(/es_entrenador_de/);
    }
  });

  it("TRAMPA: GIVEN un alumno WHEN inserta una serie en la sesión de otro alumno (con o sin alumno_id propio) THEN la policy la rechaza", async () => {
    await como(ALUMNO_A, async () => {
      expect(
        await codigoError(
          `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas) VALUES ($1, $2, 9, 100, 5)`,
          [SESION_B, EJ_1],
        ),
      ).toBe("42501");
    });
    await como(ALUMNO_A, async () => {
      expect(
        await codigoError(
          `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, alumno_id)
           VALUES ($1, $2, 9, 100, 5, $3)`,
          [SESION_B, EJ_1, ALUMNO_A],
        ),
      ).toBe("42501");
    });
    // B no ganó ninguna serie.
    expect(await seriesVisibles(ADMIN, SESION_B)).toBe(6);
  });

  it("TRAMPA: GIVEN un alumno WHEN intenta reasignar, mover o borrar series THEN el dueño no cambia y no toca lo ajeno", async () => {
    await como(ALUMNO_A, async () => {
      // Declarar otro dueño: el trigger lo vuelve a fijar desde la sesión.
      await db.query(`UPDATE public.registro_series SET alumno_id = $1 WHERE sesion_id = $2`, [ALUMNO_B, SESION_A]);
      const duenos = await filas<{ alumno_id: string }>(
        `SELECT DISTINCT alumno_id::text FROM public.registro_series WHERE sesion_id = $1`,
        [SESION_A],
      );
      expect(duenos).toEqual([{ alumno_id: ALUMNO_A }]);
    });
    await como(ALUMNO_A, async () => {
      // Mover su serie a la sesión de B: el nuevo dueño sería B y el WITH CHECK la rechaza.
      expect(
        await codigoError(
          `UPDATE public.registro_series SET sesion_id = $1 WHERE sesion_id = $2 AND numero_serie = 1 AND ejercicio_id = $3`,
          [SESION_B, SESION_A, EJ_1],
        ),
      ).toBe("42501");
    });
    await como(ALUMNO_A, async () => {
      const borradas = await db.query(`DELETE FROM public.registro_series WHERE sesion_id = $1`, [SESION_B]);
      expect(borradas.affectedRows).toBe(0);
      const editadas = await db.query(`UPDATE public.registro_series SET peso_kg = 1 WHERE sesion_id = $1`, [SESION_B]);
      expect(editadas.affectedRows).toBe(0);
    });
  });

  it("GIVEN un alumno sin señal WHEN la cola sube la serie con upsert y sin alumno_id THEN se guarda con su alumno_id", async () => {
    await como(ALUMNO_A, async () => {
      const upsert = `
        INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
        VALUES ($1, $2, $3, $4, 6, true)
        ON CONFLICT (sesion_id, ejercicio_id, numero_serie)
        DO UPDATE SET peso_kg = EXCLUDED.peso_kg, reps_hechas = EXCLUDED.reps_hechas, completada = EXCLUDED.completada,
                      sesion_id = EXCLUDED.sesion_id`;
      await db.query(upsert, [SESION_A2, EJ_1, 7, 77.5]); // fila nueva
      await db.query(upsert, [SESION_A2, EJ_1, 1, 90]); // fila existente (rama ON CONFLICT)
      const guardadas = await filas<{ numero_serie: number; peso_kg: string; alumno_id: string }>(
        `SELECT numero_serie, peso_kg::float8::text AS peso_kg, alumno_id::text FROM public.registro_series
         WHERE sesion_id = $1 AND ejercicio_id = $2 AND numero_serie IN (1, 7) ORDER BY numero_serie`,
        [SESION_A2, EJ_1],
      );
      expect(guardadas).toEqual([
        { numero_serie: 1, peso_kg: "90", alumno_id: ALUMNO_A },
        { numero_serie: 7, peso_kg: "77.5", alumno_id: ALUMNO_A },
      ]);
    });
  });

  it("GIVEN una serie cuya sesión no existe WHEN la cola la sube THEN falla como FK (23503), que la cola trata como rechazo permanente", async () => {
    await como(ALUMNO_A, async () => {
      expect(
        await codigoError(
          `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas) VALUES ($1, $2, 1, 10, 5)`,
          ["14500000-0000-4000-8000-0000000000ff", EJ_1],
        ),
      ).toBe("23503");
    });
  });

  it("TRAMPA: GIVEN un entrenador de apoyo WHEN lee las series de su alumno THEN las ve, y deja de verlas cuando se le quita el apoyo", async () => {
    expect(await seriesVisibles(APOYO, SESION_A)).toBe(6);
    expect(await seriesVisibles(APOYO, SESION_B)).toBe(0);
    await db.exec("BEGIN");
    try {
      await db.query(`UPDATE public.perfiles SET profesor_apoyo_id = NULL WHERE id = $1`, [ALUMNO_A]);
      await db.exec(
        `SELECT set_config('request.jwt.claims', '{"sub":"${APOYO}","role":"authenticated"}', true); SET LOCAL ROLE authenticated;`,
      );
      const [r] = await filas<{ series: number; sesiones: number; perfil: number }>(
        `SELECT (SELECT count(*)::int FROM public.registro_series) AS series,
                (SELECT count(*)::int FROM public.registro_sesiones) AS sesiones,
                (SELECT count(*)::int FROM public.perfiles WHERE id = $1) AS perfil`,
        [ALUMNO_A],
      );
      expect(r).toEqual({ series: 0, sesiones: 0, perfil: 0 });
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("TRAMPA: GIVEN un alumno que pasa de un entrenador a otro WHEN el anterior lee THEN ya no ve su historial y el nuevo sí", async () => {
    await db.exec("BEGIN");
    try {
      await db.query(`UPDATE public.perfiles SET profesor_asignado_id = $1, profesor_apoyo_id = NULL WHERE id = $2`, [
        COACH_B,
        ALUMNO_A,
      ]);
      const leer = async (uid: string) => {
        await db.exec(
          `SELECT set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true); SET LOCAL ROLE authenticated;`,
        );
        const [r] = await filas<{ series: number; sesiones: number; perfil: number }>(
          `SELECT (SELECT count(*)::int FROM public.registro_series WHERE alumno_id = $1) AS series,
                  (SELECT count(*)::int FROM public.registro_sesiones WHERE alumno_id = $1) AS sesiones,
                  (SELECT count(*)::int FROM public.perfiles WHERE id = $1) AS perfil`,
          [ALUMNO_A],
        );
        await db.exec("RESET ROLE");
        return r;
      };
      expect(await leer(COACH_A)).toEqual({ series: 0, sesiones: 0, perfil: 0 });
      expect(await leer(COACH_B)).toEqual({ series: 12, sesiones: 2, perfil: 1 });
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("GIVEN una sesión que cambia de alumno WHEN se actualiza THEN sus series siguen al nuevo dueño", async () => {
    await db.exec("BEGIN");
    try {
      await db.query(`UPDATE public.registro_sesiones SET alumno_id = $1 WHERE id = $2`, [ALUMNO_C, SESION_A2]);
      const duenos = await filas<{ alumno_id: string }>(
        `SELECT DISTINCT alumno_id::text FROM public.registro_series WHERE sesion_id = $1`,
        [SESION_A2],
      );
      expect(duenos).toEqual([{ alumno_id: ALUMNO_C }]);
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("GIVEN un respaldo anterior sin alumno_id WHEN service_role restaura registro_series THEN cada serie toma el dueño de su sesión", async () => {
    await db.exec("BEGIN");
    try {
      const respaldo = await filas<{ filas: unknown }>(`
        SELECT jsonb_agg(to_jsonb(rs) - 'alumno_id') AS filas FROM public.registro_series rs WHERE rs.sesion_id = '${SESION_B}'`);
      await db.query(`DELETE FROM public.registro_series WHERE sesion_id = $1`, [SESION_B]);
      await db.exec(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
      const [r] = await filas<{ n: number }>(`SELECT public.restaurar_filas_respaldo('registro_series', $1::jsonb) AS n`, [
        JSON.stringify(respaldo[0]!.filas),
      ]);
      expect(r!.n).toBe(6);
      const duenos = await filas<{ alumno_id: string }>(
        `SELECT DISTINCT alumno_id::text FROM public.registro_series WHERE sesion_id = $1`,
        [SESION_B],
      );
      expect(duenos).toEqual([{ alumno_id: ALUMNO_B }]);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
});
