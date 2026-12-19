import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// OPT-19 (GOZS-1649): `vista_pagos` arma la página con el cursor como condición del índice
// `idx_pagos_created_at_id`, en vez de un Join Filter contra un CTE `params`. Mismo contrato y mismos
// resultados que la versión de GOZS-1446, que se carga acá como `vista_pagos_anterior` para comparar.

const MIGRACION_ANTERIOR = "20261217140000_vista_pagos_keyset.sql";
const MIGRACION_NUEVA = "20261230201649_opt19_vista_pagos_cursor_en_indice.sql";

const ADMIN = "00000000-0000-0000-0000-0000001649ad";
const AUX = "00000000-0000-0000-0000-0000001649e1";
const ALUMNO = "00000000-0000-0000-0000-0000001649a1";
const CONTR = "16490000-0000-4000-8000-000000000011";

const DESDE = "2026-01-01T00:00:00Z";
const HASTA = "2027-01-01T00:00:00Z";

interface Cursor {
  created_at: string;
  id: string;
}
interface Pagina {
  filas: Array<{ id: string; created_at: string }>;
  cursor: Cursor | null;
}

let db: PGlite;

function leer(archivo: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8");
}

/** Cuerpo SQL de `vista_pagos` en una migración, con los parámetros como `$1..$4` (plan genérico). */
function cuerpo(archivo: string): string {
  const sql = leer(archivo);
  const inicio = sql.indexOf("AS $$") + "AS $$".length;
  const fin = sql.indexOf("$$;", inicio);
  return sql
    .slice(inicio, fin)
    .replace(/\bp_desde\b/g, "$1")
    .replace(/\bp_hasta\b/g, "$2")
    .replace(/\bp_cursor\b/g, "$3")
    .replace(/\bp_limite\b/g, "$4")
    .trim()
    .replace(/;$/, "");
}

function como<T>(sub: string, fn: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return fn(tx);
  });
}

async function pagina(fn: string, sub: string, cursor: Cursor | null, limite: number | null): Promise<Pagina> {
  return como(sub, async (tx) => {
    const r = await tx.query<{ v: Pagina }>(
      `SELECT public.${fn}($1::timestamptz, $2::timestamptz, $3::jsonb, $4::int) AS v`,
      [DESDE, HASTA, cursor ? JSON.stringify(cursor) : null, limite],
    );
    return r.rows[0]!.v;
  });
}

async function recorrer(fn: string, sub: string, limite: number): Promise<Pagina[]> {
  const paginas: Pagina[] = [];
  let cursor: Cursor | null = null;
  do {
    const p = await pagina(fn, sub, cursor, limite);
    paginas.push(p);
    cursor = p.cursor;
  } while (cursor && paginas.length < 200);
  return paginas;
}

/** Plan genérico (como dentro de la función) del cuerpo de `archivo`, con EXPLAIN ANALYZE y buffers. */
async function plan(archivo: string, cursor: Cursor | null): Promise<string> {
  return como(ADMIN, async (tx) => {
    await tx.query(`SET LOCAL plan_cache_mode = force_generic_plan`);
    await tx.query(`PREPARE opt19_q(timestamptz, timestamptz, jsonb, integer) AS ${cuerpo(archivo)}`);
    try {
      // EXPLAIN no acepta parámetros enlazados: los argumentos van como literales.
      const arg = cursor ? `'${JSON.stringify(cursor)}'` : "NULL";
      const r = await tx.query<{ "QUERY PLAN": string }>(
        `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) EXECUTE opt19_q('${DESDE}', '${HASTA}', ${arg}, 100)`,
      );
      return r.rows.map((x) => x["QUERY PLAN"]).join("\n");
    } finally {
      await tx.query(`DEALLOCATE opt19_q`);
    }
  });
}

/** Buffers leídos en el nodo raíz del plan (shared hit + read). */
function buffers(texto: string): number {
  const m = texto.match(/Buffers: shared( hit=(\d+))?( read=(\d+))?/);
  return Number(m?.[2] ?? 0) + Number(m?.[4] ?? 0);
}

