import { spawnSync } from "node:child_process";
import * as path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROYECTO_DEV,
  PROYECTO_PRODUCCION,
  TABLAS_PROTEGIDAS,
  construirSql,
  crearClientesSupabase,
  ejecutarReset,
  parsearArgs,
  validarServiceKey,
  type ResultadoSql,
} from "../../scripts/reset-dogfood-dev.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const SCRIPT = path.resolve(__dirname, "../../scripts/reset-dogfood-dev.mjs");
const COACH_EMAIL = "dogfood-coach@dogfood.invalid";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const ALU_1 = "00000000-0000-4000-8000-0000000000d1";
const ALU_2 = "00000000-0000-4000-8000-0000000000d2";
const REAL_COACH = "00000000-0000-4000-8000-0000000000e1";
const REAL_ALU = "00000000-0000-4000-8000-0000000000e2";
const REAL_COACH_2 = "00000000-0000-4000-8000-0000000000e3";
const MEMBRESIA = "00000000-0000-4000-8000-000000000f01";
const EJ_GLOBAL = "00000000-0000-4000-8000-000000000a01";
const EJ_COACH = "00000000-0000-4000-8000-000000000a02";
const PLAN_ALU_1 = "00000000-0000-4000-8000-000000000b01";
const PLAN_PLANTILLA = "00000000-0000-4000-8000-000000000b02";
const PLAN_REAL = "00000000-0000-4000-8000-000000000b03";
const DIA_ALU_1 = "00000000-0000-4000-8000-000000000c01";
const DIA_REAL = "00000000-0000-4000-8000-000000000c03";
const SES_ALU_1 = "00000000-0000-4000-8000-000000000d01";
const SES_REAL = "00000000-0000-4000-8000-000000000d03";
const CONTR_ALU_1 = "00000000-0000-4000-8000-000000000e01";
const CONTR_REAL = "00000000-0000-4000-8000-000000000e03";
const COBRO_ALU_1 = "00000000-0000-4000-8000-000000000e11";
const CLASE = "00000000-0000-4000-8000-000000000f11";

