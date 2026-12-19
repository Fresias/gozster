import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1658 · OPT-15: `vista_planes_rutinas()` devuelve los planes que deja ver la RLS de
// `planes_entrenamiento` con `dias_count` y `ejercicios_count`, sin bajar el árbol.
// Los conteos tienen que ser los mismos que cuenta hoy la tarjeta (días y ejercicios visibles por RLS).

const MIGRACION = "20261230235800_opt15_vista_planes_rutinas.sql";
const uid = (n: number) => `16580000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const OTRO_COACH = uid(2);
const ADMIN = uid(3);
const ALUMNO = uid(4);
const ALUMNO_AJENO = uid(5);
const EJ = uid(6);

const PLAN_ALUMNO = uid(101); // 2 días: 3 + 2 ejercicios
const PLANTILLA_PROPIA = uid(102); // 1 día, 1 ejercicio
const PLAN_VACIO = uid(103); // sin días → 0 y 0
const PLANTILLA_COMPARTIDA = uid(104); // del otro coach, compartida con COACH: 2 días, 4 + 0 ejercicios
const PLANTILLA_NO_COMPARTIDA = uid(105); // del otro coach, sin compartir
const PLAN_ALUMNO_AJENO = uid(106); // alumno del otro coach

type Fila = { id: string; dias_count: number; ejercicios_count: number; nombre: string; updated_at: string };

let db: PGlite;

function como<T>(sub: string, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql);
  });
}

async function vista(sub: string): Promise<Fila[]> {
  const r = await como<{ v: { planes: Fila[] } }>(sub, `SELECT public.vista_planes_rutinas() AS v`);
  return r.rows[0]!.v.planes;
}

async function totalPlanes() {
  return (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.planes_entrenamiento`)).rows[0]!.n;
}

/** Lo que cuenta hoy la tarjeta: días y ejercicios que la RLS deja ver a ese usuario. */
async function conteosPorRls(sub: string) {
  const r = await como<{ id: string; dias: number; ejercicios: number }>(
    sub,
    `SELECT p.id::text,
            (SELECT count(*)::int FROM public.dias_rutina d WHERE d.plan_id = p.id) AS dias,
            (SELECT count(*)::int FROM public.ejercicios_en_rutina er JOIN public.dias_rutina d ON d.id = er.dia_id
              WHERE d.plan_id = p.id) AS ejercicios
     FROM public.planes_entrenamiento p`,
  );
  return new Map(r.rows.map((f) => [f.id, { dias_count: f.dias, ejercicios_count: f.ejercicios }]));
}

