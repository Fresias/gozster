import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { auto_explain } from "@electric-sql/pglite/contrib/auto_explain";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, construirDbMigradaDesdeCero, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// OPT-20 (GOZS-1643): series_recientes_por_ejercicio entra por idx_registro_series_alumno_ejercicio y no recorre
// registro_sesiones entera. El plan se lee con auto_explain (sentencias anidadas de la función). Datos inventados.

const MIG = "20261230164300_opt20_series_recientes_por_alumno.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");
// La función anterior (GOZS-1255), con otro nombre, para comparar filas y plan contra la misma base.
const SQL_ANTERIOR = fs
  .readFileSync(path.join(MIGRATIONS_DIR, "20261207120000_series_recientes_por_ejercicio.sql"), "utf-8")
  .replaceAll("public.series_recientes_por_ejercicio", "public.series_recientes_anterior_1255");

const COACH = "00000000-0000-4000-8000-0000001643c1"; // entrenador de A y B, que también entrena
const COACH2 = "00000000-0000-4000-8000-0000001643c2"; // entrenador de C
const A = "00000000-0000-4000-8000-0000001643a1";
const B = "00000000-0000-4000-8000-0000001643b1";
const C = "00000000-0000-4000-8000-0000001643d1";
const E = ["30000000-0000-4000-8000-000000164301", "30000000-0000-4000-8000-000000164302", "30000000-0000-4000-8000-000000164303"];
const PERSONAS = [A, B, C, COACH];

let db: PGlite;

async function crearDbConAutoExplain(): Promise<PGlite> {
  const extensions = { pgcrypto, auto_explain };
  const ruta = inject("pgliteSnapshotPath");
  if (ruta && fs.existsSync(ruta)) {
    return PGlite.create({ extensions, loadDataDir: new Blob([new Uint8Array(fs.readFileSync(ruta))]) });
  }
  // Sin snapshot: se migra desde cero y se copia a una instancia con auto_explain.
  const base = await construirDbMigradaDesdeCero();
  const dump = await base.dumpDataDir("none");
  await base.close();
  return PGlite.create({ extensions, loadDataDir: dump });
}

type Fila = { ejercicio_id: string; sesion_id: string; numero_serie: number; peso_kg: string; fecha: string };

/** Ejecuta la RPC como `sub` (rol authenticated) y devuelve las filas y los planes internos que registró auto_explain. */
async function rpc(sub: string, ids: string[], alumno: string | null, limite = 50, fn = "series_recientes_por_ejercicio") {
  const planes: string[] = [];
  const { rows } = await db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<Fila>(`SELECT * FROM public.${fn}($1::uuid[], $2::uuid, $3)`, [ids, alumno, limite], {
      onNotice: (n) => {
        if (n.message?.includes("Query Text")) planes.push(n.message);
      },
    });
  });
  return { rows, plan: planes.join("\n") };
}

