import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1447 (T-21c, ADR-006): «Historial de cambios» paginado por keyset con `vista_auditoria`.
// Trampa: filas con el mismo created_at en el borde de una página no se repiten ni se pierden
// (el cursor lleva `id`), y la RPC no cambia quién ve qué registro (SECURITY INVOKER + RLS).

const ADMIN = "00000000-0000-0000-0000-00000001447a";
const COACH_A = "00000000-0000-0000-0000-0000000144a1";
const COACH_B = "00000000-0000-0000-0000-0000000144b1";
const APOYO_A = "00000000-0000-0000-0000-0000000144a2";
const ALUMNO_A = "00000000-0000-0000-0000-0000000144a9";
const ALUMNO_B = "00000000-0000-0000-0000-0000000144b9";

const EJERCICIO = "14470000-0000-4000-8000-000000000001";
const MEMBRESIA = "14470000-0000-4000-8000-000000000002";
const PLAN_A = "14470000-0000-4000-8a00-000000000010";
const PLAN_B = "14470000-0000-4000-8b00-000000000010";
const CONTR_A = "14470000-0000-4000-8a00-000000000050";

/** Mismo instante para 7 filas de A: cualquier página de 3 corta en medio del empate. */
const EMPATE = "2026-12-01T12:00:00.123456+00:00";

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@t1447', '{"rol":"ADMIN"}'),
    ('${COACH_A}', 'a@t1447', '{"rol":"ENTRENADOR"}'),
    ('${COACH_B}', 'b@t1447', '{"rol":"ENTRENADOR"}'),
    ('${APOYO_A}', 'apoyo@t1447', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO_A}', 'alumno-a@t1447', '{"rol":"ALUMNO"}'),
    ('${ALUMNO_B}', 'alumno-b@t1447', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ADMIN}', 'admin@t1447', 'Admin', 'ADMIN', 'ACTIVA', NULL),
    ('${COACH_A}', 'a@t1447', 'Coach A', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${COACH_B}', 'b@t1447', 'Coach B', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${APOYO_A}', 'apoyo@t1447', 'Apoyo A', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ALUMNO_A}', 'alumno-a@t1447', 'Alumno A', 'ALUMNO', 'ACTIVA', '${COACH_A}'),
    ('${ALUMNO_B}', 'alumno-b@t1447', 'Alumno B', 'ALUMNO', 'ACTIVA', '${COACH_B}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  UPDATE public.perfiles SET acceso_financiero = true WHERE id IN ('${COACH_A}', '${COACH_B}');
  -- Apoyo sin permiso financiero: ve la rutina del alumno A, no sus contrataciones.
  UPDATE public.perfiles SET profesor_apoyo_id = '${APOYO_A}', apoyo_acceso_financiero = false WHERE id = '${ALUMNO_A}';

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1447');
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
    VALUES ('${MEMBRESIA}', 'Plan 1447', NULL, 2, 1, 35000);
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre) VALUES
    ('${PLAN_A}', '${COACH_A}', '${ALUMNO_A}', 'Plan A'),
    ('${PLAN_B}', '${COACH_B}', '${ALUMNO_B}', 'Plan B');
  INSERT INTO public.contrataciones
    (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES ('${CONTR_A}', '${ALUMNO_A}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEMBRESIA}', 35000);

  -- A: 7 filas empatadas en created_at + 4 escalonadas + 1 contratación. B: 3 filas.
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, created_at, autorizado_por)
    SELECT 'planes_entrenamiento', '${PLAN_A}', 'UPDATE', 'aud-A-empate-' || g, '${EMPATE}'::timestamptz, '${COACH_A}'
    FROM generate_series(1, 7) g;
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, created_at)
    SELECT 'planes_entrenamiento', '${PLAN_A}', 'INSERT', 'aud-A-' || g, '${EMPATE}'::timestamptz + g * interval '1 second' * (CASE WHEN g % 2 = 0 THEN 1 ELSE -1 END)
    FROM generate_series(1, 4) g;
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, created_at)
    VALUES ('contrataciones', '${CONTR_A}', 'EXTENSION_EXCEPCIONAL', 'aud-A-contr', '${EMPATE}'::timestamptz - interval '1 hour');
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, created_at)
    SELECT 'planes_entrenamiento', '${PLAN_B}', 'UPDATE', 'aud-B-' || g, '${EMPATE}'::timestamptz
    FROM generate_series(1, 3) g;
