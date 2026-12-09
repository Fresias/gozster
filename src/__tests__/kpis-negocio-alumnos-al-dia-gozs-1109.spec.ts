import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1109 (B-1): obtener_kpis_negocio.alumnos_al_dia usa la misma regla que
// v_estado_alumno.al_dia. Con 4 alumnos (Pagado, Pendiente, Vencida, Sin plan) devuelve 1.

const NEW_MIGRATION = "20261209120000_kpis_negocio_alumnos_al_dia.sql";

const ADMIN = "00000000-0000-0000-0000-000000110901";
const COACH = "00000000-0000-0000-0000-000000110902";
const APOYO = "00000000-0000-0000-0000-000000110903";
const ALU_PAGADO = "00000000-0000-0000-0000-000000110911";
const ALU_PENDIENTE = "00000000-0000-0000-0000-000000110912";
const ALU_VENCIDA = "00000000-0000-0000-0000-000000110913";
const ALU_SIN_PLAN = "00000000-0000-0000-0000-000000110914";

const C_PAGADO = "10000000-0000-0000-0000-000000110911";
const C_PENDIENTE = "10000000-0000-0000-0000-000000110912";
const C_VENCIDA = "10000000-0000-0000-0000-000000110913";

type Rol = "anon" | "authenticated" | "service_role";

