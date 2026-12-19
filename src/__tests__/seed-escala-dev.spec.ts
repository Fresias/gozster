import { spawnSync } from "node:child_process";
import * as path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  PROYECTO_DEV,
  PROYECTO_PRODUCCION,
  construirSqlSiembra,
  crearClienteSql,
  ejecutar,
  parsearArgs,
  type Resultado,
  type ResultadoReset,
  type ResultadoSiembra,
} from "../../scripts/seed-escala-dev.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const SCRIPT = path.resolve(__dirname, "../../scripts/seed-escala-dev.mjs");

const REAL_COACH = "00000000-0000-4000-8000-0000000000e1";
const REAL_ALU = "00000000-0000-4000-8000-0000000000e2";
const DOGFOOD_ALU = "00000000-0000-4000-8000-0000000000d1";
const EJ_GLOBAL = "00000000-0000-4000-8000-000000000a01";
const PLAN_REAL = "00000000-0000-4000-8000-000000000b03";
const DIA_REAL = "00000000-0000-4000-8000-000000000c03";
const SES_REAL = "00000000-0000-4000-8000-000000000d03";
const CONTR_REAL = "00000000-0000-4000-8000-000000000e03";
const COBRO_REAL = "00000000-0000-4000-8000-000000000e13";

// Datos reales y dogfood que la siembra y el reset no deben tocar.
const DATOS_AJENOS = `
  INSERT INTO auth.users (id, email) VALUES
    ('${REAL_COACH}','coach@gozs.test'),('${REAL_ALU}','alumna@gozs.test'),('${DOGFOOD_ALU}','dogfood-run1@dogfood.invalid');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${REAL_COACH}','coach@gozs.test','Coach real','ENTRENADOR',NULL,'ACTIVA'),
    ('${REAL_ALU}','alumna@gozs.test','Alumna real','ALUMNO','${REAL_COACH}','ACTIVA'),
    ('${DOGFOOD_ALU}','dogfood-run1@dogfood.invalid','dogfood-run1','ALUMNO','${REAL_COACH}','ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
  INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES ('${EJ_GLOBAL}','Sentadilla',NULL);
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id) VALUES
    ('${PLAN_REAL}','Plan real','${REAL_ALU}','${REAL_COACH}');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA_REAL}','${PLAN_REAL}','Día A',1);
  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ('${DIA_REAL}','${EJ_GLOBAL}',1,3,'8');
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id) VALUES ('${SES_REAL}','${REAL_ALU}','${DIA_REAL}');
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie) VALUES ('${SES_REAL}','${EJ_GLOBAL}',1);
  INSERT INTO public.contrataciones
    (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado) VALUES
    ('${CONTR_REAL}','${REAL_ALU}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE',30000);
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
    ('${COBRO_REAL}','${CONTR_REAL}','${REAL_ALU}',date_trunc('month', CURRENT_DATE)::date,30000,CURRENT_DATE + 5);
  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, idempotency_key, confirmado_por) VALUES
    ('${CONTR_REAL}','${REAL_ALU}','${COBRO_REAL}',30000,'EFECTIVO','real-pago-1','${REAL_COACH}');
`;

async function consultar(db: PGlite, sql: string): Promise<Resultado> {
  const resultados = await db.exec(sql);
  const filas = resultados.at(-1)?.rows as Array<{ resultado: Resultado }>;
  return filas[0]!.resultado;
}