`;

interface FilaVista {
  id: string;
  entidad: string;
  accion: string;
  motivo: string | null;
  created_at: string;
  autor_nombre: string | null;
}
interface Pagina {
  filas: FilaVista[];
  siguiente: { created_at: string; id: string } | null;
}

let db: PGlite;

function conClaims<T>(base: PGlite, sub: string, sql: string, params: unknown[] = []) {
  return base.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function pagina(
  sub: string,
  opts: { cursor?: Pagina["siguiente"]; limite?: number; entidad?: string; accion?: string } = {},
): Promise<Pagina> {
  const r = await conClaims<{ v: Pagina }>(db, sub, `SELECT public.vista_auditoria($1::jsonb, $2, $3, $4) AS v`, [
    opts.cursor ? JSON.stringify(opts.cursor) : null,
    opts.limite ?? null,
    opts.entidad ?? null,
    opts.accion ?? null,
  ]);
  return r.rows[0]!.v;
}

async function todasLasPaginas(sub: string, limite: number, filtro: { entidad?: string; accion?: string } = {}) {
  const filas: FilaVista[] = [];
  let cursor: Pagina["siguiente"] = null;
  for (let i = 0; i < 100; i++) {
    const p = await pagina(sub, { ...filtro, cursor, limite });
    filas.push(...p.filas);
    if (!p.siguiente) return filas;
    cursor = p.siguiente;
  }
  throw new Error("la paginación no termina");
}

/** Lo que la RLS deja ver con un SELECT directo, en el orden de la vista. */
async function visiblesDirecto(sub: string, filtro: { entidad?: string; accion?: string } = {}) {
  const r = await conClaims<{ id: string }>(
    db,
    sub,
    `SELECT id FROM public.auditoria_cambios
     WHERE ($1::text IS NULL OR entidad = $1) AND ($2::text IS NULL OR accion = $2)
     ORDER BY created_at DESC, id DESC`,
    [filtro.entidad ?? null, filtro.accion ?? null],
  );
  return r.rows.map((f) => f.id);
}

describe("GOZS-1447 · vista_auditoria: historial de cambios por keyset", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  });

  it("TRAMPA: con 7 filas del mismo instante y páginas de 3, ninguna se repite ni se pierde", async () => {
    const filas = await todasLasPaginas(COACH_A, 3);
    const ids = filas.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(await visiblesDirecto(COACH_A));
    expect(filas.filter((f) => f.motivo?.startsWith("aud-A-empate-"))).toHaveLength(7);
  });

  it.each([1, 2, 5, 50])("páginas de %i recorren exactamente lo visible, en orden (created_at, id) desc", async (n) => {
    expect((await todasLasPaginas(ADMIN, n)).map((f) => f.id)).toEqual(await visiblesDirecto(ADMIN));
  });

  it("el mismo cursor devuelve las mismas filas aunque entre una alta más nueva en el medio", async () => {
    const primera = await pagina(COACH_A, { limite: 4 });
    expect(primera.siguiente).not.toBeNull();
    const antes = await pagina(COACH_A, { cursor: primera.siguiente, limite: 4 });
    await db.exec(
      `INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo) VALUES ('planes_entrenamiento', '${PLAN_A}', 'UPDATE', 'aud-A-nueva')`,
    );
    const despues = await pagina(COACH_A, { cursor: primera.siguiente, limite: 4 });
    expect(despues).toEqual(antes);
    await db.exec(`DELETE FROM public.auditoria_cambios WHERE motivo = 'aud-A-nueva'`);
  });

  it("la última página no trae cursor; la de tamaño exacto tampoco promete otra", async () => {
    const total = (await visiblesDirecto(COACH_A)).length;
    const exacta = await pagina(COACH_A, { limite: total });
    expect(exacta.filas).toHaveLength(total);
    expect(exacta.siguiente).toBeNull();
    const corta = await pagina(COACH_A, { limite: total - 1 });
    expect(corta.siguiente).toEqual({ created_at: expect.any(String), id: corta.filas.at(-1)!.id });
  });

  it("sin límite son 50; el límite se acota a 1..100", async () => {
    await db.exec(`
      INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, created_at)
      SELECT 'otra_entidad', gen_random_uuid(), 'UPDATE', 'aud-relleno', '2020-01-01'::timestamptz + g * interval '1 minute'
      FROM generate_series(1, 120) g`);
    expect((await pagina(ADMIN)).filas).toHaveLength(50);
    expect((await pagina(ADMIN, { limite: 1000 })).filas).toHaveLength(100);
    expect((await pagina(ADMIN, { limite: 0 })).filas).toHaveLength(1);
    await db.exec(`DELETE FROM public.auditoria_cambios WHERE motivo = 'aud-relleno'`);
  });

  it("trae el nombre del autor y los valores del cambio", async () => {
    const filas = await todasLasPaginas(COACH_A, 50);
    const nombre = (await db.query<{ n: string }>(`SELECT nombre_completo AS n FROM public.perfiles WHERE id = '${COACH_A}'`)).rows[0]!.n;
    expect(nombre).toBeTruthy();
    expect(filas.find((f) => f.motivo === "aud-A-empate-1")?.autor_nombre).toBe(nombre);
    expect(filas.find((f) => f.motivo === "aud-A-1")?.autor_nombre).toBeNull();
  });

  it.each([
    ["admin", ADMIN],
    ["coach A", COACH_A],
    ["coach B", COACH_B],
    ["apoyo de A sin permiso financiero", APOYO_A],
    ["alumno A", ALUMNO_A],
  ])("%s: la RPC ve exactamente lo mismo que la RLS de la tabla", async (_n, sub) => {
    expect((await todasLasPaginas(sub, 4)).map((f) => f.id)).toEqual(await visiblesDirecto(sub));
  });

  it("coach B no ve nada de A; el apoyo sin permiso financiero no ve la contratación; el alumno no ve nada", async () => {
    // Sin motivo quedan las filas que escriben los triggers al crear el plan de B: también son de B.
    const coachB = (await todasLasPaginas(COACH_B, 50)).map((f) => f.motivo).filter(Boolean).sort();
    expect(coachB).toEqual(["aud-B-1", "aud-B-2", "aud-B-3"]);
    const apoyo = await todasLasPaginas(APOYO_A, 50);
    expect(apoyo.length).toBeGreaterThan(0);
    expect(apoyo.some((f) => f.entidad === "contrataciones")).toBe(false);
    expect(await todasLasPaginas(COACH_A, 50)).toEqual(expect.arrayContaining([expect.objectContaining({ motivo: "aud-A-contr" })]));
    expect(await todasLasPaginas(ALUMNO_A, 50)).toEqual([]);
  });

  it.each([
    [{ entidad: "contrataciones" }],
    [{ accion: "INSERT" }],
    [{ entidad: "planes_entrenamiento", accion: "UPDATE" }],
  ])("filtro %o: pagina sobre el subconjunto y no lo filtra solo en lo ya cargado", async (filtro) => {
    const esperado = await visiblesDirecto(ADMIN, filtro);
    expect(esperado.length).toBeGreaterThan(0);
    expect((await todasLasPaginas(ADMIN, 2, filtro)).map((f) => f.id)).toEqual(esperado);
  });
});

describe("GOZS-1447 · vista_auditoria con volumen: usa el índice (created_at, id), sin seq scan", () => {
  let vol: PGlite;

  beforeAll(async () => {
    vol = await crearDbMigrada();
    await vol.exec(SEED);
    // ~2 años de cambios: 30 mil filas del alumno A y 30 mil de otra entidad.
    await vol.exec(`
      INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, created_at)
      SELECT CASE WHEN g % 2 = 0 THEN 'planes_entrenamiento' ELSE 'otra_entidad' END,
             CASE WHEN g % 2 = 0 THEN '${PLAN_A}'::uuid ELSE gen_random_uuid() END,
             'UPDATE', 'vol', now() - g * interval '35 minutes'
      FROM generate_series(1, 60000) g;
      ANALYZE public.auditoria_cambios;`);
  }, 120_000);

  /** Cuerpo real de la función con los parámetros reemplazados, para poder hacer EXPLAIN del plan interno. */
  async function planDelCuerpo(sub: string, cursor: string | null, entidad: string | null) {
    const src = (
      await vol.query<{ prosrc: string }>(`SELECT prosrc FROM pg_proc WHERE proname = 'vista_auditoria'`)
    ).rows[0]!.prosrc;
    const lit = (v: string | null, tipo: string) => (v === null ? `NULL::${tipo}` : `'${v}'::${tipo}`);
    const cuerpo = src
      .replace(/\bp_cursor\b/g, lit(cursor, "jsonb"))
      .replace(/\bp_limite\b/g, "50")
      .replace(/\bp_entidad\b/g, lit(entidad, "text"))
      .replace(/\bp_accion\b/g, "NULL::text");
    const r = await conClaims<{ "QUERY PLAN": string }>(vol, sub, `EXPLAIN (COSTS OFF) ${cuerpo}`);
    return r.rows.map((f) => f["QUERY PLAN"]).join("\n");
  }

  it.each([
    ["admin, primera página", ADMIN, null, null],
    ["coach A, primera página", COACH_A, null, null],
    ["coach A, página profunda", COACH_A, "deep", null],
    ["admin, filtro por entidad y página profunda", ADMIN, "deep", "planes_entrenamiento"],
  ])("%s", async (_n, sub, modo, entidad) => {
    let cursor: string | null = null;
    if (modo === "deep") {
      const f = (
        await vol.query<{ created_at: string; id: string }>(
          `SELECT to_jsonb(created_at) #>> '{}' AS created_at, id FROM public.auditoria_cambios ORDER BY created_at DESC, id DESC OFFSET 40000 LIMIT 1`,
        )
      ).rows[0]!;
      cursor = JSON.stringify({ created_at: f.created_at, id: f.id });
    }
    const plan = await planDelCuerpo(sub, cursor, entidad);
    console.info(`[EXPLAIN vista_auditoria · ${_n}]\n${plan}`);
    expect(plan).toMatch(/Index Scan Backward using idx_auditoria_cambios_created_at_id on auditoria_cambios a/);
    expect(plan).toMatch(/Index Cond: \(ROW\(created_at, id\) < ROW\(/);
    expect(plan).not.toMatch(/Seq Scan on auditoria_cambios/);
  });
});