type KpisRow = {
  ingresos: string | null;
  cobranza_vencida_monto: string | null;
  activos_fin: number;
  alumnos_al_dia: number;
  alumnos_morosos: number;
};

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
// Lo que usa Coach Studio (calcularPeriodoMesEnCurso): del 1 del mes a hoy.
const RANGO_HASTA_HOY = `date_trunc('month', ${HOY_AR})::date, ${HOY_AR}`;
const RANGO_MES_COMPLETO = `
  date_trunc('month', ${HOY_AR})::date,
  (date_trunc('month', ${HOY_AR}) + INTERVAL '1 month' - INTERVAL '1 day')::date
`;

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin1109@test.local'),
    ('${COACH}', 'coach1109@test.local'),
    ('${APOYO}', 'apoyo1109@test.local'),
    ('${ALU_PAGADO}', 'pagado1109@test.local'),
    ('${ALU_PENDIENTE}', 'pendiente1109@test.local'),
    ('${ALU_VENCIDA}', 'vencida1109@test.local'),
    ('${ALU_SIN_PLAN}', 'sinplan1109@test.local');

  INSERT INTO public.perfiles (
    id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id, apoyo_acceso_financiero, estado_membresia
  ) VALUES
    ('${ADMIN}', 'admin1109@test.local', 'Admin 1109', 'ADMIN', NULL, NULL, false, 'ACTIVA'),
    ('${COACH}', 'coach1109@test.local', 'Coach 1109', 'ENTRENADOR', NULL, NULL, false, 'ACTIVA'),
    ('${APOYO}', 'apoyo1109@test.local', 'Apoyo 1109', 'ENTRENADOR', NULL, NULL, false, 'ACTIVA'),
    ('${ALU_PAGADO}', 'pagado1109@test.local', 'Alumno Pagado', 'ALUMNO', '${COACH}', '${APOYO}', false, 'ACTIVA'),
    ('${ALU_PENDIENTE}', 'pendiente1109@test.local', 'Alumno Pendiente', 'ALUMNO', '${COACH}', '${APOYO}', false, 'ACTIVA'),
    ('${ALU_VENCIDA}', 'vencida1109@test.local', 'Alumno Vencida', 'ALUMNO', '${COACH}', NULL, false, 'ACTIVA'),
    ('${ALU_SIN_PLAN}', 'sinplan1109@test.local', 'Alumno Sin Plan', 'ALUMNO', '${COACH}', NULL, false, 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET
    rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    profesor_apoyo_id = EXCLUDED.profesor_apoyo_id,
    apoyo_acceso_financiero = EXCLUDED.apoyo_acceso_financiero,
    estado_membresia = EXCLUDED.estado_membresia;

  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado) VALUES
    ('${C_PAGADO}', '${ALU_PAGADO}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 20, ${HOY_AR} + 25, NULL, 'FUNCIONAL', 30000),
    ('${C_PENDIENTE}', '${ALU_PENDIENTE}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 2, ${HOY_AR} + 25, NULL, 'FUNCIONAL', 30000),
    ('${C_VENCIDA}', '${ALU_VENCIDA}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 20, ${HOY_AR} + 25, NULL, 'FUNCIONAL', 30000);

  INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
    ('${C_PAGADO}', '${ALU_PAGADO}', date_trunc('month', ${HOY_AR} - 1)::date, 30000, ${HOY_AR} - 1, 'PAGADO'),
    -- Cuota inicial aún no vencida (vence en 3 días)
    ('${C_PENDIENTE}', '${ALU_PENDIENTE}', date_trunc('month', ${HOY_AR} + 3)::date, 30000, ${HOY_AR} + 3, 'PENDIENTE'),
    -- Cuota que venció ayer (el caso del 03/12 visto el 04/12)
    ('${C_VENCIDA}', '${ALU_VENCIDA}', date_trunc('month', ${HOY_AR} - 1)::date, 30000, ${HOY_AR} - 1, 'PENDIENTE');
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
  expect(r.rows).toHaveLength(1);
  return r.rows[0]!;
}

describe("GOZS-1109 B-1: obtener_kpis_negocio.alumnos_al_dia con Pagado / Pendiente / Vencida / Sin plan (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: aplicar de nuevo la migración nueva no falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
  }, 120_000);

  it("la migración es append-only y la más reciente", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(NEW_MIGRATION);
    expect(archivos[archivos.length - 1]).toBe(NEW_MIGRATION);
  });

  it("v_estado_alumno (directorio) clasifica los 4 casos y solo Pagado está al día", async () => {
    const r = await como<{ alumno_id: string; estado: string; al_dia: boolean }>(
      "authenticated",
      ADMIN,
      `SELECT alumno_id, estado, al_dia FROM public.v_estado_alumno WHERE alumno_id = ANY($1::uuid[])`,
      [[ALU_PAGADO, ALU_PENDIENTE, ALU_VENCIDA, ALU_SIN_PLAN]],
    );
    const porId = Object.fromEntries(r.rows.map((f) => [f.alumno_id, f]));
    expect(porId[ALU_PAGADO]).toMatchObject({ estado: "AL_DIA", al_dia: true });
    expect(porId[ALU_PENDIENTE]).toMatchObject({ estado: "PENDIENTE", al_dia: false });
    expect(porId[ALU_VENCIDA]).toMatchObject({ estado: "VENCIDA", al_dia: false });
    expect(porId[ALU_SIN_PLAN]).toMatchObject({ estado: "SIN_CONTRATACION", al_dia: false });
  });

  it("ADMIN: alumnos_al_dia = 1 (no cuenta Sin plan, Pendiente ni Vencida) en ambos rangos", async () => {
    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const k = await kpis(ADMIN, rango);
      expect(Number(k.activos_fin)).toBe(4);
      expect(Number(k.alumnos_al_dia)).toBe(1);
      expect(Number(k.alumnos_morosos)).toBe(1);
      expect(Number(k.cobranza_vencida_monto)).toBe(30000);
    }
  });

  it("alumnos_al_dia coincide con la cantidad al_dia de v_estado_alumno", async () => {
    const r = await como<{ n: number }>(
      "authenticated",
      ADMIN,
      `SELECT count(*)::int AS n FROM public.v_estado_alumno WHERE al_dia AND alumno_id = ANY($1::uuid[])`,
      [[ALU_PAGADO, ALU_PENDIENTE, ALU_VENCIDA, ALU_SIN_PLAN]],
    );
    const k = await kpis(ADMIN, RANGO_HASTA_HOY);
    expect(Number(k.alumnos_al_dia)).toBe(r.rows[0]!.n);
  });

  it("al pagar la cuota pendiente, alumnos_al_dia pasa a 2", async () => {
    await db.exec(`UPDATE public.cobros SET estado = 'PAGADO' WHERE contratacion_id = '${C_PENDIENTE}'`);
    try {
      const k = await kpis(ADMIN, RANGO_HASTA_HOY);
      expect(Number(k.alumnos_al_dia)).toBe(2);
    } finally {
      await db.exec(`UPDATE public.cobros SET estado = 'PENDIENTE' WHERE contratacion_id = '${C_PENDIENTE}'`);
    }
  });

  it("privacidad por rol: ENTRENADOR y apoyo ven el mismo conteo con montos NULL; ALUMNO y anon rechazados", async () => {
    for (const sub of [COACH, APOYO]) {
      const k = await kpis(sub, RANGO_HASTA_HOY);
      expect(Number(k.alumnos_al_dia)).toBe(1);
      expect(k.ingresos).toBeNull();
      expect(k.cobranza_vencida_monto).toBeNull();
    }

    await expect(
      como("authenticated", ALU_PAGADO, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/Solo un administrador o entrenador/);

    await expect(
      como("anon", null, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/permission denied/);
  });
});