async function conteos(db: PGlite): Promise<Record<string, number>> {
  const tablas = await db.query<{ t: string }>(
    `SELECT c.oid::regclass::text AS t FROM pg_class c
      WHERE c.relkind = 'r' AND c.relnamespace IN ('public'::regnamespace, 'auth'::regnamespace) ORDER BY 1`
  );
  const salida: Record<string, number> = {};
  for (const { t } of tablas.rows) {
    const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`);
    salida[t] = r.rows[0]!.n;
  }
  return salida;
}

async function n(db: PGlite, sql: string): Promise<number> {
  const r = await db.query<{ n: number }>(sql);
  return r.rows[0]!.n;
}

/** Filas por tabla que pertenecen a usuarios seed-escala-* (o llevan la marca en el nombre). */
async function marcadas(db: PGlite): Promise<Record<string, number>> {
  const seed = `(SELECT id FROM public.perfiles WHERE email LIKE 'seed-escala-%')`;
  return {
    usuarios: await n(db, `SELECT count(*)::int AS n FROM auth.users WHERE email LIKE 'seed-escala-%'`),
    perfiles: await n(db, `SELECT count(*)::int AS n FROM public.perfiles WHERE email LIKE 'seed-escala-%'`),
    ejercicios: await n(db, `SELECT count(*)::int AS n FROM public.ejercicios WHERE nombre LIKE 'seed-escala-%'`),
    planes: await n(db, `SELECT count(*)::int AS n FROM public.planes_entrenamiento WHERE nombre LIKE 'seed-escala-%'`),
    pagos: await n(db, `SELECT count(*)::int AS n FROM public.pagos WHERE idempotency_key LIKE 'seed-escala-%'`),
    contrataciones: await n(db, `SELECT count(*)::int AS n FROM public.contrataciones WHERE alumno_id IN ${seed}`),
    cobros: await n(db, `SELECT count(*)::int AS n FROM public.cobros WHERE alumno_id IN ${seed}`),
    sesiones: await n(db, `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id IN ${seed}`),
    series: await n(db, `SELECT count(*)::int AS n FROM public.registro_series WHERE alumno_id IN ${seed}`),
  };
}

describe("seed-escala-dev: solo gozster-dev", () => {
  it.each([PROYECTO_PRODUCCION, "otro-proyecto", "", undefined])(
    "rechaza %s sin ejecutar consultas (siembra y reset)",
    async (ref) => {
      const consultarSql = vi.fn();
      for (const reset of [false, true]) {
        await expect(ejecutar({ projectRef: ref, reset, ejecutar: true, consultarSql })).rejects.toThrow(/seed-escala/);
      }
      expect(consultarSql).not.toHaveBeenCalled();
    }
  );

  it("el CLI aborta con exit code ≠ 0 para otro ref sin tocar la red", () => {
    for (const args of [
      ["--execute", "--project-ref", PROYECTO_PRODUCCION],
      ["--reset", "--execute", "--project-ref", "otro-proyecto"],
    ]) {
      const r = spawnSync(process.execPath, [SCRIPT, ...args], {
        encoding: "utf8",
        // Con token: si llegara a la red lo intentaría; el ref se rechaza antes.
        env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", SUPABASE_ACCESS_TOKEN: "token-de-prueba" },
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/seed-escala: (proyecto no permitido|.*PRODUCCIÓN)/);
    }
  });

  it("el cliente SQL rechaza refs no permitidos y apunta solo al ref de dev", async () => {
    expect(() => crearClienteSql({ projectRef: PROYECTO_PRODUCCION, accessToken: "t" })).toThrow(/PRODUCCIÓN/);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([{ resultado: { modo: "reset" } }]), { status: 200 }));
    await crearClienteSql({ projectRef: PROYECTO_DEV, accessToken: "t", fetchImpl })("select 1");
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://api.supabase.com/v1/projects/${PROYECTO_DEV}/database/query`,
      expect.objectContaining({ method: "POST" })
    );
  });

  it("parsea argumentos: dry-run de siembra por defecto, 200 alumnos, --reset y límites", () => {
    expect(parsearArgs([], { SUPABASE_PROJECT_REF: PROYECTO_DEV })).toEqual({
      reset: false, ejecutar: false, projectRef: PROYECTO_DEV, alumnos: 200, sesiones: 12,
    });
    expect(parsearArgs(["--reset", "--execute", "--project-ref", PROYECTO_DEV])).toMatchObject({ reset: true, ejecutar: true });
    expect(parsearArgs(["--alumnos", "50", "--sesiones", "0"])).toMatchObject({ alumnos: 50, sesiones: 0 });
    for (const malo of ["", "0", "-1", "abc", "2.5", "2001", undefined]) {
      expect(() => parsearArgs(["--alumnos", malo as string])).toThrow(/--alumnos debe ser un entero/);
    }
    expect(() => parsearArgs(["--borrar-todo"])).toThrow(/argumento desconocido/);
    expect(() => construirSqlSiembra({ alumnos: "1; DROP TABLE x", sesiones: 1, ejecutar: true })).toThrow(/--alumnos/);
  });
});

