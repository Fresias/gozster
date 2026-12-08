import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1255: RPC series_recientes_por_ejercicio (SECURITY INVOKER) y RLS de las tablas que lee
// la lectura anidada del plan, sobre Postgres real (PGlite). Datos inventados.

const MIG = "20261207120000_series_recientes_por_ejercicio.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001255c1";
const A = "00000000-0000-4000-8000-0000001255a1";
const B = "00000000-0000-4000-8000-0000001255b1";
const E1 = "30000000-0000-4000-8000-000000125501";
const E2 = "30000000-0000-4000-8000-000000125502";
const PLAN_A = "40000000-0000-4000-8000-0000001255a1";
const PLAN_B = "40000000-0000-4000-8000-0000001255b1";
const DIA_A = "50000000-0000-4000-8000-0000001255a1";
const DIA_B = "50000000-0000-4000-8000-0000001255b1";

let db: PGlite;

type Rol = "anon" | "authenticated";

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

type FilaRpc = { ejercicio_id: string; sesion_id: string; numero_serie: number; peso_kg: string; reps_hechas: number; set_type: string; fecha: string };
const rpc = (sub: string | null, ids: string[], alumno: string | null = null, limite = 50, rol: Rol = "authenticated") =>
  como<FilaRpc>(rol, sub, `SELECT * FROM public.series_recientes_por_ejercicio($1::uuid[], $2::uuid, $3)`, [ids, alumno, limite]);

