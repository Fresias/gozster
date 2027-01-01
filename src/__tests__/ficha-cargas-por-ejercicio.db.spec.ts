import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// Ficha · «Ejercicios por día»: el bloque `cargas_por_ejercicio` de public.ficha_alumno, la tabla
// public.ejercicios_destacados y public.destacar_ejercicio_alumno. Dos organizaciones, datos inventados.

const MIG = "20261231270500_ficha_cargas_por_ejercicio.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");
const SQL_ANTERIOR = fs.readFileSync(path.join(MIGRATIONS_DIR, "20261231255000_dias_repetibles.sql"), "utf-8");

const uid = (n: number) => `26300000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3); // titular de A1, A2 y A3
const CO2_G = uid(4); // coach de la misma organización, sin esos alumnos
const A1 = uid(11); // rutina activa con sesiones
const A2 = uid(12); // solo rutinas inactivas y ninguna sesión
const A3 = uid(13); // sin rutinas
const HC_P = uid(31);
const A_P = uid(33);

const EJ_BANCA = uid(101); // con kilos, 10 sesiones
const EJ_PLANCHA = uid(102); // por tiempo, sin kilos (3 sesiones)
const EJ_DOMINADA = uid(103); // peso corporal, fechas propias (2 sesiones)
const EJ_SIN_SESIONES = uid(104); // está en la rutina y nunca se registró
const EJ_FUERA = uid(105); // con sesiones, pero no está en ninguna rutina
const EJ_VIEJO = uid(106); // con sesiones, solo en la rutina vieja
const EJ_P = uid(107); // propio de PIRULO
const EJ_GLOBAL = uid(108); // catálogo de plataforma
const PLAN_ACTIVO = uid(201);
const PLAN_VIEJO = uid(202);
const PLAN_A2_VIEJO = uid(203);
const PLAN_A2_NUEVO = uid(204);
const PLAN_AP = uid(205);
const DIA_1 = uid(301);
const DIA_2 = uid(302);
const DIA_VIEJO = uid(303);
const DIA_AP = uid(304);
const sesBanca = (n: number) => uid(0x1000 + n);
const sesPlancha = (n: number) => uid(0x2000 + n);
const sesDominada = (n: number) => uid(0x3000 + n);

interface SesionCarga {
  sesion_id: string;
  fecha: string;
  marcas: { peso_kg: number; reps: number }[];
  tope: number;
}
interface Bloque {
  plan_id: string | null;
  ejercicios: { ejercicio_id: string; nombre: string; bloque_num: number | null; tipo_registro: string | null; sesiones: SesionCarga[] }[];
  destacados: string[];
}
type Ficha = Record<string, unknown> & { cargas_por_ejercicio?: Bloque };

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function codigoDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? "sin-codigo";
  }
  return "ok";
}

const ficha = async (sub: string, alumno: string, sesiones: unknown = null) =>
  (await como<{ r: Ficha }>(sub, `SELECT public.ficha_alumno($1::uuid, $2::jsonb) AS r`, [
    alumno,
    sesiones === null ? null : JSON.stringify(sesiones),
  ])).rows[0]!.r;

const bloque = async (sub: string, alumno: string) => (await ficha(sub, alumno)).cargas_por_ejercicio!;

const destacar = async (sub: string, alumno: string | null, ejercicio: string | null, destacado: boolean | null) =>
  (await como<{ r: string[] }>(sub, `SELECT public.destacar_ejercicio_alumno($1, $2, $3) AS r`, [alumno, ejercicio, destacado])).rows[0]!.r;

const filasDestacadas = async (where = "true") =>
  (await db.query<{ entrenador_id: string; alumno_id: string; ejercicio_id: string; organizacion_id: string }>(
    `SELECT entrenador_id, alumno_id, ejercicio_id, organizacion_id FROM public.ejercicios_destacados WHERE ${where} ORDER BY created_at, ejercicio_id`,
  )).rows;

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string, nombre: string) {
  const email = `${id.slice(-4)}@t263`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
       nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, nombre, rol, profesor],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await aplicarMigracion(db, SQL_MIG); // idempotente: ya la aplicó el snapshot
  await aplicarMigracion(db, SQL_MIG);

  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t263')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS, "Head Uno");
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS, "Coach Uno");
  await altaUsuario(CO2_G, "ENTRENADOR", null, ORG_GOZS, "Coach Dos");
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS, "Alumno Uno");
  await altaUsuario(A2, "ALUMNO", CO_G, ORG_GOZS, "Alumno Dos");
  await altaUsuario(A3, "ALUMNO", CO_G, ORG_GOZS, "Alumno Tres");
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO, "Head Pirulo");
  await altaUsuario(A_P, "ALUMNO", HC_P, ORG_PIRULO, "Alumno Pirulo");

  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id, bloque_num, tipo_registro) VALUES
      ('${EJ_BANCA}', 'Banca 263', '${HC_G}', '${ORG_GOZS}', 1, 'Peso + reps'),
      ('${EJ_PLANCHA}', 'Plancha 263', '${HC_G}', '${ORG_GOZS}', 5, 'Tiempo'),
      ('${EJ_DOMINADA}', 'Dominada 263', '${HC_G}', '${ORG_GOZS}', NULL, NULL),
      ('${EJ_SIN_SESIONES}', 'Remo 263', '${HC_G}', '${ORG_GOZS}', NULL, NULL),
      ('${EJ_FUERA}', 'Fuera 263', '${HC_G}', '${ORG_GOZS}', NULL, NULL),
      ('${EJ_VIEJO}', 'Viejo 263', '${HC_G}', '${ORG_GOZS}', NULL, NULL),
      ('${EJ_P}', 'Propio Pirulo 263', '${HC_P}', '${ORG_PIRULO}', NULL, NULL);
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_GLOBAL}', 'Global 263');

    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo, created_at) VALUES
      -- La activa es la MÁS VIEJA de A1: se elige por estado, no por fecha.
      ('${PLAN_ACTIVO}', '${CO_G}', '${A1}', 'Fuerza', 'ACTIVO', 'DE_ALUMNO', now() - interval '90 days'),
      ('${PLAN_VIEJO}', '${CO_G}', '${A1}', 'Base', 'INACTIVO', 'DE_ALUMNO', now() - interval '10 days'),
      ('${PLAN_A2_VIEJO}', '${CO_G}', '${A2}', 'Vieja', 'INACTIVO', 'DE_ALUMNO', now() - interval '60 days'),
      ('${PLAN_A2_NUEVO}', '${CO_G}', '${A2}', 'Nueva', 'INACTIVO', 'DE_ALUMNO', now() - interval '5 days'),
      ('${PLAN_AP}', '${HC_P}', '${A_P}', 'Plan AP', 'ACTIVO', 'DE_ALUMNO', now() - interval '5 days');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES
      ('${DIA_1}', '${PLAN_ACTIVO}', 'Día 1', 1, '${ORG_GOZS}'),
      ('${DIA_2}', '${PLAN_ACTIVO}', 'Día 2', 2, '${ORG_GOZS}'),
      ('${DIA_VIEJO}', '${PLAN_VIEJO}', 'Día 1', 1, '${ORG_GOZS}'),
      ('${DIA_AP}', '${PLAN_AP}', 'Día 1', 1, '${ORG_PIRULO}');
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
      ('${DIA_1}', '${EJ_BANCA}', 1, 3, '5', '${ORG_GOZS}'),
      ('${DIA_1}', '${EJ_PLANCHA}', 2, 3, '45', '${ORG_GOZS}'),
      -- La banca está en los dos días: sale una sola vez en el bloque.
      ('${DIA_2}', '${EJ_BANCA}', 1, 3, '8', '${ORG_GOZS}'),
      ('${DIA_2}', '${EJ_DOMINADA}', 2, 3, '8', '${ORG_GOZS}'),
      ('${DIA_2}', '${EJ_SIN_SESIONES}', 3, 3, '10', '${ORG_GOZS}'),
      ('${DIA_VIEJO}', '${EJ_VIEJO}', 1, 3, '10', '${ORG_GOZS}'),
      ('${DIA_AP}', '${EJ_P}', 1, 3, '10', '${ORG_PIRULO}');

    -- Banca: 10 sesiones, la n-ésima hace 3 × n días (la 1 es la más nueva).
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha)
      SELECT ('26300000-0000-4000-8000-' || lpad(to_hex(4096 + n), 12, '0'))::uuid, '${A1}',
             date_trunc('minute', now()) - make_interval(days => 3 * n)
      FROM generate_series(1, 10) n;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type, organizacion_id)
      SELECT ('26300000-0000-4000-8000-' || lpad(to_hex(4096 + n), 12, '0'))::uuid, '${EJ_BANCA}', s.numero, s.peso, s.reps, s.completada, s.tipo, '${ORG_GOZS}'
      FROM generate_series(1, 10) n,
      LATERAL (VALUES
        (1, 200::numeric, 5, true, 'WARMUP'),   -- calentamiento: no cuenta aunque sea la más pesada
        (2, 100 - n, 5, true, 'NORMAL'),
        (3, 100 - n, 4, true, 'NORMAL'),        -- mismo peso, menos repeticiones
        (4, 95 - n, 5, true, 'NORMAL'),         -- mismas repeticiones, menos peso: queda el mejor peso
        (5, 80 - n, 8, true, 'F'),
        (6, 300::numeric, 1, false, 'NORMAL'),  -- sin completar: no cuenta
        (7, 250::numeric, 0, true, 'NORMAL')    -- sin repeticiones: no cuenta
      ) AS s(numero, peso, reps, completada, tipo);

    -- Plancha: 3 sesiones propias, sin kilos (las repeticiones son segundos).
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES
      ('${sesPlancha(1)}', '${A1}', date_trunc('minute', now()) - interval '2 days'),
      ('${sesPlancha(2)}', '${A1}', date_trunc('minute', now()) - interval '9 days'),
      ('${sesPlancha(3)}', '${A1}', date_trunc('minute', now()) - interval '16 days');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type, organizacion_id) VALUES
      ('${sesPlancha(1)}', '${EJ_PLANCHA}', 1, 0, 60, true, 'NORMAL', '${ORG_GOZS}'),
      ('${sesPlancha(1)}', '${EJ_PLANCHA}', 2, 0, 55, true, 'NORMAL', '${ORG_GOZS}'),
      ('${sesPlancha(2)}', '${EJ_PLANCHA}', 1, 0, 50, true, 'NORMAL', '${ORG_GOZS}'),
      ('${sesPlancha(3)}', '${EJ_PLANCHA}', 1, 0, 45, true, 'NORMAL', '${ORG_GOZS}'),
      -- En la misma sesión de la plancha también hubo otro ejercicio que no está en ninguna rutina.
      ('${sesPlancha(1)}', '${EJ_FUERA}', 3, 30, 10, true, 'NORMAL', '${ORG_GOZS}'),
      ('${sesPlancha(2)}', '${EJ_VIEJO}', 2, 40, 10, true, 'NORMAL', '${ORG_GOZS}');

    -- Dominadas: 2 sesiones con sus propias fechas; una con lastre y otra sin.
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES
      ('${sesDominada(1)}', '${A1}', date_trunc('minute', now()) - interval '1 days'),
      ('${sesDominada(2)}', '${A1}', date_trunc('minute', now()) - interval '40 days');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type, organizacion_id) VALUES
      ('${sesDominada(1)}', '${EJ_DOMINADA}', 1, 0, 9, true, 'NORMAL', '${ORG_GOZS}'),
      ('${sesDominada(1)}', '${EJ_DOMINADA}', 2, 5, 6, true, 'NORMAL', '${ORG_GOZS}'),
      ('${sesDominada(2)}', '${EJ_DOMINADA}', 1, 0, 7, true, 'NORMAL', '${ORG_GOZS}');

    -- PIRULO: su alumno entrena un ejercicio propio.
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES ('${uid(0x4001)}', '${A_P}', now() - interval '1 days');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type, organizacion_id) VALUES
      ('${uid(0x4001)}', '${EJ_P}', 1, 70, 5, true, 'NORMAL', '${ORG_PIRULO}');
  `);
}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe("ficha_alumno · bloque cargas_por_ejercicio", () => {
  it("trae solo los ejercicios de la rutina activa que tienen sesiones, una vez cada uno, con su nombre y su tipo de registro", async () => {
    const b = await bloque(CO_G, A1);
    // La activa aunque sea la más vieja.
    expect(b.plan_id).toBe(PLAN_ACTIVO);
    expect(b.ejercicios.map((e) => e.ejercicio_id)).toEqual([EJ_BANCA, EJ_PLANCHA, EJ_DOMINADA]);
    const plancha = b.ejercicios.find((e) => e.ejercicio_id === EJ_PLANCHA)!;
    expect(plancha).toMatchObject({ nombre: "Plancha 263", bloque_num: 5, tipo_registro: "Tiempo" });
    // Ni el que está en la rutina sin sesiones, ni el que no está en ninguna rutina, ni el de la rutina vieja.
    const ids = JSON.stringify(b);
    expect(ids).not.toContain(EJ_SIN_SESIONES);
    expect(ids).not.toContain(EJ_FUERA);
    expect(ids).not.toContain(EJ_VIEJO);
  });

  it("por ejercicio quedan las últimas 8 sesiones, de la más vieja a la más nueva", async () => {
    const banca = (await bloque(CO_G, A1)).ejercicios.find((e) => e.ejercicio_id === EJ_BANCA)!;
    expect(banca.sesiones).toHaveLength(8);
    // De las 10, las 8 más nuevas: de la sesión 8 (hace 24 días) a la 1 (hace 3).
    expect(banca.sesiones.map((s) => s.sesion_id)).toEqual([8, 7, 6, 5, 4, 3, 2, 1].map(sesBanca));
    const fechas = banca.sesiones.map((s) => new Date(s.fecha).getTime());
    expect(fechas).toEqual([...fechas].sort((x, y) => x - y));
  });

  it("cada sesión trae el mejor peso por cantidad de repeticiones entre las series efectivas, y el tope de repeticiones", async () => {
    const banca = (await bloque(CO_G, A1)).ejercicios.find((e) => e.ejercicio_id === EJ_BANCA)!;
    const ultima = banca.sesiones.at(-1)!; // sesión 1: 99 × 5, 99 × 4, 94 × 5, 79 × 8
    expect(ultima.marcas).toEqual([
      { peso_kg: 99, reps: 5 },
      { peso_kg: 99, reps: 4 },
      { peso_kg: 79, reps: 8 },
    ]);
    expect(ultima.tope).toBe(8);
    // Calentamiento (200), sin completar (300) y sin repeticiones (250) no entran en ninguna sesión.
    const pesos = banca.sesiones.flatMap((s) => s.marcas.map((m) => m.peso_kg));
    expect(Math.max(...pesos)).toBe(99);
    expect(banca.sesiones.map((s) => s.marcas[0]!.peso_kg)).toEqual([92, 93, 94, 95, 96, 97, 98, 99]);
  });

  it("un ejercicio sin kilos no trae marcas: trae el tope de cada sesión, con sus propias fechas", async () => {
    const b = await bloque(CO_G, A1);
    const plancha = b.ejercicios.find((e) => e.ejercicio_id === EJ_PLANCHA)!;
    expect(plancha.sesiones.map((s) => s.sesion_id)).toEqual([3, 2, 1].map(sesPlancha));
    expect(plancha.sesiones.map((s) => s.marcas)).toEqual([[], [], []]);
    expect(plancha.sesiones.map((s) => s.tope)).toEqual([45, 50, 60]);

    // Dominadas: fechas que no comparte con nadie; la sesión con lastre trae su marca y el tope de todas sus series.
    const dominada = b.ejercicios.find((e) => e.ejercicio_id === EJ_DOMINADA)!;
    expect(dominada.sesiones.map((s) => s.sesion_id)).toEqual([2, 1].map(sesDominada));
    expect(dominada.sesiones.map((s) => s.tope)).toEqual([7, 9]);
    expect(dominada.sesiones.map((s) => s.marcas)).toEqual([[], [{ peso_kg: 5, reps: 6 }]]);
    const fechasBanca = new Set(b.ejercicios.find((e) => e.ejercicio_id === EJ_BANCA)!.sesiones.map((s) => s.fecha));
    expect(dominada.sesiones.some((s) => fechasBanca.has(s.fecha))).toBe(false);
  });

  it("alumno con rutina y sin sesiones: la rutina más nueva cuando ninguna está activa, y ningún ejercicio", async () => {
    const b = await bloque(CO_G, A2);
    expect(b).toEqual({ plan_id: PLAN_A2_NUEVO, ejercicios: [], destacados: [] });
  });

  it("alumno sin rutinas: plan_id null y nada más", async () => {
    expect(await bloque(CO_G, A3)).toEqual({ plan_id: null, ejercicios: [], destacados: [] });
  });

  it("con solo_historial el bloque no viaja", async () => {
    const f = await ficha(CO_G, A1, { limite: 5, solo_historial: true });
    expect(Object.keys(f)).toEqual(["historial"]);
  });

  it("el resto de la ficha sigue igual que antes de esta migración (mismos bloques, mismo contenido)", async () => {
    const nueva = await ficha(CO_G, A1);
    const { cargas_por_ejercicio: _bloque, ...resto } = nueva;
    expect(Object.keys(nueva).sort()).toEqual(
      ["adherencia", "cargas_por_ejercicio", "cuestionario", "cuestionario_requerido", "historial", "marcas", "rutinas", "total_sesiones"].sort(),
    );
    // La definición anterior, puesta de nuevo dentro de una transacción que se deshace.
    let anterior: Ficha = {};
    await db.transaction(async (tx: Transaction) => {
      const inicio = SQL_ANTERIOR.indexOf("CREATE OR REPLACE FUNCTION public.ficha_alumno");
      const fin = SQL_ANTERIOR.indexOf("REVOKE ALL ON FUNCTION public.ficha_alumno");
      await tx.exec(SQL_ANTERIOR.slice(inicio, fin));
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: CO_G, role: "authenticated" })]);
      await tx.query(`SET LOCAL ROLE authenticated`);
      anterior = (await tx.query<{ r: Ficha }>(`SELECT public.ficha_alumno($1::uuid, NULL) AS r`, [A1])).rows[0]!.r;
      await tx.rollback();
    });
    expect(Object.keys(anterior)).not.toContain("cargas_por_ejercicio");
    expect(resto).toEqual(anterior);
  });

  it("sigue siendo SECURITY INVOKER, estable y sin permiso para anon", async () => {
    const r = await db.query<{ prosecdef: boolean; provolatile: string; anon: boolean; auth: boolean }>(
      `SELECT prosecdef, provolatile, has_function_privilege('anon', oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', oid, 'EXECUTE') AS auth
       FROM pg_proc WHERE oid = 'public.ficha_alumno(uuid, jsonb)'::regprocedure`,
    );
    expect(r.rows).toEqual([{ prosecdef: false, provolatile: "s", anon: false, auth: true }]);
  });

  describe("quién lo ve", () => {
    it("el head coach de la organización ve el mismo bloque que el coach asignado", async () => {
      const delCoach = await bloque(CO_G, A1);
      const delHead = await bloque(HC_G, A1);
      expect(delHead.plan_id).toBe(PLAN_ACTIVO);
      expect(delHead.ejercicios).toEqual(delCoach.ejercicios);
    });

    it("un coach de la misma organización que no tiene al alumno recibe 42501", async () => {
      expect(await codigoDe(ficha(CO2_G, A1))).toBe("42501");
    });

    it("el alumno no usa la ficha: ni la suya ni la de otro", async () => {
      expect(await codigoDe(ficha(A1, A1))).toBe("42501");
      expect(await codigoDe(ficha(A1, A2))).toBe("42501");
    });

    it("el head coach de otra organización no recibe nada de este alumno", async () => {
      const f = await ficha(HC_P, A1);
      expect(f.cargas_por_ejercicio).toEqual({ plan_id: null, ejercicios: [], destacados: [] });
      expect(JSON.stringify(f)).not.toContain(" 263"); // ningún nombre sembrado de GOZS («Banca 263»…)
      // Y con su propio alumno ve lo suyo.
      const suyo = await bloque(HC_P, A_P);
      expect(suyo.plan_id).toBe(PLAN_AP);
      expect(suyo.ejercicios.map((e) => e.ejercicio_id)).toEqual([EJ_P]);
    });

    it("sin sesión iniciada, 42501", async () => {
      const r = db.transaction(async (tx: Transaction) => {
        await tx.query(`SET LOCAL ROLE authenticated`);
        return tx.query(`SELECT public.ficha_alumno($1::uuid, NULL)`, [A1]);
      });
      expect(await codigoDe(r)).toBe("42501");
    });
  });
});

