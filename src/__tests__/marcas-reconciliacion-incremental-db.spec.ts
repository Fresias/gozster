import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1650 (OPT-21): la reconciliación nocturna de private.marcas_alumno_ejercicio pasa a ser
// incremental (solo los pares con actividad desde la marca de agua) y la completa corre una vez por
// semana. private.marcas_reconciliar() conserva firma y resultado.

const MIGRACION = "20261230173000_opt21_marcas_reconciliacion_incremental.sql";

const COACH = "00000000-0000-0000-0000-0000001650c1";
const EJ = [
  "16500000-0000-0000-0000-000000000001",
  "16500000-0000-0000-0000-000000000002",
  "16500000-0000-0000-0000-000000000003",
  "16500000-0000-0000-0000-000000000004",
];
const uuid = (grupo: number, n: number) => `00001650-${grupo.toString().padStart(4, "0")}-4000-8000-${n.toString(16).padStart(12, "0")}`;
const alumno = (n: number) => uuid(0, n);
const sesionDe = (a: number, j: number) => uuid(1, a * 1000 + j);

/** 300 alumnos × 4 ejercicios = 1.200 pares; 10 sesiones × 8 series por alumno = 24.000 series. */
const ALUMNOS = Array.from({ length: 300 }, (_, i) => 100 + i);

type Dif = { alumno_id: string; ejercicio_id: string; tipo: string };
type Estado = { desde: Date | null; incremental_at: Date | null; incremental_diferencias: number | null; completa_at: Date | null; completa_diferencias: number | null };

let db: PGlite;

async function como<T>(rol: "authenticated" | "service_role", sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return (await tx.query<T>(sql)).rows;
  });
}

const filas = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const incremental = (args = "") => filas<Dif>(`SELECT alumno_id, ejercicio_id, tipo FROM private.marcas_reconciliar_incremental(${args}) ORDER BY 1, 2`);
const completa = (args = "") => filas<Dif>(`SELECT alumno_id, ejercicio_id, tipo FROM private.marcas_reconciliar(${args}) ORDER BY 1, 2`);
const estado = async () => (await filas<Estado>(`SELECT * FROM private.marcas_reconciliacion_estado`))[0];
const registradas = async () => (await filas<{ n: number }>(`SELECT count(*)::int AS n FROM private.marcas_reconciliacion`))[0]!.n;

/** Ejecuta `sql` con los triggers de usuario de las tablas de registro apagados (como una carga masiva). */
async function sinTriggers(sql: string) {
  await db.transaction(async (tx) => {
    await tx.exec(`ALTER TABLE public.registro_series DISABLE TRIGGER USER; ALTER TABLE public.registro_sesiones DISABLE TRIGGER USER;`);
    await tx.exec(sql);
    await tx.exec(`ALTER TABLE public.registro_series ENABLE TRIGGER USER; ALTER TABLE public.registro_sesiones ENABLE TRIGGER USER;`);
  });
}

/**
 * Toda la actividad pasa a ser de hace 30 días (series, sesiones y resúmenes) y la marca de agua queda
 * hace 1 día: la incremental mira desde hace 25 horas.
 */
async function envejecerYMarcarAyer() {
  await sinTriggers(`
    UPDATE public.registro_series SET updated_at = now() - interval '30 days';
    UPDATE public.registro_sesiones SET updated_at = now() - interval '30 days';
    UPDATE private.marcas_alumno_ejercicio SET actualizado_at = now() - interval '30 days';
  `);
  await db.exec(`
    INSERT INTO private.marcas_reconciliacion_estado (unica, desde) VALUES (true, now() - interval '1 day')
    ON CONFLICT (unica) DO UPDATE SET desde = EXCLUDED.desde;
  `);
}

/** Corrompe el resumen de un par sin tocar actualizado_at (deriva que los triggers no ven). */
const corromper = (a: string, e: string) =>
  db.query(`UPDATE private.marcas_alumno_ejercicio SET mejor_peso = 999, pesos = '{999}' WHERE alumno_id = $1 AND ejercicio_id = $2`, [a, e]);