beforeAll(async () => {
  db = await crearDbConAutoExplain();
  await aplicarMigracion(db, SQL_MIG); // idempotente
  await aplicarMigracion(db, SQL_ANTERIOR);
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}','c1643@t'),('${COACH2}','c2_1643@t'),('${A}','a1643@t'),('${B}','b1643@t'),('${C}','d1643@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH}','c1643@t','Coach 1643','ENTRENADOR',NULL),
      ('${COACH2}','c2_1643@t','Coach2 1643','ENTRENADOR',NULL),
      ('${A}','a1643@t','Alumno A','ALUMNO','${COACH}'),
      ('${B}','b1643@t','Alumno B','ALUMNO','${COACH}'),
      ('${C}','d1643@t','Alumno C','ALUMNO','${COACH2}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${E[0]}','Sentadilla 1643','{PIERNAS}','${COACH}'),('${E[1]}','Remo 1643','{ESPALDA}','${COACH}'),
      ('${E[2]}','Press 1643','{PECHO}','${COACH}')
    ON CONFLICT (id) DO NOTHING;
  `);
  // 4 personas × 60 sesiones × 3 ejercicios × 4 series. Peso = 100·persona + sesión, para reconocer de quién es cada fila.
  await db.exec(`
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha)
      SELECT md5(p.id::text || g)::uuid, p.id, timestamptz '2026-06-01 10:00+00' + make_interval(days => g)
      FROM unnest(ARRAY['${PERSONAS.join("','")}']::uuid[]) WITH ORDINALITY AS p(id, i), generate_series(1, 60) g;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5(p.id::text || g)::uuid, e, n, 100 * p.i + g, 8, true, 'NORMAL'
      FROM unnest(ARRAY['${PERSONAS.join("','")}']::uuid[]) WITH ORDINALITY AS p(id, i), generate_series(1, 60) g,
           unnest(ARRAY['${E.join("','")}']::uuid[]) e, generate_series(1, 4) n;
    -- El resto del gimnasio: sesiones de C sin series de estos ejercicios. Así registro_sesiones pesa como en
    -- producción y un recorrido completo deja de ser gratis para el planificador.
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha)
      SELECT gen_random_uuid(), '${C}', timestamptz '2025-01-01 10:00+00' + make_interval(mins => g)
      FROM generate_series(1, 20000) g;
    ANALYZE public.registro_sesiones;
    ANALYZE public.registro_series;
    LOAD 'auto_explain';
    SET auto_explain.log_min_duration = 0;
    SET auto_explain.log_nested_statements = on;
    SET auto_explain.log_level = notice;
  `);
}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe("OPT-20: plan de series_recientes_por_ejercicio", () => {
  it("escenario trampa: entra por idx_registro_series_alumno_ejercicio y no recorre registro_sesiones entera", async () => {
    const { rows, plan } = await rpc(A, E, A);
    expect(rows).toHaveLength(150); // 50 por ejercicio
    expect(plan).toMatch(/registro_series/);
    expect(plan).toMatch(/idx_registro_series_alumno_ejercicio/);
    expect(plan).not.toMatch(/Seq Scan on registro_sesiones/);
    expect(plan).not.toMatch(/Seq Scan on registro_series/);
  });

  it("mismas filas que la función anterior para el alumno (p_limite 200) y misma cantidad con 50", async () => {
    const clave = (r: Fila) => `${r.ejercicio_id}|${r.sesion_id}|${r.numero_serie}|${Number(r.peso_kg)}`;
    const nueva = (await rpc(A, E, A, 200)).rows.map(clave).sort();
    const anterior = (await rpc(A, E, A, 200, "series_recientes_anterior_1255")).rows.map(clave).sort();
    expect(nueva).toHaveLength(600);
    expect(nueva).toEqual(anterior);

    const { rows } = await rpc(A, E, A);
    expect(rows).toHaveLength((await rpc(A, E, A, 50, "series_recientes_anterior_1255")).rows.length);
    for (const e of E) {
      const pesos = rows.filter((r) => r.ejercicio_id === e).map((r) => Number(r.peso_kg));
      // 50 series = 12 sesiones y media de A (peso 148..160), de la más reciente a la más vieja.
      expect(pesos).toHaveLength(50);
      expect(Math.min(...pesos)).toBe(148);
      expect(Math.max(...pesos)).toBe(160);
    }
    const fechas = rows.filter((r) => r.ejercicio_id === E[0]).map((r) => new Date(r.fecha).getTime());
    expect(fechas).toEqual([...fechas].sort((x, y) => y - x));
  });

  it("control: la función anterior recorre registro_series entera (lo que esta migración evita)", async () => {
    const { plan } = await rpc(A, E, A, 50, "series_recientes_anterior_1255");
    expect(plan).toMatch(/Seq Scan on registro_series/);
    expect(plan).not.toMatch(/idx_registro_series_alumno_ejercicio/);
  });

  it("un alumno que pide el id de otro recibe 0 filas", async () => {
    expect((await rpc(A, E, B)).rows).toHaveLength(0);
    expect((await rpc(C, E, A)).rows).toHaveLength(0);
  });

  it("el entrenador ve las series de su alumno y 0 de un alumno de otro entrenador", async () => {
    const propio = await rpc(COACH, [E[0]!], A);
    expect(propio.rows).toHaveLength(50);
    expect(propio.rows.every((r) => Number(r.peso_kg) > 100 && Number(r.peso_kg) < 200)).toBe(true);
    expect((await rpc(COACH, [E[0]!], C)).rows).toHaveLength(0);
    expect((await rpc(COACH2, [E[0]!], A)).rows).toHaveLength(0);
  });

  it("un entrenador que también entrena, sin p_alumno_id, solo recibe series propias (y entra por el índice)", async () => {
    const { rows, plan } = await rpc(COACH, [E[0]!], null);
    expect(rows).toHaveLength(50);
    // COACH es la persona 4: pesos 400 + sesión.
    expect(rows.every((r) => Number(r.peso_kg) > 400 && Number(r.peso_kg) < 500)).toBe(true);
    expect(plan).toMatch(/idx_registro_series_alumno_ejercicio/);
    expect(plan).not.toMatch(/Seq Scan on registro_sesiones/);
  });

  it("es SECURITY INVOKER y mantiene la firma", async () => {
    const r = await db.query<{ prosecdef: boolean; ret: string }>(
      `SELECT prosecdef, pg_get_function_result(oid) AS ret FROM pg_proc
        WHERE oid = 'public.series_recientes_por_ejercicio(uuid[], uuid, integer)'::regprocedure`,
    );
    expect(r.rows[0]?.prosecdef).toBe(false);
    expect(r.rows[0]?.ret).toMatch(/^TABLE\(ejercicio_id uuid, sesion_id uuid, numero_serie integer/);
  });
});