describe("OPT-19 · vista_pagos con el cursor como condición del índice", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Copia de la función anterior para comparar resultados.
    const anterior = leer(MIGRACION_ANTERIOR)
      .replace(/public\.vista_pagos\(/g, "public.vista_pagos_anterior(")
      .replace(/^CREATE INDEX[\s\S]*?;\s*$/m, "");
    await db.exec(anterior);
    await db.exec(`
      INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
        ('${ADMIN}', 'admin@t1649', '{"rol":"ADMIN"}'),
        ('${AUX}', 'aux@t1649', '{"rol":"ENTRENADOR"}'),
        ('${ALUMNO}', 'alumno@t1649', '{"rol":"ALUMNO"}');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
        ('${ADMIN}', 'admin@t1649', 'Admin', 'ADMIN', 'ACTIVA', NULL),
        ('${AUX}', 'aux@t1649', 'Auxiliar', 'ENTRENADOR', 'ACTIVA', '${ADMIN}'),
        ('${ALUMNO}', 'alumno@t1649', 'Alumno', 'ALUMNO', 'ACTIVA', '${AUX}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado) VALUES
        ('${CONTR}', '${ALUMNO}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE');
      -- 250 pagos en grupos de 3 con el mismo created_at (escenario trampa: empates en el corte).
      INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at)
      SELECT '${CONTR}', '${ALUMNO}', 1000, 'EFECTIVO', 'CONFIRMADO', 'g-' || g,
             '2026-03-01T10:00:00Z'::timestamptz + ((g / 3) || ' hours')::interval
      FROM generate_series(1, 250) g;
    `);
  }, 60_000);

  it("la función sigue siendo SECURITY INVOKER, STABLE, con search_path vacío y sin permiso para anon", async () => {
    const r = await db.query<{ prosecdef: boolean; provolatile: string; proconfig: string[] | null }>(
      `SELECT prosecdef, provolatile, proconfig FROM pg_proc WHERE oid = 'public.vista_pagos(timestamptz, timestamptz, jsonb, integer)'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s", proconfig: ['search_path=""'] });
    await expect(
      db.transaction(async (tx) => {
        await tx.query(`SET LOCAL ROLE anon`);
        return tx.query(`SELECT public.vista_pagos('${DESDE}', '${HASTA}', NULL, 10)`);
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("TRAMPA: con empates de created_at en los cortes, el recorrido trae 250 filas sin repetir, en orden e igual al anterior", async () => {
    const nuevas = await recorrer("vista_pagos", ADMIN, 100);
    const anteriores = await recorrer("vista_pagos_anterior", ADMIN, 100);
    expect(nuevas).toHaveLength(3);
    expect(nuevas.at(-1)!.cursor).toBeNull();
    const filas = nuevas.flatMap((p) => p.filas);
    expect(filas).toHaveLength(250);
    expect(new Set(filas.map((f) => f.id)).size).toBe(250);
    const esperado = await db.query<{ id: string }>(
      `SELECT id FROM public.pagos WHERE created_at >= '${DESDE}' AND created_at < '${HASTA}' ORDER BY created_at DESC, id DESC`,
    );
    expect(filas.map((f) => f.id)).toEqual(esperado.rows.map((x) => x.id));
    // El primer corte cae dentro de un grupo empatado: el último de la página 1 y el primero de la 2
    // comparten created_at.
    expect(nuevas[0]!.filas.at(-1)!.created_at).toBe(nuevas[1]!.filas[0]!.created_at);
    expect(nuevas).toEqual(anteriores);
  });

  it("con p_cursor nulo (y con todos los argumentos nulos) el resultado es idéntico al anterior", async () => {
    expect(await pagina("vista_pagos", ADMIN, null, 100)).toEqual(await pagina("vista_pagos_anterior", ADMIN, null, 100));
    const todosNulos = (fn: string) =>
      como(ADMIN, async (tx) => (await tx.query<{ v: Pagina }>(`SELECT public.${fn}(NULL, NULL, NULL, NULL) AS v`)).rows[0]!.v);
    const nuevo = await todosNulos("vista_pagos");
    expect(nuevo.filas).toHaveLength(50);
    expect(nuevo).toEqual(await todosNulos("vista_pagos_anterior"));
  });

  it("un cursor sin `id` se sigue tomando como el uuid máximo, igual que antes", async () => {
    const primera = await pagina("vista_pagos", ADMIN, null, 100);
    const sinId = { created_at: primera.cursor!.created_at } as Cursor;
    expect(await pagina("vista_pagos", ADMIN, sinId, 50)).toEqual(await pagina("vista_pagos_anterior", ADMIN, sinId, 50));
  });

  it("un entrenador sin acceso financiero recibe filas [] y cursor null en cualquier página", async () => {
    const cursor = (await pagina("vista_pagos", ADMIN, null, 100)).cursor;
    expect(await pagina("vista_pagos", AUX, null, 100)).toEqual({ filas: [], cursor: null });
    expect(await pagina("vista_pagos", AUX, cursor, 100)).toEqual({ filas: [], cursor: null });
  });

  it("con 3.500 pagos, la página que sigue a la fila 2.900 usa el cursor como Index Cond y lee menos de 200 buffers", async () => {
    await db.exec(`
      INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at)
      SELECT '${CONTR}', '${ALUMNO}', 1, 'EFECTIVO', 'CONFIRMADO', 'vol-' || g,
             '2026-06-01T00:00:00Z'::timestamptz + (g || ' minutes')::interval
      FROM generate_series(1, 3250) g;
      REINDEX TABLE public.pagos;
      ANALYZE public.pagos;
    `);
    const fila = await db.query<{ created_at: string; id: string }>(
      `SELECT created_at, id FROM public.pagos WHERE created_at >= '${DESDE}' AND created_at < '${HASTA}'
       ORDER BY created_at DESC, id DESC OFFSET 2899 LIMIT 1`,
    );
    const cursor = { created_at: new Date(fila.rows[0]!.created_at).toISOString(), id: fila.rows[0]!.id };

    const nuevo = await plan(MIGRACION_NUEVA, cursor);
    const anterior = await plan(MIGRACION_ANTERIOR, cursor);
    expect(nuevo).toMatch(/Index Scan using idx_pagos_created_at_id on pagos/);
    expect(nuevo).toMatch(/Index Cond: .*ROW\(created_at, id\) < ROW\(/);
    expect(nuevo).not.toMatch(/Join Filter/);
    expect(anterior).toMatch(/Join Filter: .*ROW\(p\.created_at, p\.id\) < ROW\(/);

    const bNuevo = buffers(nuevo);
    const bAnterior = buffers(anterior);
    console.info(`[OPT-19 medido-local PGlite] buffers página tras fila 2.900: antes=${bAnterior} después=${bNuevo}`);
    expect(bNuevo).toBeGreaterThan(0);
    expect(bNuevo).toBeLessThan(200);
    expect(bNuevo).toBeLessThan(bAnterior);
  });

  it("llamando a la función real: la página profunda lee menos que antes y el recorrido completo también", async () => {
    // Buffers de una llamada a la función tal como la ejecuta PostgREST (los cuenta el nodo raíz).
    const medir = (fn: string, cursor: Cursor | null) =>
      como(ADMIN, async (tx) => {
        const arg = cursor ? `'${JSON.stringify(cursor)}'::jsonb` : "NULL::jsonb";
        const r = await tx.query<{ "QUERY PLAN": string }>(
          `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT public.${fn}('${DESDE}'::timestamptz, '${HASTA}'::timestamptz, ${arg}, 100)`,
        );
        return buffers(r.rows.map((x) => x["QUERY PLAN"]).join("\n"));
      });
    const recorrido = async (fn: string) => {
      const paginas = await recorrer(fn, ADMIN, 100);
      let total = 0;
      let cursor: Cursor | null = null;
      for (const p of paginas) {
        total += await medir(fn, cursor);
        cursor = p.cursor;
      }
      return { viajes: paginas.length, filas: paginas.flatMap((p) => p.filas).length, total };
    };
    const fila = await db.query<{ created_at: string; id: string }>(
      `SELECT created_at, id FROM public.pagos WHERE created_at >= '${DESDE}' AND created_at < '${HASTA}'
       ORDER BY created_at DESC, id DESC OFFSET 2899 LIMIT 1`,
    );
    const cursor = { created_at: new Date(fila.rows[0]!.created_at).toISOString(), id: fila.rows[0]!.id };
    const profundaAntes = await medir("vista_pagos_anterior", cursor);
    const profundaDespues = await medir("vista_pagos", cursor);
    const primeraAntes = await medir("vista_pagos_anterior", null);
    const primeraDespues = await medir("vista_pagos", null);
    const todoAntes = await recorrido("vista_pagos_anterior");
    const todoDespues = await recorrido("vista_pagos");
    console.info(
      `[OPT-19 medido-local PGlite, función real, admin, páginas de 100] primera: antes=${primeraAntes} después=${primeraDespues}; ` +
        `tras fila 2.900: antes=${profundaAntes} después=${profundaDespues}; ` +
        `recorrido (${todoDespues.viajes} viajes, ${todoDespues.filas} filas): antes=${todoAntes.total} después=${todoDespues.total}`,
    );
    expect(todoDespues.filas).toBe(todoAntes.filas);
    expect(profundaDespues).toBeLessThan(profundaAntes);
    expect(todoDespues.total).toBeLessThan(todoAntes.total);
  });
});