describe("ejercicios_destacados · destacar_ejercicio_alumno", () => {
  it("destacar y dejar de destacar: idempotente, por ejercicio_id, con la organización del alumno", async () => {
    expect(await destacar(CO_G, A1, EJ_BANCA, true)).toEqual([EJ_BANCA]);
    expect(await destacar(CO_G, A1, EJ_BANCA, true)).toEqual([EJ_BANCA]);
    expect(await destacar(CO_G, A1, EJ_PLANCHA, true)).toEqual([EJ_BANCA, EJ_PLANCHA]);
    expect(await filasDestacadas()).toEqual([
      { entrenador_id: CO_G, alumno_id: A1, ejercicio_id: EJ_BANCA, organizacion_id: ORG_GOZS },
      { entrenador_id: CO_G, alumno_id: A1, ejercicio_id: EJ_PLANCHA, organizacion_id: ORG_GOZS },
    ]);
    expect(await destacar(CO_G, A1, EJ_PLANCHA, false)).toEqual([EJ_BANCA]);
    expect(await destacar(CO_G, A1, EJ_PLANCHA, false)).toEqual([EJ_BANCA]);
    // Un ejercicio que no está en la rutina también se puede destacar (y uno del catálogo de plataforma).
    expect(await destacar(CO_G, A1, EJ_FUERA, true)).toEqual([EJ_BANCA, EJ_FUERA]);
    expect(await destacar(CO_G, A1, EJ_FUERA, false)).toEqual([EJ_BANCA]);
  });

  it("lo destacado es de cada coach: llega en su ficha y no en la de otro", async () => {
    expect(await destacar(HC_G, A1, EJ_DOMINADA, true)).toEqual([EJ_DOMINADA]);
    expect((await bloque(CO_G, A1)).destacados).toEqual([EJ_BANCA]);
    expect((await bloque(HC_G, A1)).destacados).toEqual([EJ_DOMINADA]);
    // Por alumno: lo destacado para A1 no aparece en A2.
    expect((await bloque(CO_G, A2)).destacados).toEqual([]);
    expect(await destacar(HC_G, A1, EJ_DOMINADA, false)).toEqual([]);
  });

  it("quien no llega al alumno no destaca: otro coach, el alumno y otra organización reciben 42501 y no queda ninguna fila", async () => {
    const antes = await filasDestacadas();
    expect(await codigoDe(destacar(CO2_G, A1, EJ_BANCA, true))).toBe("42501");
    expect(await codigoDe(destacar(A1, A1, EJ_BANCA, true))).toBe("42501");
    expect(await codigoDe(destacar(A1, A2, EJ_BANCA, true))).toBe("42501");
    expect(await codigoDe(destacar(HC_P, A1, EJ_GLOBAL, true))).toBe("42501");
    expect(await codigoDe(destacar(HC_P, A1, EJ_BANCA, false))).toBe("42501");
    expect(await filasDestacadas()).toEqual(antes);
  });

  it("un ejercicio que quien llama no puede ver no se destaca (P0002), y faltar un dato es 22023", async () => {
    expect(await codigoDe(destacar(CO_G, A1, EJ_P, true))).toBe("P0002");
    expect(await codigoDe(destacar(CO_G, A1, uid(0xdead), true))).toBe("P0002");
    expect(await codigoDe(destacar(CO_G, null, EJ_BANCA, true))).toBe("22023");
    expect(await codigoDe(destacar(CO_G, A1, null, true))).toBe("22023");
    expect(await codigoDe(destacar(CO_G, A1, EJ_BANCA, null))).toBe("22023");
  });

  it("tope de 60 por coach y alumno: el 61 se rechaza, repetir uno ya destacado no, y al quitar uno vuelve a entrar", async () => {
    // Ejercicios propios del coach: los de otro coach que nadie usa no los ve (y no los podría destacar).
    await db.exec(`
      INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id)
        SELECT ('26300000-0000-4000-8000-' || lpad(to_hex(20480 + n), 12, '0'))::uuid, 'Tope ' || n, '${CO_G}', '${ORG_GOZS}'
        FROM generate_series(1, 61) n;
      INSERT INTO public.ejercicios_destacados (entrenador_id, alumno_id, ejercicio_id)
        SELECT '${CO_G}', '${A2}', ('26300000-0000-4000-8000-' || lpad(to_hex(20480 + n), 12, '0'))::uuid
        FROM generate_series(1, 60) n;
    `);
    const ej = (n: number) => uid(0x5000 + n);
    try {
      expect(await codigoDe(destacar(CO_G, A2, ej(61), true))).toBe("22023");
      expect(await destacar(CO_G, A2, ej(60), true)).toHaveLength(60);
      expect(await destacar(CO_G, A2, ej(1), false)).toHaveLength(59);
      expect(await destacar(CO_G, A2, ej(61), true)).toHaveLength(60);
      // El tope es por alumno: A1 no se ve afectado.
      expect(await destacar(CO_G, A1, EJ_PLANCHA, true)).toEqual([EJ_BANCA, EJ_PLANCHA]);
      expect(await destacar(CO_G, A1, EJ_PLANCHA, false)).toEqual([EJ_BANCA]);
    } finally {
      await db.exec(`DELETE FROM public.ejercicios_destacados WHERE alumno_id = '${A2}'`);
    }
  });

  describe("la tabla, sin pasar por la función (RLS de fila propia)", () => {
    const contar = async (sub: string) =>
      (await como<{ n: number }>(sub, `SELECT count(*)::int AS n FROM public.ejercicios_destacados`)).rows[0]!.n;
    const insertar = (sub: string, entrenador: string, alumno: string, ejercicio: string, org?: string) =>
      como(sub, `INSERT INTO public.ejercicios_destacados (entrenador_id, alumno_id, ejercicio_id${org ? ", organizacion_id" : ""})
                 VALUES ($1, $2, $3${org ? ", $4" : ""})`, org ? [entrenador, alumno, ejercicio, org] : [entrenador, alumno, ejercicio]);

    it("cada uno lee solo sus filas: ni otro coach, ni el head coach, ni el alumno, ni otra organización ven las de CO_G", async () => {
      expect(await filasDestacadas(`entrenador_id = '${CO_G}'`)).toHaveLength(1);
      expect(await contar(CO_G)).toBe(1);
      expect(await contar(CO2_G)).toBe(0);
      expect(await contar(HC_G)).toBe(0);
      expect(await contar(A1)).toBe(0);
      expect(await contar(HC_P)).toBe(0);
    });

    it("nadie inserta a nombre de otro ni sobre un alumno al que no llega", async () => {
      expect(await codigoDe(insertar(CO_G, HC_G, A1, EJ_PLANCHA))).toBe("42501");
      expect(await codigoDe(insertar(CO2_G, CO2_G, A1, EJ_PLANCHA))).toBe("42501");
      expect(await codigoDe(insertar(A1, A1, A2, EJ_PLANCHA))).toBe("42501");
      expect(await codigoDe(insertar(HC_P, HC_P, A1, EJ_GLOBAL))).toBe("42501");
      // Destacarse a sí mismo tampoco (CHECK), aunque sea head coach.
      expect(await codigoDe(insertar(HC_G, HC_G, HC_G, EJ_PLANCHA))).toBe("23514");
    });

    it("la organización de la fila es la del alumno aunque el cliente mande otra, y no se puede cambiar", async () => {
      await insertar(CO_G, CO_G, A1, EJ_PLANCHA, ORG_PIRULO);
      expect(await filasDestacadas(`ejercicio_id = '${EJ_PLANCHA}'`)).toEqual([
        { entrenador_id: CO_G, alumno_id: A1, ejercicio_id: EJ_PLANCHA, organizacion_id: ORG_GOZS },
      ]);
      // authenticated no tiene UPDATE; y con una sesión de usuario el trigger tampoco deja mover la fila de organización.
      expect(await codigoDe(como(CO_G, `UPDATE public.ejercicios_destacados SET organizacion_id = $1`, [ORG_PIRULO]))).toBe("42501");
      const mover = db.transaction(async (tx: Transaction) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: CO_G, role: "authenticated" })]);
        return tx.query(`UPDATE public.ejercicios_destacados SET organizacion_id = $1 WHERE ejercicio_id = $2`, [ORG_PIRULO, EJ_PLANCHA]);
      });
      expect(await codigoDe(mover)).toBe("42501");
      expect((await filasDestacadas(`ejercicio_id = '${EJ_PLANCHA}'`))[0]!.organizacion_id).toBe(ORG_GOZS);
    });

    it("cada uno borra solo lo suyo, y la misma fila no entra dos veces", async () => {
      expect(await codigoDe(insertar(CO_G, CO_G, A1, EJ_PLANCHA))).toBe("23505");
      await como(HC_G, `DELETE FROM public.ejercicios_destacados WHERE ejercicio_id = $1`, [EJ_PLANCHA]);
      await como(CO2_G, `DELETE FROM public.ejercicios_destacados`);
      expect(await filasDestacadas(`ejercicio_id = '${EJ_PLANCHA}'`)).toHaveLength(1);
      await como(CO_G, `DELETE FROM public.ejercicios_destacados WHERE ejercicio_id = $1`, [EJ_PLANCHA]);
      expect(await filasDestacadas(`ejercicio_id = '${EJ_PLANCHA}'`)).toHaveLength(0);
    });

    it("anon no tiene ningún permiso, authenticated no tiene UPDATE y la tabla tiene RLS", async () => {
      const r = await db.query<{ rol: string; priv: string }>(
        `SELECT grantee AS rol, privilege_type AS priv FROM information_schema.role_table_grants
         WHERE table_schema = 'public' AND table_name = 'ejercicios_destacados' AND grantee IN ('anon', 'authenticated', 'PUBLIC')
         ORDER BY 1, 2`,
      );
      expect(r.rows).toEqual([
        { rol: "authenticated", priv: "DELETE" },
        { rol: "authenticated", priv: "INSERT" },
        { rol: "authenticated", priv: "SELECT" },
      ]);
      const rls = await db.query<{ relrowsecurity: boolean }>(
        `SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ejercicios_destacados'::regclass`,
      );
      expect(rls.rows[0]!.relrowsecurity).toBe(true);
    });

    it("al borrar el ejercicio, sus destacados se van con él", async () => {
      const temporal = uid(0x6001);
      await db.exec(`INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES ('${temporal}', 'Temporal 263', '${CO_G}', '${ORG_GOZS}')`);
      expect(await destacar(CO_G, A3, temporal, true)).toEqual([temporal]);
      await db.exec(`DELETE FROM public.ejercicios WHERE id = '${temporal}'`);
      expect(await filasDestacadas(`alumno_id = '${A3}'`)).toEqual([]);
    });
  });

  it("la función es SECURITY INVOKER, con search_path fijo y sin permiso para anon", async () => {
    const r = await db.query<{ prosecdef: boolean; config: string[] | null; anon: boolean; auth: boolean }>(
      `SELECT prosecdef, proconfig AS config, has_function_privilege('anon', oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', oid, 'EXECUTE') AS auth
       FROM pg_proc WHERE oid = 'public.destacar_ejercicio_alumno(uuid, uuid, boolean)'::regprocedure`,
    );
    expect(r.rows).toEqual([{ prosecdef: false, config: ['search_path=""'], anon: false, auth: true }]);
  });
});