function dias(plan: string, base: number, ejerciciosPorDia: number[]) {
  return ejerciciosPorDia
    .map((n, i) => {
      const dia = uid(base + i);
      const ejs = Array.from(
        { length: n },
        (_, j) => `('${uid(base * 10 + i * 10 + j)}', '${dia}', '${EJ}', ${j + 1}, 3, '10', 90)`,
      );
      return [
        `INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${dia}', '${plan}', 'Día ${i + 1}', ${i + 1});`,
        ejs.length > 0
          ? `INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos) VALUES ${ejs.join(", ")};`
          : "",
      ].join("\n");
    })
    .join("\n");
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'c1658@t'), ('${OTRO_COACH}', 'o1658@t'), ('${ADMIN}', 'a1658@t'),
      ('${ALUMNO}', 'al1658@t'), ('${ALUMNO_AJENO}', 'aj1658@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'c1658@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${OTRO_COACH}', 'o1658@t', 'Otro coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ADMIN}', 'a1658@t', 'Admin', 'ADMIN', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'al1658@t', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_AJENO}', 'aj1658@t', 'Alumno ajeno', 'ALUMNO', '${OTRO_COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}', 'Sentadilla 1658');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, created_at) VALUES
      ('${PLAN_ALUMNO}', '${COACH}', '${ALUMNO}', 'Plan alumno', 'ACTIVO', now() - interval '6 days'),
      ('${PLANTILLA_PROPIA}', '${COACH}', NULL, 'Plantilla propia', 'ACTIVO', now() - interval '5 days'),
      ('${PLAN_VACIO}', '${COACH}', NULL, 'Plan vacío', 'BORRADOR', now() - interval '4 days'),
      ('${PLANTILLA_COMPARTIDA}', '${OTRO_COACH}', NULL, 'Compartida', 'ACTIVO', now() - interval '3 days'),
      ('${PLANTILLA_NO_COMPARTIDA}', '${OTRO_COACH}', NULL, 'No compartida', 'ACTIVO', now() - interval '2 days'),
      ('${PLAN_ALUMNO_AJENO}', '${OTRO_COACH}', '${ALUMNO_AJENO}', 'Plan ajeno', 'ACTIVO', now() - interval '1 day');
    ${dias(PLAN_ALUMNO, 1010, [3, 2])}
    ${dias(PLANTILLA_PROPIA, 1020, [1])}
    ${dias(PLANTILLA_COMPARTIDA, 1040, [4, 0])}
    ${dias(PLANTILLA_NO_COMPARTIDA, 1050, [2])}
    ${dias(PLAN_ALUMNO_AJENO, 1060, [5])}
    INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por)
      VALUES ('${PLANTILLA_COMPARTIDA}', '${COACH}', '${OTRO_COACH}');
  `);
}, 120_000);

describe("GOZS-1658 · OPT-15 vista_planes_rutinas (PGlite)", () => {
  it("GIVEN un entrenador WHEN pide la lista THEN recibe los planes que la RLS le deja ver, con los conteos reales", async () => {
    const planes = await vista(COACH);
    const porId = new Map(planes.map((p) => [p.id, p]));
    expect([...porId.keys()].sort()).toEqual([PLAN_ALUMNO, PLANTILLA_PROPIA, PLAN_VACIO, PLANTILLA_COMPARTIDA].sort());
    expect(porId.get(PLAN_ALUMNO)).toMatchObject({ dias_count: 2, ejercicios_count: 5 });
    expect(porId.get(PLANTILLA_PROPIA)).toMatchObject({ dias_count: 1, ejercicios_count: 1 });
  });

  it("GIVEN un plan sin días WHEN se lista THEN da 0 días y 0 ejercicios", async () => {
    const plan = (await vista(COACH)).find((p) => p.id === PLAN_VACIO);
    expect(plan).toMatchObject({ dias_count: 0, ejercicios_count: 0 });
  });

  it("GIVEN una plantilla compartida con el entrenador WHEN la lista THEN aparece con sus conteos; la no compartida no", async () => {
    const planes = await vista(COACH);
    expect(planes.find((p) => p.id === PLANTILLA_COMPARTIDA)).toMatchObject({ dias_count: 2, ejercicios_count: 4 });
    expect(planes.some((p) => p.id === PLANTILLA_NO_COMPARTIDA)).toBe(false);
    expect(planes.some((p) => p.id === PLAN_ALUMNO_AJENO)).toBe(false);
  });

  it("GIVEN entrenador y admin WHEN se compara con lo que cuenta la RLS THEN cada plan coincide", async () => {
    for (const sub of [COACH, ADMIN]) {
      const rls = await conteosPorRls(sub);
      const planes = await vista(sub);
      expect(planes).toHaveLength(rls.size);
      for (const p of planes) {
        expect({ id: p.id, dias_count: p.dias_count, ejercicios_count: p.ejercicios_count }).toEqual({ id: p.id, ...rls.get(p.id) });
      }
    }
    expect(await vista(ADMIN)).toHaveLength(await totalPlanes());
  });

  it("GIVEN la lista THEN trae las 14 columnas del dataset más los 2 conteos, ordenada por created_at desc", async () => {
    const planes = await vista(ADMIN);
    expect(Object.keys(planes[0]!).sort()).toEqual(
      [
        "id", "profesor_id", "alumno_id", "nombre", "estado", "comentarios", "created_at", "updated_at",
        "fecha_inicio", "fecha_fin", "tipo", "etiqueta", "plan_origen_id", "tags", "dias_count", "ejercicios_count",
      ].sort(),
    );
    const mios = new Set([PLAN_ALUMNO_AJENO, PLANTILLA_NO_COMPARTIDA, PLANTILLA_COMPARTIDA, PLAN_VACIO, PLANTILLA_PROPIA, PLAN_ALUMNO]);
    expect(planes.map((p) => p.id).filter((id) => mios.has(id))).toEqual([
      PLAN_ALUMNO_AJENO, PLANTILLA_NO_COMPARTIDA, PLANTILLA_COMPARTIDA, PLAN_VACIO, PLANTILLA_PROPIA, PLAN_ALUMNO,
    ]);
  });

  it("GIVEN un alumno WHEN llama a vista_planes_rutinas THEN recibe solo sus planes, con conteos en 0", async () => {
    const planes = await vista(ALUMNO);
    expect(planes.map((p) => ({ id: p.id, d: p.dias_count, e: p.ejercicios_count }))).toEqual([
      { id: PLAN_ALUMNO, d: 0, e: 0 },
    ]);
  });

  it("GIVEN más de 1.000 planes visibles WHEN se pide la lista THEN llegan todos (un solo jsonb, sin corte de PostgREST)", async () => {
    const antes = await totalPlanes();
    await db.exec(`
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado)
      SELECT gen_random_uuid(), '${OTRO_COACH}', NULL, 'Masivo ' || g, 'ACTIVO' FROM generate_series(1, 1100) g;
    `);
    expect(await vista(ADMIN)).toHaveLength(antes + 1100);
    await db.exec(`DELETE FROM public.planes_entrenamiento WHERE nombre LIKE 'Masivo %'`);
  });

  it("el helper de conteos vive en private (fuera de PostgREST), es DEFINER y anon no puede ejecutar ninguna de las dos", async () => {
    const r = await db.query<{ fn: string; definer: boolean; anon: boolean; auth: boolean }>(`
      SELECT p.oid::regprocedure::text AS fn, p.prosecdef AS definer,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
      FROM pg_proc p
      WHERE p.oid IN ('private.conteos_de_planes(uuid[])'::regprocedure, 'public.vista_planes_rutinas()'::regprocedure)
      ORDER BY 1`);
    expect(r.rows).toEqual([
      { fn: "private.conteos_de_planes(uuid[])", definer: true, anon: false, auth: true },
      { fn: "vista_planes_rutinas()", definer: false, anon: false, auth: true },
    ]);
  });

  it("la migración es idempotente", async () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();
    expect(await vista(COACH)).toHaveLength(4);
  });
});
