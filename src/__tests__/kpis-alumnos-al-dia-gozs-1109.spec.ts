import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1109 B-1: obtener_kpis_negocio.alumnos_al_dia usa la misma regla que v_estado_alumno.al_dia
// (fuente de Inicio, directorio y /studio/cobros). Con 1 alumno Pagado, 1 Pendiente, 1 Vencida y
// 1 Sin plan, el RPC devuelve 1 (antes: activos 4 - con impago 2 = 2, contando al Sin plan).

const NEW_MIGRATION = "20261205010000_kpis_alumnos_al_dia_fuente_unica.sql";

const ADMIN = "00000000-0000-0000-0000-000000110901";
const COACH = "00000000-0000-0000-0000-000000110902";
const PAGADO = "00000000-0000-0000-0000-000000110911";
const PENDIENTE = "00000000-0000-0000-0000-000000110912";
const VENCIDA = "00000000-0000-0000-0000-000000110913";
const SIN_PLAN = "00000000-0000-0000-0000-000000110914";

const C_PAGADO = "10000000-0000-0000-0000-000000110911";
const C_PENDIENTE = "10000000-0000-0000-0000-000000110912";
const C_VENCIDA = "10000000-0000-0000-0000-000000110913";

type Rol = "anon" | "authenticated" | "service_role";

type KpisRow = {
  ingresos: string | null;
  cobranza_pendiente_monto: string | null;
  cobranza_vencida_monto: string | null;
  activos_fin: number;
  alumnos_al_dia: number;
  alumnos_morosos: number;
};

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const RANGO_HASTA_HOY = `date_trunc('month', ${HOY_AR})::date, ${HOY_AR}`;
const RANGO_MES_COMPLETO = `
  date_trunc('month', ${HOY_AR})::date,
  (date_trunc('month', ${HOY_AR}) + INTERVAL '1 month' - INTERVAL '1 day')::date
`;

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin1109@test.local'),
    ('${COACH}', 'coach1109@test.local'),
    ('${PAGADO}', 'pagado1109@test.local'),
    ('${PENDIENTE}', 'pendiente1109@test.local'),
    ('${VENCIDA}', 'vencida1109@test.local'),
    ('${SIN_PLAN}', 'sinplan1109@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin1109@test.local', 'Admin 1109', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'coach1109@test.local', 'Coach 1109', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${PAGADO}', 'pagado1109@test.local', 'Alumno Pagado', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${PENDIENTE}', 'pendiente1109@test.local', 'Alumno Pendiente', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${VENCIDA}', 'vencida1109@test.local', 'Alumno Vencida', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${SIN_PLAN}', 'sinplan1109@test.local', 'Alumno Sin plan', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET
    rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;

  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado)
  VALUES
    ('${C_PAGADO}', '${PAGADO}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 3, ${HOY_AR} + 27, NULL, 'FUNCIONAL', 50000),
    ('${C_PENDIENTE}', '${PENDIENTE}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR}, ${HOY_AR} + 30, NULL, 'FUNCIONAL', 50000),
    ('${C_VENCIDA}', '${VENCIDA}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 20, ${HOY_AR} + 10, NULL, 'FUNCIONAL', 40000);

  INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
  VALUES
    ('${C_PENDIENTE}', '${PENDIENTE}', date_trunc('month', ${HOY_AR})::date, 50000, ${HOY_AR} + 2, 'PENDIENTE'),
    -- Venció ayer (p. ej. 03/12 visto el 04/12): Vencida, no "hoy".
    ('${C_VENCIDA}', '${VENCIDA}', date_trunc('month', ${HOY_AR} - 1)::date, 40000, ${HOY_AR} - 1, 'PENDIENTE');
`;

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function kpis(sub: string, rango: string) {
  const r = await como<KpisRow>("authenticated", sub, `SELECT * FROM public.obtener_kpis_negocio(${rango})`);
  return r.rows[0]!;
}

describe("GOZS-1109 B-1: alumnos_al_dia de obtener_kpis_negocio = v_estado_alumno.al_dia (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: reaplicar la migración nueva no falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);

    // Pagado: cobro inicial pendiente que se registra como pagado por la vía real (registrar_pago).
    const cobro = await db.query<{ id: string }>(
      `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
       VALUES ($1, $2, date_trunc('month', ${HOY_AR})::date, 50000, ${HOY_AR} + 1, 'PENDIENTE')
       RETURNING id::text`,
      [C_PAGADO, PAGADO],
    );
    await como(
      "authenticated",
      COACH,
      `SELECT * FROM public.registrar_pago($1::uuid, 50000, 'TRANSFERENCIA', NULL)`,
      [cobro.rows[0]!.id],
    );
  }, 120_000);

  it("la migración es append-only y posterior a 20261204020000", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(NEW_MIGRATION);
    expect(NEW_MIGRATION > "20261204020000_v_estado_alumno_pendiente_y_kpis_cobros.sql").toBe(true);
  });

  it("v_estado_alumno clasifica los 4 casos: Pagado AL_DIA, Pendiente, Vencida y Sin plan", async () => {
    const r = await como<{ alumno_id: string; estado: string; al_dia: boolean }>(
      "authenticated",
      ADMIN,
      `SELECT alumno_id::text, estado, al_dia FROM public.v_estado_alumno WHERE alumno_id = ANY($1::uuid[])`,
      [[PAGADO, PENDIENTE, VENCIDA, SIN_PLAN]],
    );
    const porId = Object.fromEntries(r.rows.map((f) => [f.alumno_id, f]));
    expect(porId[PAGADO]).toMatchObject({ estado: "AL_DIA", al_dia: true });
    expect(porId[PENDIENTE]).toMatchObject({ estado: "PENDIENTE", al_dia: false });
    expect(porId[VENCIDA]).toMatchObject({ estado: "VENCIDA", al_dia: false });
    expect(porId[SIN_PLAN]).toMatchObject({ estado: "SIN_CONTRATACION", al_dia: false });
  });

  it("ADMIN: alumnos_al_dia = 1 (no cuenta Sin plan, Pendiente ni Vencida) en mes en curso y mes completo", async () => {
    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const k = await kpis(ADMIN, rango);
      expect(Number(k.activos_fin)).toBe(4);
      expect(Number(k.alumnos_al_dia)).toBe(1);
      expect(Number(k.alumnos_morosos)).toBe(1);
      expect(Number(k.ingresos)).toBe(50000);
    }
  });

  it("alumnos_al_dia coincide con el conteo de v_estado_alumno.al_dia (fuente de Inicio y directorio)", async () => {
    const vista = await como<{ n: number }>(
      "authenticated",
      ADMIN,
      `SELECT count(*)::int AS n FROM public.v_estado_alumno v
       JOIN public.perfiles p ON p.id = v.alumno_id
       WHERE p.rol = 'ALUMNO' AND v.al_dia`,
    );
    const k = await kpis(ADMIN, RANGO_HASTA_HOY);
    expect(Number(k.alumnos_al_dia)).toBe(vista.rows[0]!.n);
  });

  it("privacidad por rol: ENTRENADOR ve alumnos_al_dia = 1 con montos NULL; ALUMNO y anon rechazados", async () => {
    const k = await kpis(COACH, RANGO_MES_COMPLETO);
    expect(Number(k.alumnos_al_dia)).toBe(1);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect(k.cobranza_vencida_monto).toBeNull();

    await expect(como("authenticated", PAGADO, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`)).rejects.toThrow(
      /Solo un administrador o entrenador/,
    );
    await expect(como("anon", null, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`)).rejects.toThrow(
      /permission denied/,
    );
  });
});