beforeAll(async () => {
  db = await crearDbMigrada();
  // Idempotencia: la migración se puede volver a aplicar.
  await aplicarMigracion(db, SQL_MIG);
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}','c1255@t'),('${A}','a1255@t'),('${B}','b1255@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH}','c1255@t','Coach 1255','ENTRENADOR',NULL),
      ('${A}','a1255@t','Alumno A','ALUMNO','${COACH}'),
      ('${B}','b1255@t','Alumno B','ALUMNO','${COACH}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${E1}','Sentadilla 1255','{PIERNAS}','${COACH}'),('${E2}','Remo 1255','{ESPALDA}','${COACH}')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, estado) VALUES
      ('${PLAN_A}','Plan A','${A}','${COACH}','ACTIVO'),('${PLAN_B}','Plan B','${B}','${COACH}','ACTIVO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_A}','${PLAN_A}','Día A',1),('${DIA_B}','${PLAN_B}','Día B',1);
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos) VALUES
      ('${DIA_A}','${E1}',1,3,'8',90),('${DIA_B}','${E1}',1,3,'8',90);
  `);
  // A: 12 sesiones (una por día) con 5 series válidas de E1 → 60 filas (el tope por ejercicio es 50),
  // más series que la RPC debe descartar. E2 tiene 1 sola sesión.
  await db.exec(`
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha)
      SELECT ('70000000-0000-4000-8000-0000001255' || lpad(g::text, 2, '0'))::uuid, '${A}', timestamptz '2026-11-01 10:00+00' + make_interval(days => g)
      FROM generate_series(1, 12) g;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT ('70000000-0000-4000-8000-0000001255' || lpad(g::text, 2, '0'))::uuid, '${E1}', n, 60 + g, 8, true, 'NORMAL'
      FROM generate_series(1, 12) g, generate_series(1, 5) n;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type) VALUES
      ('70000000-0000-4000-8000-000000125512','${E1}',6,40,8,true,'WARMUP'),
      ('70000000-0000-4000-8000-000000125512','${E1}',7,90,8,false,'NORMAL'),
      ('70000000-0000-4000-8000-000000125512','${E1}',8,90,0,true,'NORMAL'),
      ('70000000-0000-4000-8000-000000125512','${E2}',1,50,10,true,'NORMAL');
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES
      ('70000000-0000-4000-8000-0000001255b1','${B}', timestamptz '2026-12-01 10:00+00');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type) VALUES
      ('70000000-0000-4000-8000-0000001255b1','${E1}',1,200,5,true,'NORMAL');
  `);
}, 120_000);

describe("GOZS-1255: series_recientes_por_ejercicio", () => {
  it("es SECURITY INVOKER y anon no la puede ejecutar", async () => {
    const r = await db.query<{ prosecdef: boolean }>(
      `SELECT prosecdef FROM pg_proc WHERE oid = 'public.series_recientes_por_ejercicio(uuid[], uuid, integer)'::regprocedure`,
    );
    expect(r.rows[0]?.prosecdef).toBe(false);
    await expect(rpc(null, [E1], null, 50, "anon")).rejects.toThrow(/permission denied/);
  });

  it("1 lectura para todos los ejercicios: hasta 50 por ejercicio, las más recientes, sin WARMUP/incompletas/0 reps", async () => {
    const { rows } = await rpc(A, [E1, E2], A);
    const e1 = rows.filter((r) => r.ejercicio_id === E1);
    const e2 = rows.filter((r) => r.ejercicio_id === E2);
    expect(e1).toHaveLength(50);
    expect(e2).toHaveLength(1);
    // Las 50 más recientes: sesiones 3..12 (las 2 más viejas quedan afuera).
    expect(Math.min(...e1.map((r) => Number(r.peso_kg)))).toBe(63);
    expect(e1.every((r) => r.set_type === "NORMAL" && r.reps_hechas >= 1)).toBe(true);
    expect(e1.some((r) => Number(r.peso_kg) === 40 || Number(r.peso_kg) === 90)).toBe(false);
    const fechas = e1.map((r) => new Date(r.fecha).getTime());
    expect(fechas).toEqual([...fechas].sort((x, y) => y - x));
  });

  it("p_limite acota por ejercicio", async () => {
    const { rows } = await rpc(A, [E1, E2], A, 5);
    expect(rows.filter((r) => r.ejercicio_id === E1)).toHaveLength(5);
    expect(rows.filter((r) => r.ejercicio_id === E2)).toHaveLength(1);
  });

  it("escenario trampa: el alumno A no ve series del alumno B, aunque pida su id (RLS, no la UI)", async () => {
    expect((await rpc(A, [E1], B)).rows).toHaveLength(0);
    const sinFiltro = await rpc(A, [E1]);
    expect(sinFiltro.rows.some((r) => Number(r.peso_kg) === 200)).toBe(false);
    // B sí ve la suya.
    expect((await rpc(B, [E1], B)).rows.map((r) => Number(r.peso_kg))).toEqual([200]);
  });
});

describe("GOZS-1255: RLS de la lectura anidada del plan (perfiles → planes → días → ejercicios en rutina)", () => {
  const leerPlan = (sub: string, alumno: string) =>
    como<{ perfil: number; planes: number; dias: number; ejercicios: number }>(
      "authenticated",
      sub,
      `SELECT
         (SELECT count(*) FROM public.perfiles WHERE id = $1)::int AS perfil,
         (SELECT count(*) FROM public.planes_entrenamiento WHERE alumno_id = $1)::int AS planes,
         (SELECT count(*) FROM public.dias_rutina d JOIN public.planes_entrenamiento p ON p.id = d.plan_id WHERE p.alumno_id = $1)::int AS dias,
         (SELECT count(*) FROM public.ejercicios_en_rutina er
            JOIN public.dias_rutina d ON d.id = er.dia_id
            JOIN public.planes_entrenamiento p ON p.id = d.plan_id WHERE p.alumno_id = $1)::int AS ejercicios`,
      [alumno],
    );

  it("el alumno ve su propio plan completo", async () => {
    expect((await leerPlan(A, A)).rows[0]).toEqual({ perfil: 1, planes: 1, dias: 1, ejercicios: 1 });
  });

  it("escenario trampa: con el id del alumno B, el alumno A no recibe nada de B", async () => {
    expect((await leerPlan(A, B)).rows[0]).toEqual({ perfil: 0, planes: 0, dias: 0, ejercicios: 0 });
    // Ni siquiera por id directo del plan o del día de B.
    const directo = await como<{ n: number }>(
      "authenticated",
      A,
      `SELECT ((SELECT count(*) FROM public.planes_entrenamiento WHERE id = $1) + (SELECT count(*) FROM public.dias_rutina WHERE id = $2))::int AS n`,
      [PLAN_B, DIA_B],
    );
    expect(directo.rows[0]?.n).toBe(0);
  });
});