const SEMILLA = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}','${COACH_EMAIL}'),
    ('${ALU_1}','dogfood-run1@dogfood.invalid'),('${ALU_2}','Dogfood-run2@dogfood.invalid'),
    ('${REAL_COACH}','coach@gozs.test'),('${REAL_ALU}','alumna@gozs.test'),('${REAL_COACH_2}','coach2@gozs.test');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH}','${COACH_EMAIL}','dogfood-coach','ENTRENADOR',NULL,'ACTIVA'),
    ('${REAL_COACH}','coach@gozs.test','Coach real','ENTRENADOR',NULL,'ACTIVA'),
    ('${REAL_COACH_2}','coach2@gozs.test','Coach real 2','ENTRENADOR',NULL,'ACTIVA'),
    ('${ALU_1}','dogfood-run1@dogfood.invalid','dogfood-run1','ALUMNO','${COACH}','ACTIVA'),
    ('${ALU_2}','dogfood-run2@dogfood.invalid','dogfood-run2','ALUMNO','${COACH}','ACTIVA'),
    ('${REAL_ALU}','alumna@gozs.test','Alumna real','ALUMNO','${REAL_COACH}','ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;

  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
    VALUES ('${MEMBRESIA}','Pase libre',NULL,2,1,30000);
  INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde, creado_por)
    VALUES ('${MEMBRESIA}', 31000, CURRENT_DATE, '${COACH}');

  INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES
    ('${EJ_GLOBAL}','Sentadilla',NULL),('${EJ_COACH}','Remo dogfood','${COACH}');
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id) VALUES
    ('${PLAN_ALU_1}','Plan dogfood','${ALU_1}','${COACH}'),
    ('${PLAN_PLANTILLA}','Plantilla dogfood',NULL,'${COACH}'),
    ('${PLAN_REAL}','Plan real','${REAL_ALU}','${REAL_COACH}');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ('${DIA_ALU_1}','${PLAN_ALU_1}','Día A',1),('${DIA_REAL}','${PLAN_REAL}','Día A',1);
  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ('${DIA_ALU_1}','${EJ_COACH}',1,3,'10'),('${DIA_ALU_1}','${EJ_GLOBAL}',2,3,'8'),
    ('${DIA_REAL}','${EJ_GLOBAL}',1,3,'8');
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id) VALUES
    ('${SES_ALU_1}','${ALU_1}','${DIA_ALU_1}'),('${SES_REAL}','${REAL_ALU}','${DIA_REAL}');
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie) VALUES
    ('${SES_ALU_1}','${EJ_COACH}',1),('${SES_ALU_1}','${EJ_GLOBAL}',1),('${SES_REAL}','${EJ_GLOBAL}',1);
  INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES
    ('${PLAN_PLANTILLA}','${REAL_COACH}','${COACH}'),('${PLAN_REAL}','${REAL_COACH_2}','${REAL_COACH}');

  INSERT INTO public.contrataciones
    (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado) VALUES
    ('${CONTR_ALU_1}','${ALU_1}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${MEMBRESIA}',30000),
    ('${CONTR_REAL}','${REAL_ALU}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${MEMBRESIA}',30000);
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
    ('${COBRO_ALU_1}','${CONTR_ALU_1}','${ALU_1}',date_trunc('month', CURRENT_DATE)::date,30000,CURRENT_DATE + 5);
  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, idempotency_key, confirmado_por) VALUES
    ('${CONTR_ALU_1}','${ALU_1}','${COBRO_ALU_1}',30000,'EFECTIVO','dogfood-pago-1','${REAL_COACH}'),
    ('${CONTR_REAL}','${REAL_ALU}',NULL,30000,'EFECTIVO','real-pago-1','${REAL_COACH}');
  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos) VALUES ('${CLASE}','BOXEO',now() + interval '1 day',60);
  INSERT INTO public.reservas (clase_id, alumno_id) VALUES ('${CLASE}','${ALU_2}'),('${CLASE}','${REAL_ALU}');
  INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ('${CLASE}','${REAL_COACH}');
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, usuario_id, autorizado_por)
    VALUES ('planes_entrenamiento','${PLAN_ALU_1}','UPDATE','${COACH}','${COACH}');
