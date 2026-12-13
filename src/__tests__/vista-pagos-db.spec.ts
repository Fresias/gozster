import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1446 (T-21b, ADR-006): Pagos de Cobros por `vista_pagos(p_desde, p_hasta, p_cursor, p_limite)`,
// keyset por (created_at, id) DESC y filtro por período, con la RLS de `pagos` (SECURITY INVOKER).

const MIGRACION = "20261217140000_vista_pagos_keyset.sql";

const ADMIN = "00000000-0000-0000-0000-0000001446ad";
const AUX = "00000000-0000-0000-0000-0000001446e1";
const ALUMNO = "00000000-0000-0000-0000-0000001446a1";
const ALUMNO_AUX = "00000000-0000-0000-0000-0000001446a2";
const CONTR = "14460000-0000-4000-8000-000000000011";
const CONTR_AUX = "14460000-0000-4000-8000-000000000012";

// Período del test: todo 2026. Hay pagos fuera (2025 y 2027) que nunca deben salir.
const DESDE = "2026-01-01T00:00:00Z";
const HASTA = "2027-01-01T00:00:00Z";
// Dos pagos con la misma fecha, uno a cada lado del borde de la página (escenario trampa).
const EMPATE = "2026-06-15T12:00:00Z";
const EMPATE_A = "14460000-0000-4000-8000-0000000000e1";
const EMPATE_B = "14460000-0000-4000-8000-0000000000e2";

// 1 pago por día de 2026 (365) para ALUMNO, 1 por semana para ALUMNO_AUX, más los dos empatados.
const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@t1446', '{"rol":"ADMIN"}'),
    ('${AUX}', 'aux@t1446', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO}', 'alumno@t1446', '{"rol":"ALUMNO"}'),
    ('${ALUMNO_AUX}', 'alumno-aux@t1446', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ADMIN}', 'admin@t1446', 'Admin', 'ADMIN', 'ACTIVA', NULL),
    ('${AUX}', 'aux@t1446', 'Auxiliar', 'ENTRENADOR', 'ACTIVA', '${ADMIN}'),
    ('${ALUMNO}', 'alumno@t1446', 'Alumno', 'ALUMNO', 'ACTIVA', '${ADMIN}'),
    ('${ALUMNO_AUX}', 'alumno-aux@t1446', 'Alumno aux', 'ALUMNO', 'ACTIVA', '${AUX}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado) VALUES
    ('${CONTR}', '${ALUMNO}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE'),
    ('${CONTR_AUX}', '${ALUMNO_AUX}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE');

  INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at)
  SELECT '${CONTR}', '${ALUMNO}', 1000, 'EFECTIVO', 'CONFIRMADO', 'd-' || g, '2026-01-01T10:00:00Z'::timestamptz + (g || ' days')::interval
  FROM generate_series(0, 364) g;

  INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at)
  SELECT '${CONTR_AUX}', '${ALUMNO_AUX}', 2000, 'TRANSFERENCIA', 'CONFIRMADO', 's-' || g, '2026-01-02T11:00:00Z'::timestamptz + (g || ' weeks')::interval
  FROM generate_series(0, 51) g;

  INSERT INTO public.pagos (id, contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at) VALUES
    ('${EMPATE_A}', '${CONTR}', '${ALUMNO}', 1, 'EFECTIVO', 'CONFIRMADO', 'empate-a', '${EMPATE}'),
    ('${EMPATE_B}', '${CONTR}', '${ALUMNO}', 1, 'EFECTIVO', 'CONFIRMADO', 'empate-b', '${EMPATE}'),
    ('14460000-0000-4000-8000-0000000000f1', '${CONTR}', '${ALUMNO}', 1, 'EFECTIVO', 'CONFIRMADO', 'fuera-antes', '2025-12-31T23:59:59Z'),
    ('14460000-0000-4000-8000-0000000000f2', '${CONTR}', '${ALUMNO}', 1, 'EFECTIVO', 'CONFIRMADO', 'fuera-despues', '2027-01-01T00:00:00Z');