describe("seed-escala-dev: siembra y reset en PGlite migrada", () => {
  let db: PGlite;
  let dump: string[];
  const deps = () => ({
    projectRef: PROYECTO_DEV,
    consultarSql: vi.fn(async (sql: string) => {
      dump.push(sql);
      return consultar(db, sql);
    }),
  });

  beforeEach(async () => {
    db = await crearDbMigrada();
    await db.exec(DATOS_AJENOS);
    dump = [];
  }, 120_000);

  afterEach(async () => {
    await db.close();
  });

  it("dry-run de siembra informa el plan sin escribir", async () => {
    const antes = await conteos(db);
    const r = (await ejecutar({ ...deps(), alumnos: 10, sesiones: 4 })) as ResultadoSiembra;
    expect(r).toMatchObject({ modo: "siembra", ejecutado: false, ya_sembrados: 0 });
    expect(r.plan).toMatchObject({
      "auth.users": 11, "public.cobros": 60, "public.pagos": 48, "public.registro_sesiones": 40, "public.registro_series": 480,
    });
    expect(await conteos(db)).toEqual(antes);
  });

  it("--execute siembra N alumnos con contrataciones, cobros, pagos, planes, sesiones y series, todo marcado", async () => {
    const r = (await ejecutar({ ...deps(), ejecutar: true, alumnos: 5, sesiones: 3 })) as ResultadoSiembra;
    expect(r.ejecutado).toBe(true);
    expect(await marcadas(db)).toEqual({
      usuarios: 6, perfiles: 6, ejercicios: 12, planes: 5, pagos: 24,
      contrataciones: 5, cobros: 30, sesiones: 15, series: 180,
    });
    // Coincide con el plan que reporta el dry-run.
    expect(r.plan).toMatchObject({ "public.pagos": 24, "public.registro_series": 180, "public.dias_rutina": 15 });
    // Cada alumno sembrado tiene todo lo necesario y cuelga del coach sembrado.
    const sinDatos = await n(
      db,
      `SELECT count(*)::int AS n FROM public.perfiles p
        WHERE p.email LIKE 'seed-escala-alumno-%'
          AND (p.profesor_asignado_id IS DISTINCT FROM '${r.coach_id}'
               OR NOT EXISTS (SELECT 1 FROM public.contrataciones c WHERE c.alumno_id = p.id)
               OR NOT EXISTS (SELECT 1 FROM public.pagos g WHERE g.alumno_id = p.id AND g.estado = 'CONFIRMADO')
               OR NOT EXISTS (SELECT 1 FROM public.planes_entrenamiento pl JOIN public.dias_rutina d ON d.plan_id = pl.id
                               JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id WHERE pl.alumno_id = p.id)
               OR NOT EXISTS (SELECT 1 FROM public.registro_sesiones s JOIN public.registro_series x ON x.sesion_id = s.id
                               WHERE s.alumno_id = p.id AND s.estado = 'COMPLETADA'))`
    );
    expect(sinDatos).toBe(0);
    expect(await n(db, `SELECT count(*)::int AS n FROM public.perfiles WHERE id = '${r.alumno_muestra_id}' AND rol = 'ALUMNO'`)).toBe(1);
    expect(await n(db, `SELECT count(*)::int AS n FROM public.perfiles WHERE id = '${r.coach_id}' AND rol = 'ENTRENADOR'`)).toBe(1);
    // Sin contraseña: no pueden iniciar sesión.
    expect(await n(db, `SELECT count(*)::int AS n FROM auth.users WHERE email LIKE 'seed-escala-%' AND encrypted_password <> ''`)).toBe(0);
    // Sembrar de nuevo sin reset aborta.
    await expect(ejecutar({ ...deps(), ejecutar: true, alumnos: 5, sesiones: 3 })).rejects.toThrow(/ya hay 6 usuario/);
  });

  it("--reset --execute deja 0 filas marcadas y los conteos no marcados idénticos; re-ejecutar es idempotente", async () => {
    const antes = await conteos(db);
    await ejecutar({ ...deps(), ejecutar: true, alumnos: 5, sesiones: 3 });
    const sembrado = await conteos(db);

    const dry = (await ejecutar({ ...deps(), reset: true })) as ResultadoReset;
    expect(dry).toMatchObject({ modo: "reset", ejecutado: false, usuarios_marcados_restantes: 6 });
    expect(dry.tablas).toMatchObject({ "auth.users": 6, "public.perfiles": 6, "public.pagos": 24, "public.registro_series": 180 });
    expect(await conteos(db)).toEqual(sembrado);

    const r = (await ejecutar({ ...deps(), reset: true, ejecutar: true })) as ResultadoReset;
    expect(r).toMatchObject({ ejecutado: true, usuarios_marcados_restantes: 0 });
    expect(Object.values(await marcadas(db)).every((v) => v === 0)).toBe(true);
    expect(await conteos(db)).toEqual(antes);
    // Real y dogfood intactos.
    expect(await n(db, `SELECT count(*)::int AS n FROM public.perfiles WHERE id IN ('${REAL_ALU}','${DOGFOOD_ALU}','${REAL_COACH}')`)).toBe(3);

    const otra = (await ejecutar({ ...deps(), reset: true, ejecutar: true })) as ResultadoReset;
    expect(otra.tablas).toEqual({});
    expect(await conteos(db)).toEqual(antes);
  });

  it("el reset aborta sin borrar si un ejercicio sembrado lo usa un alumno real", async () => {
    await ejecutar({ ...deps(), ejecutar: true, alumnos: 2, sesiones: 1 });
    await db.exec(`INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie)
      SELECT '${SES_REAL}', id, 2 FROM public.ejercicios WHERE nombre = 'seed-escala-ej-01'`);
    const sembrado = await conteos(db);
    await expect(ejecutar({ ...deps(), reset: true, ejecutar: true })).rejects.toThrow(/cuelgan de datos no marcados/);
    expect(await conteos(db)).toEqual(sembrado);
  });

  it("el reset aborta sin borrar si un alumno real quedó asignado al coach sembrado", async () => {
    const r = (await ejecutar({ ...deps(), ejecutar: true, alumnos: 2, sesiones: 1 })) as ResultadoSiembra;
    await db.exec(`UPDATE public.perfiles SET profesor_asignado_id = '${r.coach_id}' WHERE id = '${REAL_ALU}'`);
    const sembrado = await conteos(db);
    await expect(ejecutar({ ...deps(), reset: true, ejecutar: true })).rejects.toThrow(/seed-escala: .*abortado/);
    expect(await conteos(db)).toEqual(sembrado);
  });
});