`;

async function consultar(db: PGlite, sql: string): Promise<ResultadoSql> {
  const resultados = await db.exec(sql);
  const filas = resultados.at(-1)?.rows as Array<{ resultado: ResultadoSql }>;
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

function dependencias(db: PGlite, sqlDump: string[]) {
  return {
    consultarSql: vi.fn(async (sql: string) => {
      sqlDump.push(sql);
      return consultar(db, sql);
    }),
    // Simula el Admin API: borra en auth.users (idempotente).
    borrarUsuarioAuth: vi.fn(async (id: string) => {
      await db.query("DELETE FROM auth.users WHERE id = $1", [id]);
    }),
  };
}

describe("reset-dogfood-dev: allowlist de proyecto", () => {
  it.each([PROYECTO_PRODUCCION, "otro-proyecto", "", undefined])(
    "rechaza %s sin ejecutar consultas",
    async (ref) => {
      const consultarSql = vi.fn();
      const borrarUsuarioAuth = vi.fn();
      await expect(
        ejecutarReset({ projectRef: ref, coachEmail: COACH_EMAIL, ejecutar: true, consultarSql, borrarUsuarioAuth })
      ).rejects.toThrow(/reset-dogfood/);
      expect(consultarSql).not.toHaveBeenCalled();
      expect(borrarUsuarioAuth).not.toHaveBeenCalled();
    }
  );

  it("el CLI aborta con exit code ≠ 0 para producción sin tocar la red", () => {
    for (const ref of [PROYECTO_PRODUCCION, "abcdefghijklmnopqrst"]) {
      const r = spawnSync(process.execPath, [SCRIPT, "--execute", "--project-ref", ref, "--coach-email", COACH_EMAIL], {
        encoding: "utf8",
        env: { HARNESS_TELEMETRY: "0", NODE_ENV: "test", PATH: process.env.PATH ?? "" },
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(ref === PROYECTO_PRODUCCION ? /PRODUCCIÓN/ : /no permitido/);
    }
  });

  it("los clientes HTTP también rechazan refs no permitidos y apuntan solo al ref validado", async () => {
    expect(() => crearClientesSupabase({ projectRef: PROYECTO_PRODUCCION })).toThrow(/PRODUCCIÓN/);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([{ resultado: { alumnos: [] } }]), { status: 200 }));
    const c = crearClientesSupabase({ projectRef: PROYECTO_DEV, accessToken: "t", fetchImpl: fetchImpl as never });
    await c.consultarSql("SELECT 1");
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://api.supabase.com/v1/projects/${PROYECTO_DEV}/database/query`,
      expect.objectContaining({ method: "POST" })
    );
  });

  it("rechaza una service key JWT de otro proyecto", () => {
    const jwt = (ref: string) =>
      ["e30", Buffer.from(JSON.stringify({ ref, role: "service_role" })).toString("base64url"), "x"].join(".");
    expect(() => validarServiceKey(jwt(PROYECTO_PRODUCCION), PROYECTO_DEV)).toThrow(/pertenece/);
    expect(() => validarServiceKey(jwt(PROYECTO_DEV), PROYECTO_DEV)).not.toThrow();
    expect(() => validarServiceKey(undefined, PROYECTO_DEV)).toThrow(/SERVICE_ROLE_KEY/);
  });

  it("borrarUsuarioAuth: sb_secret_ solo envía apikey; JWT legacy envía Bearer + apikey y valida ref", async () => {
    const url = `https://${PROYECTO_DEV}.supabase.co/auth/v1/admin/users/u1`;
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));

    const secreta = "sb_secret_dev_123";
    await crearClientesSupabase({ projectRef: PROYECTO_DEV, serviceRoleKey: secreta, fetchImpl: fetchImpl as never }).borrarUsuarioAuth("u1");
    expect(fetchImpl).toHaveBeenLastCalledWith(url, { method: "DELETE", headers: { apikey: secreta } });

    const jwt = (ref: string) =>
      ["e30", Buffer.from(JSON.stringify({ ref, role: "service_role" })).toString("base64url"), "x"].join(".");
    const legacy = jwt(PROYECTO_DEV);
    await crearClientesSupabase({ projectRef: PROYECTO_DEV, serviceRoleKey: legacy, fetchImpl: fetchImpl as never }).borrarUsuarioAuth("u1");
    expect(fetchImpl).toHaveBeenLastCalledWith(url, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${legacy}`, apikey: legacy },
    });

    fetchImpl.mockClear();
    const ajena = crearClientesSupabase({ projectRef: PROYECTO_DEV, serviceRoleKey: jwt(PROYECTO_PRODUCCION), fetchImpl: fetchImpl as never });
    await expect(ajena.borrarUsuarioAuth("u1")).rejects.toThrow(/pertenece/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("parsea argumentos con dry-run por defecto", () => {
    expect(parsearArgs([], { SUPABASE_PROJECT_REF: PROYECTO_DEV, DOGFOOD_COACH_EMAIL: COACH_EMAIL })).toEqual({
      ejecutar: false,
      projectRef: PROYECTO_DEV,
      coachEmail: COACH_EMAIL,
    });
    expect(parsearArgs(["--execute"]).ejecutar).toBe(true);
    expect(() => parsearArgs(["--force"])).toThrow(/desconocido/);
    expect(() => construirSql({ coachEmail: "x'; DROP TABLE perfiles; --@a", ejecutar: false })).toThrow(/email/);
  });
});

describe("reset-dogfood-dev: plan y borrado en PGlite migrada", () => {
  let db: PGlite;

  beforeEach(async () => {
    db = await crearDbMigrada();
    await db.exec(SEMILLA);
  });
  afterEach(async () => {
    await db.close();
  });

  it("dry-run reporta el plan exacto sin mutar la base", async () => {
    const antes = await conteos(db);
    const deps = dependencias(db, []);
    const r = await ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ...deps });

    expect(r.ejecutado).toBe(false);
    expect(r.coach_id).toBe(COACH);
    expect([...r.alumnos].sort()).toEqual([ALU_1, ALU_2]);
    expect(r.tablas).toMatchObject({
      perfiles: 2,
      planes_entrenamiento: 2,
      dias_rutina: 1,
      ejercicios: 1,
      ejercicios_en_rutina: 2,
      registro_sesiones: 1,
      registro_series: 2,
      planes_compartidos: 1,
      contrataciones: 1,
      cobros: 1,
      pagos: 1,
      reservas: 1,
      auditoria_cambios: 1,
    });
    expect(r.tablas).not.toHaveProperty("planes_membresia_precios");
    expect(deps.borrarUsuarioAuth).not.toHaveBeenCalled();
    expect(await conteos(db)).toEqual(antes);
  });

  it("--execute borra solo dogfood (incl. FK RESTRICT) y preserva coach y datos ajenos; re-ejecutar es idempotente", async () => {
    const deps = dependencias(db, []);
    const r = await ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ejecutar: true, ...deps });
    expect(r.ejecutado).toBe(true);
    expect([...r.usuariosAuthBorrados].sort()).toEqual([ALU_1, ALU_2]);

    const q = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]!.n;
    expect(await q(`SELECT count(*)::int n FROM auth.users WHERE email ILIKE 'dogfood-run%'`)).toBe(0);
    expect(await q(`SELECT count(*)::int n FROM perfiles WHERE id IN ('${ALU_1}','${ALU_2}')`)).toBe(0);
    // Coach intacto (cuenta y perfil) y su tabla protegida sin tocar.
    expect(await q(`SELECT count(*)::int n FROM auth.users WHERE id = '${COACH}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM perfiles WHERE id = '${COACH}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM planes_membresia_precios WHERE creado_por = '${COACH}'`)).toBe(1);
    // Datos de la coach: plantillas, ejercicios propios y planes compartidos.
    expect(await q(`SELECT count(*)::int n FROM planes_entrenamiento WHERE profesor_id = '${COACH}'`)).toBe(0);
    expect(await q(`SELECT count(*)::int n FROM ejercicios WHERE id = '${EJ_COACH}'`)).toBe(0);
    expect(await q(`SELECT count(*)::int n FROM planes_compartidos WHERE compartido_por = '${COACH}'`)).toBe(0);
    // Datos reales intactos.
    expect(await q(`SELECT count(*)::int n FROM perfiles WHERE id IN ('${REAL_COACH}','${REAL_ALU}')`)).toBe(2);
    expect(await q(`SELECT count(*)::int n FROM planes_entrenamiento WHERE id = '${PLAN_REAL}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM registro_series WHERE sesion_id = '${SES_REAL}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM contrataciones WHERE id = '${CONTR_REAL}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM pagos WHERE alumno_id = '${REAL_ALU}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM reservas WHERE alumno_id = '${REAL_ALU}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM ejercicios WHERE id = '${EJ_GLOBAL}'`)).toBe(1);
    expect(await q(`SELECT count(*)::int n FROM clases_profesores WHERE profesor_id = '${REAL_COACH}'`)).toBe(1);

    const antes = await conteos(db);
    const deps2 = dependencias(db, []);
    const r2 = await ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ejecutar: true, ...deps2 });
    expect(r2.alumnos).toEqual([]);
    expect(r2.tablas).toEqual({});
    expect(deps2.borrarUsuarioAuth).not.toHaveBeenCalled();
    expect(await conteos(db)).toEqual(antes);
  });

  it("aborta sin borrar si el plan alcanza datos ajenos (ejercicio de la coach usado por un alumno real)", async () => {
    await db.exec(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie) VALUES ('${SES_REAL}','${EJ_COACH}',2);`
    );
    const antes = await conteos(db);
    const deps = dependencias(db, []);
    await expect(
      ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ejecutar: true, ...deps })
    ).rejects.toThrow(/datos ajenos/);
    expect(deps.borrarUsuarioAuth).not.toHaveBeenCalled();
    expect(await conteos(db)).toEqual(antes);
  });

  describe("clases creadas por el dogfood (GOZS-1555)", () => {
    const CLASE_DOGFOOD = "00000000-0000-4000-8000-000000000f12";
    const sembrarClaseDogfood = (extra = "") =>
      db.exec(`
        INSERT INTO public.clases (id, actividad, inicio, duracion_minutos)
          VALUES ('${CLASE_DOGFOOD}','BOXEO',now() + interval '2 day',60);
        INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ('${CLASE_DOGFOOD}','${COACH}');
        ${extra}
      `);
    const q = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]!.n;

    it("una clase cuyo único profesor es el coach y sin reservas entra al plan y no aborta", async () => {
      await sembrarClaseDogfood();
      const antes = await conteos(db);
      const r = await ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ...dependencias(db, []) });
      expect(r.tablas).toMatchObject({ clases: 1, clases_profesores: 1 });
      expect(await conteos(db)).toEqual(antes);

      await ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ejecutar: true, ...dependencias(db, []) });
      expect(await q(`SELECT count(*)::int n FROM clases WHERE id = '${CLASE_DOGFOOD}'`)).toBe(0);
      expect(await q(`SELECT count(*)::int n FROM clases_profesores WHERE clase_id = '${CLASE_DOGFOOD}'`)).toBe(0);
      expect(await q(`SELECT count(*)::int n FROM clases WHERE id = '${CLASE}'`)).toBe(1);
    });

    it("con reservas solo de alumnos dogfood también entra al plan", async () => {
      await sembrarClaseDogfood(
        `INSERT INTO public.reservas (clase_id, alumno_id) VALUES ('${CLASE_DOGFOOD}','${ALU_1}');`
      );
      const r = await ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ...dependencias(db, []) });
      expect(r.tablas).toMatchObject({ clases: 1, clases_profesores: 1, reservas: 2 });
    });

    it.each([
      ["además un profesor real", `INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ('${CLASE_DOGFOOD}','${REAL_COACH}');`],
      ["una reserva de un alumno real", `INSERT INTO public.reservas (clase_id, alumno_id) VALUES ('${CLASE_DOGFOOD}','${REAL_ALU}');`],
    ])("con %s la clase no entra al plan y aborta por datos ajenos", async (_caso, extra) => {
      await sembrarClaseDogfood(extra);
      const antes = await conteos(db);
      const deps = dependencias(db, []);
      for (const ejecutar of [false, true]) {
        await expect(
          ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: COACH_EMAIL, ejecutar, ...deps })
        ).rejects.toThrow(/clases_profesores cuelgan de datos ajenos/);
      }
      expect(deps.borrarUsuarioAuth).not.toHaveBeenCalled();
      expect(await conteos(db)).toEqual(antes);
    });
  });

  it("aborta si la cuenta coach no existe (evita tratarla como alumno)", async () => {
    const deps = dependencias(db, []);
    await expect(
      ejecutarReset({ projectRef: PROYECTO_DEV, coachEmail: "dogfood-otro@dogfood.invalid", ...deps })
    ).rejects.toThrow(/no existe la cuenta coach/);
  });

  it("cubre toda FK RESTRICT/NO ACTION hacia perfiles(id): una nueva obliga a sembrarla en este escenario", async () => {
    const fks = await db.query<{ fk: string }>(
      `SELECT c.conrelid::regclass::text || '.' || a.attname AS fk
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.confrelid = 'public.perfiles'::regclass AND c.confdeltype IN ('r', 'a')
        ORDER BY 1`
    );
    expect(fks.rows.map((r) => r.fk)).toEqual([
      "auditoria_cambios.autorizado_por",
      "cobros.alumno_id",
      "contrataciones.alumno_id",
      "pagos.alumno_id",
      "planes_compartidos.compartido_por",
      "planes_membresia_precios.creado_por",
      "reservas.alumno_id",
    ]);
    expect(TABLAS_PROTEGIDAS).toEqual(["public.planes_membresia_precios"]);
    // Cada FK no protegida tiene filas dogfood en la semilla y el plan las incluye.
    const r = await consultar(db, construirSql({ coachEmail: COACH_EMAIL, ejecutar: false }));
    for (const fk of fks.rows.map((x) => x.fk)) {
      const tabla = fk.split(".")[0]!;
      if (TABLAS_PROTEGIDAS.includes(`public.${tabla}`)) continue;
      expect(r.tablas[tabla], fk).toBeGreaterThan(0);
    }
  });
});
