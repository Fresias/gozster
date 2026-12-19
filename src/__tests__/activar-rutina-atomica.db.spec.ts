import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// OPT-07 (GOZS-1655): activar_rutina archiva la ACTIVA del alumno y activa el plan en una transacción,
// con el candado sobre la fila del perfil. Reemplaza 2 UPDATE desde el navegador y su compensación.

const uid = (n: number) => `16550000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const COACH_AJENO = uid(2);
const ALUMNO = uid(3);
const COACH_APOYO = uid(4);
const ALUMNO_LOGIN = uid(5);

const PLAN_ACTIVO = uid(101);
const PLAN_INACTIVO = uid(102);
const PLAN_OTRO_COACH = uid(103); // ACTIVO creado por otro entrenador (la RLS de antes no lo archivaba)

let db: PGlite;

async function como<T>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

const activar = async (sub: string, planId: string) =>
  (await como<{ r: { plan_id: string; planes: { id: string; estado: string; fecha_fin: string | null }[] } }>(
    sub,
    `SELECT public.activar_rutina($1) AS r`,
    [planId],
  ))[0]!.r;

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

const estados = async () =>
  Object.fromEntries(
    (
      await db.query<{ id: string; estado: string; fecha_fin: string | null }>(
        `SELECT id, estado::text, fecha_fin::text FROM public.planes_entrenamiento WHERE alumno_id = $1`,
        [ALUMNO],
      )
    ).rows.map((r) => [r.id, { estado: r.estado, fecha_fin: r.fecha_fin }]),
  );

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'c1655@t'), ('${COACH_AJENO}', 'c2-1655@t'), ('${ALUMNO}', 'a1655@t'),
      ('${COACH_APOYO}', 'c3-1655@t'), ('${ALUMNO_LOGIN}', 'a2-1655@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'c1655@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${COACH_AJENO}', 'c2-1655@t', 'Coach ajeno', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${COACH_APOYO}', 'c3-1655@t', 'Coach apoyo', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'a1655@t', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_LOGIN}', 'a2-1655@t', 'Alumno 2', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;
    UPDATE public.perfiles SET profesor_apoyo_id = '${COACH_APOYO}' WHERE id = '${ALUMNO}';
  `);
}, 120_000);

beforeEach(async () => {
  await db.exec(`
    DELETE FROM public.planes_entrenamiento WHERE alumno_id = '${ALUMNO}';
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, fecha_fin) VALUES
      ('${PLAN_ACTIVO}', '${COACH}', '${ALUMNO}', 'Fuerza', 'ACTIVO', NULL),
      ('${PLAN_INACTIVO}', '${COACH}', '${ALUMNO}', 'Hipertrofia', 'INACTIVO', now() - interval '30 days');
  `);
});