async function nuevaSesion(id: string, a: string, horas: number, estadoSesion = "COMPLETADA") {
  await db.query(
    `INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado) VALUES ($1, $2, now() - make_interval(hours => $3), $4)`,
    [id, a, horas, estadoSesion],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}','c@t1650');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol) VALUES ('${COACH}','c@t1650','Coach','ENTRENADOR')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
    INSERT INTO public.ejercicios (id, nombre) VALUES
      ('${EJ[0]}','Sentadilla 1650'),('${EJ[1]}','Press 1650'),('${EJ[2]}','Remo 1650'),('${EJ[3]}','Peso muerto 1650');
    INSERT INTO auth.users (id, email)
      SELECT ('00001650-0000-4000-8000-' || lpad(to_hex(a), 12, '0'))::uuid, 'a' || a || '@t1650' FROM generate_series(100, 399) a;
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
      SELECT ('00001650-0000-4000-8000-' || lpad(to_hex(a), 12, '0'))::uuid, 'a' || a || '@t1650', 'Alumno ' || a, 'ALUMNO', '${COACH}'
      FROM generate_series(100, 399) a
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
      SELECT ('00001650-0001-4000-8000-' || lpad(to_hex(a * 1000 + j), 12, '0'))::uuid,
             ('00001650-0000-4000-8000-' || lpad(to_hex(a), 12, '0'))::uuid,
             now() - interval '30 days' - make_interval(days => j * 3), 'COMPLETADA'
      FROM generate_series(100, 399) a, generate_series(0, 9) j;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT ('00001650-0001-4000-8000-' || lpad(to_hex(a * 1000 + j), 12, '0'))::uuid,
             (ARRAY['${EJ[0]}','${EJ[1]}','${EJ[2]}','${EJ[3]}']::uuid[])[k], s,
             40 + ((a * 7 + j * 3 + k * 11 + s) % 40) * 1.25, 1 + (a + j + k + s) % 8, true, 'NORMAL'
      FROM generate_series(100, 399) a, generate_series(0, 9) j, generate_series(1, 4) k, generate_series(1, 2) s;
  `);
  expect((await filas<{ n: number }>(`SELECT count(*)::int AS n FROM private.marcas_alumno_ejercicio`))[0]!.n).toBe(ALUMNOS.length * 4);
}, 180_000);

describe("GOZS-1650: migración y permisos", () => {
  it("la migración es idempotente y la completa sobre una tabla sana no devuelve filas", async () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await db.exec(sql);
    await db.exec(sql);
    expect(await completa("false")).toEqual([]);
  });

  it("solo service_role dispara las reconciliaciones a mano; el núcleo y el estado no se exponen", async () => {
    await expect(como("authenticated", COACH, `SELECT * FROM private.marcas_reconciliar_incremental(false)`)).rejects.toThrow(/permission denied/i);
    await expect(como("authenticated", COACH, `SELECT * FROM private.marcas_reconciliar_alcance(NULL, false)`)).rejects.toThrow(/permission denied/i);
    await expect(como("authenticated", COACH, `SELECT * FROM private.marcas_reconciliacion_estado`)).rejects.toThrow(/permission denied/i);
    await expect(como("service_role", null, `SELECT * FROM private.marcas_reconciliar_alcance(NULL, false)`)).rejects.toThrow(/permission denied/i);
    expect(await como("service_role", null, `SELECT * FROM private.marcas_reconciliar_incremental(false)`)).toEqual([]);
    expect(await como("service_role", null, `SELECT * FROM private.marcas_reconciliar(false)`)).toEqual([]);
    expect(await como("service_role", null, `SELECT count(*)::int AS n FROM private.marcas_reconciliacion_estado`)).toHaveLength(1);
    const rls = await filas<{ relrowsecurity: boolean }>(`SELECT relrowsecurity FROM pg_class WHERE oid = 'private.marcas_reconciliacion_estado'::regclass`);
    expect(rls[0]!.relrowsecurity).toBe(true);
  });
});

describe("GOZS-1650: primera corrida sin marca de agua", () => {
  it("recorre todos los pares (también los sin actividad) y deja desde y completa_at con valor", async () => {
    await envejecerYMarcarAyer();
    await db.exec(`DELETE FROM private.marcas_reconciliacion_estado`);
    await corromper(alumno(399), EJ[3]!);

    expect(await incremental()).toEqual([{ alumno_id: alumno(399), ejercicio_id: EJ[3], tipo: "distinta" }]);
    const e = await estado();
    expect(e?.desde).not.toBeNull();
    expect(e?.completa_at).not.toBeNull();
    expect(e?.completa_diferencias).toBe(1);
    expect(await completa("false")).toEqual([]);
  });
});

describe("GOZS-1650: incremental con marca de agua", () => {
  beforeEach(envejecerYMarcarAyer);

  it("corrige deriva en un par con actividad reciente, la registra y mueve la marca de agua", async () => {
    const a = alumno(101);
    await nuevaSesion(uuid(2, 1), a, 2);
    await db.query(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES ($1,$2,1,60,5,true)`,
      [uuid(2, 1), EJ[0]],
    );
    await corromper(a, EJ[0]!);
    const antes = await registradas();
    const marcaAnterior = (await estado())!.desde!;

    expect(await incremental()).toEqual([{ alumno_id: a, ejercicio_id: EJ[0], tipo: "distinta" }]);
    expect((await registradas()) - antes).toBe(1);
    expect(await completa("false")).toEqual([]);
    const e = await estado();
    expect(e!.desde!.getTime()).toBeGreaterThan(marcaAnterior.getTime());
    expect(e?.incremental_at).not.toBeNull();
    expect(e?.incremental_diferencias).toBe(1);
    expect(await incremental()).toEqual([]);
  });

  it("sin actividad desde la marca de agua no recorre pares: menos de 2.000 páginas y sin calcular ningún par", async () => {
    await db.exec(`VACUUM ANALYZE private.marcas_alumno_ejercicio, public.registro_series, public.registro_sesiones`);
    type Explain = { "QUERY PLAN": [{ Plan: Record<string, number> }] };
    const { inc, comp, calls } = await db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL track_functions = 'all'`);
      const q = <T,>(sql: string) => tx.query<T>(sql).then((r) => r.rows);
      const llamadas = async () =>
        (await q<{ n: number }>(`SELECT coalesce(sum(calls), 0)::int AS n FROM pg_stat_xact_user_functions WHERE schemaname = 'private' AND funcname = 'marcas_calcular_par'`))[0]!.n;
      const pag = async (sql: string) => {
        const rows = await q<Explain>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
        const plan = rows[0]!["QUERY PLAN"][0].Plan;
        return plan["Shared Hit Blocks"]! + plan["Shared Read Blocks"]!;
      };
      const c0 = await llamadas();
      const inc = await pag(`SELECT * FROM private.marcas_reconciliar_incremental(false)`);
      const c1 = await llamadas();
      const comp = await pag(`SELECT * FROM private.marcas_reconciliar(false)`);
      const c2 = await llamadas();
      return { inc, comp, calls: { incremental: c1 - c0, completa: c2 - c1 } };
    });
    console.info("GOZS-1650 páginas (incremental sin actividad / completa)", JSON.stringify({ inc, comp, calls }));

    expect(calls.incremental).toBe(0);
    expect(calls.completa).toBe(ALUMNOS.length * 4);
    expect(inc).toBeLessThan(2000);
    expect(comp).toBeGreaterThan(inc * 10);
  });

  it("la completa sigue viendo un par corrompido sin actividad en 30 días; la incremental no", async () => {
    await corromper(alumno(150), EJ[1]!);
    expect(await incremental()).toEqual([]);
    expect(await completa()).toEqual([{ alumno_id: alumno(150), ejercicio_id: EJ[1], tipo: "distinta" }]);
    expect(await completa("false")).toEqual([]);
    expect((await estado())?.completa_diferencias).toBe(1);
  });

  it("consultar sin corregir no mueve la marca de agua (incremental ni completa)", async () => {
    const marca = (await estado())!.desde;
    await incremental("false");
    expect((await estado())!.desde).toEqual(marca);
    await completa("false");
    expect((await estado())!.desde).toEqual(marca);
    // p_desde explícito tampoco la mueve (reproceso a mano de un período).
    await incremental(`true, interval '1 hour', now() - interval '2 days'`);
    expect((await estado())!.desde).toEqual(marca);
  });

  it("trampa: una serie insertada con triggers apagados se detecta por updated_at y se corrige", async () => {
    const a = alumno(200);
    await sinTriggers(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado, updated_at)
        VALUES ('${uuid(2, 2)}', '${a}', now() - interval '3 hours', 'COMPLETADA', now() - interval '30 days');
      INSERT INTO public.registro_series (sesion_id, alumno_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, updated_at)
        VALUES ('${uuid(2, 2)}', '${a}', '${EJ[2]}', 1, 300, 5, true, now());
    `);
    expect(await incremental()).toEqual([{ alumno_id: a, ejercicio_id: EJ[2], tipo: "distinta" }]);
    expect(await incremental()).toEqual([]);
    expect(await completa("false")).toEqual([]);
  });

  it("trampa: una sesión que cambia de estado con triggers apagados entra por registro_sesiones.updated_at", async () => {
    const a = alumno(210);
    await sinTriggers(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado, updated_at)
        VALUES ('${uuid(2, 3)}', '${a}', now() - interval '40 days', 'EN_CURSO', now() - interval '30 days');
      INSERT INTO public.registro_series (sesion_id, alumno_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, updated_at)
        VALUES ('${uuid(2, 3)}', '${a}', '${EJ[3]}', 1, 300, 5, true, now() - interval '30 days');
    `);
    expect(await incremental("false")).toEqual([]);
    await sinTriggers(`UPDATE public.registro_sesiones SET estado = 'COMPLETADA', updated_at = now() WHERE id = '${uuid(2, 3)}'`);
    expect(await incremental()).toEqual([{ alumno_id: a, ejercicio_id: EJ[3], tipo: "distinta" }]);
    expect(await completa("false")).toEqual([]);
  });

  it("trampa: borrar con triggers activos no deja diferencia y deja el par en el alcance por el resumen", async () => {
    const a = alumno(220);
    // Borrar todas las series del par: los triggers quitan el resumen y no hay diferencia.
    await db.query(`DELETE FROM public.registro_series WHERE alumno_id = $1 AND ejercicio_id = $2`, [a, EJ[0]]);
    expect(await filas(`SELECT 1 FROM private.marcas_alumno_ejercicio WHERE alumno_id = $1 AND ejercicio_id = $2`, [a, EJ[0]])).toEqual([]);
    expect(await incremental()).toEqual([]);

    // Borrar una serie de otro par: el borrado no deja updated_at en registro_series, pero el trigger
    // reescribe el resumen; si después ese resumen deriva, la incremental lo ve.
    await envejecerYMarcarAyer();
    await db.query(
      `DELETE FROM public.registro_series WHERE id = (SELECT id FROM public.registro_series WHERE alumno_id = $1 AND ejercicio_id = $2 ORDER BY peso_kg LIMIT 1)`,
      [a, EJ[1]],
    );
    // El trigger de volumen también sube registro_sesiones.updated_at: se envejece para que la única
    // señal del borrado sea marcas_alumno_ejercicio.actualizado_at (la rama del resumen).
    await sinTriggers(`UPDATE public.registro_sesiones SET updated_at = now() - interval '30 days' WHERE alumno_id = '${a}'`);
    expect(await incremental("false")).toEqual([]);
    await corromper(a, EJ[1]!);
    expect(await incremental()).toEqual([{ alumno_id: a, ejercicio_id: EJ[1], tipo: "distinta" }]);
    expect(await completa("false")).toEqual([]);
  });
});