`;

interface Cursor {
  created_at: string;
  id: string;
}
interface Fila {
  id: string;
  created_at: string;
  alumno_id: string;
  monto: number;
}
interface Pagina {
  filas: Fila[];
  cursor: Cursor | null;
}

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function pagina(sub: string, cursor: Cursor | null, limite: number, desde = DESDE, hasta = HASTA): Promise<Pagina> {
  const r = await como<{ v: Pagina }>(
    sub,
    `SELECT public.vista_pagos($1::timestamptz, $2::timestamptz, $3::jsonb, $4::int) AS v`,
    [desde, hasta, cursor ? JSON.stringify(cursor) : null, limite],
  );
  return r.rows[0]!.v;
}

async function todas(sub: string, limite: number): Promise<{ ids: string[]; paginas: Pagina[] }> {
  const paginas: Pagina[] = [];
  let cursor: Cursor | null = null;
  do {
    const p = await pagina(sub, cursor, limite);
    paginas.push(p);
    cursor = p.cursor;
  } while (cursor && paginas.length < 1000);
  return { ids: paginas.flatMap((p) => p.filas.map((f) => f.id)), paginas };
}

async function esperadas(where: string): Promise<string[]> {
  const r = await db.query<{ id: string }>(
    `SELECT id FROM public.pagos WHERE created_at >= '${DESDE}' AND created_at < '${HASTA}' AND ${where}
     ORDER BY created_at DESC, id DESC`,
  );
  return r.rows.map((x) => x.id);
}

describe("GOZS-1446 · vista_pagos (keyset por período, RLS)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 60_000);

  it("la migración es idempotente y la función es SECURITY INVOKER, STABLE y con search_path vacío", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    const r = await db.query<{ prosecdef: boolean; provolatile: string; proconfig: string[] | null }>(
      `SELECT prosecdef, provolatile, proconfig FROM pg_proc WHERE oid = 'public.vista_pagos(timestamptz, timestamptz, jsonb, integer)'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s", proconfig: ['search_path=""'] });
    // anon no la ejecuta.
    await expect(
      db.transaction(async (tx) => {
        await tx.query(`SET LOCAL ROLE anon`);
        return tx.query(`SELECT public.vista_pagos('${DESDE}', '${HASTA}', NULL, 10)`);
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("la primera página trae `p_limite` filas del período, de la más nueva a la más vieja, y un cursor", async () => {
    const p = await pagina(ADMIN, null, 50);
    const todasEsperadas = await esperadas("true");
    expect(p.filas.map((f) => f.id)).toEqual(todasEsperadas.slice(0, 50));
    expect(p.cursor).toEqual({ created_at: p.filas[49]!.created_at, id: p.filas[49]!.id });
  });

  it("recorrer todas las páginas devuelve exactamente el período: nada fuera de rango, sin repetir ni perder", async () => {
    const { ids, paginas } = await todas(ADMIN, 50);
    const esperado = await esperadas("true");
    expect(esperado).toHaveLength(365 + 52 + 2);
    expect(ids).toEqual(esperado);
    expect(paginas.at(-1)!.cursor).toBeNull();
  });

  it("TRAMPA: dos pagos con la misma fecha en el borde de una página no se repiten ni se pierden", async () => {
    const esperado = await esperadas("true");
    const posA = esperado.indexOf(EMPATE_B); // DESC por id: B va antes que A
    expect(esperado[posA + 1]).toBe(EMPATE_A);
    // Página que corta justo entre los dos empatados.
    const primera = await pagina(ADMIN, null, posA + 1);
    expect(primera.filas.at(-1)!.id).toBe(EMPATE_B);
    const segunda = await pagina(ADMIN, primera.cursor, 5);
    expect(segunda.filas[0]!.id).toBe(EMPATE_A);
    expect(segunda.filas.map((f) => f.id)).not.toContain(EMPATE_B);
  });

  it("la misma página pedida dos veces con el mismo cursor devuelve las mismas filas aunque entre un pago nuevo", async () => {
    const primera = await pagina(ADMIN, null, 20);
    const antes = await pagina(ADMIN, primera.cursor, 20);
    await db.query(
      `INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at)
       VALUES ('${CONTR}', '${ALUMNO}', 7, 'EFECTIVO', 'CONFIRMADO', 'alta-intermedia', '2026-12-31T23:00:00Z')`,
    );
    const despues = await pagina(ADMIN, primera.cursor, 20);
    expect(despues).toEqual(antes);
    await db.query(`DELETE FROM public.pagos WHERE idempotency_key = 'alta-intermedia'`);
  });

  it("acota p_limite a [1, 500] y un período vacío devuelve [] sin cursor", async () => {
    expect((await pagina(ADMIN, null, 0)).filas).toHaveLength(1);
    expect((await pagina(ADMIN, null, 10_000)).filas).toHaveLength(419);
    expect(await pagina(ADMIN, null, 50, "2030-01-01T00:00:00Z", "2031-01-01T00:00:00Z")).toEqual({ filas: [], cursor: null });
  });

  it("TRAMPA: un auxiliar sin permiso financiero no recibe filas, igual que hoy", async () => {
    const r = await como<{ n: number }>(AUX, `SELECT count(*)::int AS n FROM public.pagos`);
    expect(r.rows[0]!.n).toBe(0);
    expect(await pagina(AUX, null, 50)).toEqual({ filas: [], cursor: null });
  });

  it("con permiso financiero, el auxiliar ve lo mismo que le deja ver la RLS de pagos (sus alumnos y los del ADMIN que lo asignó)", async () => {
    await como(ADMIN, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [AUX]);
    const visibles = await como<{ id: string }>(
      AUX,
      `SELECT id FROM public.pagos WHERE created_at >= '${DESDE}' AND created_at < '${HASTA}' ORDER BY created_at DESC, id DESC`,
    );
    const { ids } = await todas(AUX, 50);
    expect(ids).toEqual(visibles.rows.map((x) => x.id));
    expect(ids).toEqual(expect.arrayContaining(await esperadas(`alumno_id = '${ALUMNO_AUX}'`)));
    await como(ADMIN, `UPDATE public.perfiles SET acceso_financiero = false WHERE id = $1`, [AUX]);
  });

  it("EXPLAIN sobre el seed de volumen: usa el índice (created_at, id) y no hay seq scan sobre pagos", async () => {
    await db.exec(`
      INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at)
      SELECT '${CONTR}', '${ALUMNO}', 1, 'EFECTIVO', 'CONFIRMADO', 'vol-' || g, '2024-01-01'::timestamptz + (g || ' minutes')::interval
      FROM generate_series(1, 30000) g;
      ANALYZE public.pagos;
    `);
    // El cuerpo de vista_pagos (página con cursor), con los mismos parámetros que arma la función.
    const plan = await como<{ "QUERY PLAN": string }>(
      ADMIN,
      `EXPLAIN SELECT p.* FROM public.pagos p
       WHERE p.created_at >= $1::timestamptz AND p.created_at < $2::timestamptz
         AND (p.created_at, p.id) < ($3::timestamptz, $4::uuid)
       ORDER BY p.created_at DESC, p.id DESC LIMIT 51`,
      ["2024-01-01T00:00:00Z", "2027-01-01T00:00:00Z", "2024-01-15T00:00:00Z", "ffffffff-ffff-ffff-ffff-ffffffffffff"],
    );
    const texto = plan.rows.map((r) => r["QUERY PLAN"]).join("\n");
    expect(texto).toMatch(/Index Scan (Backward )?using idx_pagos_created_at_id on pagos/);
    expect(texto).not.toMatch(/Seq Scan on pagos/);
  });
});