describe("OPT-07 · activar_rutina atómica (PGlite)", () => {
  it("(a) GIVEN una ACTIVA y una INACTIVO WHEN el coach activa la segunda THEN queda 1 sola ACTIVA, la anterior con fecha_fin, y la respuesta trae las 2 filas", async () => {
    const r = await activar(COACH, PLAN_INACTIVO);
    const e = await estados();
    expect(e[PLAN_INACTIVO]).toEqual({ estado: "ACTIVO", fecha_fin: null });
    expect(e[PLAN_ACTIVO]!.estado).toBe("INACTIVO");
    expect(e[PLAN_ACTIVO]!.fecha_fin).not.toBeNull();
    expect(Object.values(e).filter((x) => x.estado === "ACTIVO")).toHaveLength(1);
    expect(r.plan_id).toBe(PLAN_INACTIVO);
    expect(r.planes.map((p) => [p.id, p.estado]).sort()).toEqual(
      [
        [PLAN_ACTIVO, "INACTIVO"],
        [PLAN_INACTIVO, "ACTIVO"],
      ].sort(),
    );
  });

  it("(b) si el UPDATE que activa falla, el archivado de la anterior no queda escrito", async () => {
    await db.exec(`
      CREATE OR REPLACE FUNCTION public.tmp_falla_activar() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
      BEGIN
        IF NEW.estado = 'ACTIVO' AND NEW.id = '${PLAN_INACTIVO}' THEN RAISE EXCEPTION 'falla forzada'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER tmp_falla_activar BEFORE UPDATE ON public.planes_entrenamiento
        FOR EACH ROW EXECUTE FUNCTION public.tmp_falla_activar();
    `);
    try {
      await expect(activar(COACH, PLAN_INACTIVO)).rejects.toThrow(/falla forzada/);
    } finally {
      await db.exec(`
        DROP TRIGGER IF EXISTS tmp_falla_activar ON public.planes_entrenamiento;
        DROP FUNCTION IF EXISTS public.tmp_falla_activar();
      `);
    }
    const e = await estados();
    expect(e[PLAN_ACTIVO]).toEqual({ estado: "ACTIVO", fecha_fin: null });
    expect(e[PLAN_INACTIVO]!.estado).toBe("INACTIVO");
  });

  it("(c) una segunda llamada no cambia filas y devuelve planes vacío", async () => {
    await activar(COACH, PLAN_INACTIVO);
    const antes = await db.query(`SELECT id, updated_at FROM public.planes_entrenamiento WHERE alumno_id = $1 ORDER BY id`, [ALUMNO]);
    const r = await activar(COACH, PLAN_INACTIVO);
    expect(r.planes).toEqual([]);
    const despues = await db.query(`SELECT id, updated_at FROM public.planes_entrenamiento WHERE alumno_id = $1 ORDER BY id`, [ALUMNO]);
    expect(despues.rows).toEqual(antes.rows);
  });

  it("(d) GIVEN un coach que no tiene asignado al alumno WHEN activa THEN insufficient_privilege (42501) y ningún plan cambia", async () => {
    const antes = await estados();
    expect(await codigo(activar(COACH_AJENO, PLAN_INACTIVO))).toBe("42501");
    expect(await estados()).toEqual(antes);
  });

  it.each([
    ["con una rutina ACTIVA", true],
    ["sin rutina ACTIVA", false],
  ])(
    "GIVEN el autor del plan (profesor_id) ya no tiene al alumno, %s WHEN activa THEN siempre 42501 con mensaje claro y nada cambia",
    async (_caso, conActiva) => {
      await db.query(`UPDATE public.planes_entrenamiento SET profesor_id = $1 WHERE id = $2`, [COACH_AJENO, PLAN_INACTIVO]);
      if (!conActiva) {
        await db.query(`UPDATE public.planes_entrenamiento SET estado = 'INACTIVO', fecha_fin = now() WHERE id = $1`, [PLAN_ACTIVO]);
      }
      const antes = await estados();
      const error = await activar(COACH_AJENO, PLAN_INACTIVO).then(
        () => null,
        (e: { code?: string; message?: string }) => e,
      );
      expect(error?.code).toBe("42501");
      expect(error?.message).toBe("No podés activar esta rutina: ese alumno no está asignado a tu cuenta");
      expect(await estados()).toEqual(antes);
    },
  );

  it("un alumno no puede activar (GZ010), ni siquiera sus propios planes", async () => {
    expect(await codigo(activar(ALUMNO, PLAN_INACTIVO))).toBe("GZ010");
    expect((await estados())[PLAN_ACTIVO]!.estado).toBe("ACTIVO");
  });

  it("anon no tiene EXECUTE", async () => {
    const r = await db.query<{ ok: boolean }>(
      `SELECT has_function_privilege('anon', 'public.activar_rutina(uuid)', 'EXECUTE') AS ok`,
    );
    expect(r.rows[0]!.ok).toBe(false);
  });

  it("el entrenador de apoyo del alumno también puede activar (misma regla que la RLS de UPDATE)", async () => {
    await activar(COACH_APOYO, PLAN_INACTIVO);
    expect((await estados())[PLAN_INACTIVO]!.estado).toBe("ACTIVO");
  });

  it("una plantilla (sin alumno) no se activa: GZ010", async () => {
    const [{ id }] = (await db.query<{ id: string }>(
      `INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado) VALUES ($1, NULL, 'Plantilla', 'BORRADOR') RETURNING id`,
      [COACH],
    )).rows as [{ id: string }];
    expect(await codigo(activar(COACH, id))).toBe("GZ010");
  });

  it("TRAMPA: activaciones encadenadas sobre el mismo alumno (la ACTIVA la creó otro entrenador, o se activó recién) dejan siempre 1 sola ACTIVA, sin 23505", async () => {
    // La ACTIVA vigente es de otro entrenador: con los 2 UPDATE por RLS del cliente, el archivado no la veía
    // y la activación chocaba con uq_planes_un_activo_por_alumno.
    await db.exec(`
      UPDATE public.planes_entrenamiento SET estado = 'INACTIVO', fecha_fin = now() WHERE id = '${PLAN_ACTIVO}';
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado)
        VALUES ('${PLAN_OTRO_COACH}', '${COACH_AJENO}', '${ALUMNO}', 'De otro coach', 'ACTIVO');
    `);
    // Segunda "pestaña" que activa otra rutina después de la primera: ve la ACTIVA nueva y la archiva.
    await activar(COACH, PLAN_INACTIVO);
    await activar(COACH_APOYO, PLAN_ACTIVO);
    const e = await estados();
    expect(Object.entries(e).filter(([, x]) => x.estado === "ACTIVO").map(([id]) => id)).toEqual([PLAN_ACTIVO]);
    expect(e[PLAN_OTRO_COACH]!.estado).toBe("INACTIVO");
    expect(e[PLAN_INACTIVO]!.estado).toBe("INACTIVO");
  });

  it("toma el candado sobre la fila del perfil del alumno antes de escribir (serializa con asignar_rutina_a_alumno y guardar_rutina)", async () => {
    // PGlite es de una sola conexión: no se pueden correr dos transacciones a la vez. Se verifica que la función
    // vigente tome FOR UPDATE sobre perfiles, el mismo candado que usan las otras dos RPC.
    const def = (
      await db.query<{ d: string }>(`SELECT pg_get_functiondef('public.activar_rutina(uuid)'::regprocedure) AS d`)
    ).rows[0]!.d;
    const candado = def.indexOf("FROM public.perfiles WHERE id = v_alumno FOR UPDATE");
    expect(candado).toBeGreaterThan(-1);
    expect(candado).toBeLessThan(def.indexOf("UPDATE public.planes_entrenamiento"));
  });
});
