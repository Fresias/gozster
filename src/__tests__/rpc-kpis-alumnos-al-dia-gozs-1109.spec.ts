import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1109 (B-1): obtener_kpis_negocio.alumnos_al_dia no cuenta al alumno "Sin plan".
// Coach Studio con 4 alumnos (Pagado, Pendiente, Vencida, Sin plan): el RPC y
// v_estado_alumno.al_dia (Inicio, directorio) deben coincidir en 1.

const NEW_MIGRATION = "20261209100000_kpis_negocio_alumnos_al_dia_sin_plan.sql";

const ADMIN = "00000000-0000-0000-0000-000000110901";
const COACH = "00000000-0000-0000-0000-000000110902";
const ALU_PAGADO = "00000000-0000-0000-0000-000000110911";
const ALU_PENDIENTE = "00000000-0000-0000-0000-000000110912";
const ALU_VENCIDA = "00000000-0000-0000-0000-000000110913";
const ALU_SIN_PLAN = "00000000-0000-0000-0000-000000110914";
const C_VENCIDA = "10000000-0000-0000-0000-000000110913";

type Rol = "anon" | "authenticated" | "service_role";

type KpisRow = {
  ingresos: string | null;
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
    ('${ALU_PAGADO}', 'pagado1109@test.local'),
    ('${ALU_PENDIENTE}', 'pendiente1109@test.local'),
    ('${ALU_VENCIDA}', 'vencida1109@test.local'),
    ('${ALU_SIN_PLAN}', 'sinplan1109@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin1109@test.local', 'Admin 1109', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'coach1109@test.local', 'Coach 1109', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_PAGADO}', 'pagado1109@test.local', 'Alumno Pagado', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_PENDIENTE}', 'pendiente1109@test.local', 'Alumno Pendiente', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_VENCIDA}', 'vencida1109@test.local', 'Alumno Vencida', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_SIN_PLAN}', 'sinplan1109@test.local', 'Alumno Sin Plan', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET
    rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;

  -- Vencida: cuota PENDIENTE que venció ayer (03/12 si hoy es 04/12).
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado)
  VALUES ('${C_VENCIDA}', '${ALU_VENCIDA}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 31, ${HOY_AR} + 29, NULL, 'FUNCIONAL', 40000);
  INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
  VALUES ('${C_VENCIDA}', '${ALU_VENCIDA}', date_trunc('month', ${HOY_AR} - 1)::date, 40000, ${HOY_AR} - 1, 'PENDIENTE');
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

function alta(alumnoId: string, pagado: boolean) {
  return como(
    "authenticated",
    COACH,
    `SELECT cobro_id FROM public.asignar_suscripcion_y_cobro(
      p_alumno_id => $1::uuid,
      p_plan_id => NULL,
      p_actividad => 'FUNCIONAL',
      p_monto => 50000,
      p_pagado => $2::boolean
    )`,
    [alumnoId, pagado],
  );
}

async function kpis(sub: string, rango: string) {
  const r = await como<KpisRow>("authenticated", sub, `SELECT * FROM public.obtener_kpis_negocio(${rango})`);
  return r.rows[0]!;
}

describe("GOZS-1109 B-1: obtener_kpis_negocio.alumnos_al_dia (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: re-aplicar la migración nueva no falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
    await alta(ALU_PAGADO, true);
    await alta(ALU_PENDIENTE, false);
  }, 120_000);

  it("la migración es nueva, append-only y la última del directorio", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(NEW_MIGRATION);
    expect(NEW_MIGRATION > "20261204020000_v_estado_alumno_pendiente_y_kpis_cobros.sql").toBe(true);
  });

  it("v_estado_alumno clasifica los 4 casos: Pagado al día; Pendiente, Vencida y Sin plan no", async () => {
    const r = await como<{ alumno_id: string; estado: string; al_dia: boolean }>(
      "authenticated",
      COACH,
      `SELECT alumno_id, estado, al_dia FROM public.v_estado_alumno ORDER BY alumno_id`,
    );
    expect(r.rows).toEqual([
      { alumno_id: ALU_PAGADO, estado: "AL_DIA", al_dia: true },
      { alumno_id: ALU_PENDIENTE, estado: "PENDIENTE", al_dia: false },
      { alumno_id: ALU_VENCIDA, estado: "VENCIDA", al_dia: false },
      { alumno_id: ALU_SIN_PLAN, estado: "SIN_CONTRATACION", al_dia: false },
    ]);
  });

  it("GIVEN Pagado, Pendiente, Vencida y Sin plan WHEN ADMIN consulta el RPC THEN alumnos_al_dia = 1 (no cuenta al Sin plan)", async () => {
    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const k = await kpis(ADMIN, rango);
      expect(Number(k.activos_fin)).toBe(4);
      expect(Number(k.alumnos_al_dia)).toBe(1);
      expect(Number(k.alumnos_morosos)).toBe(1);
    }
  });

  it("ENTRENADOR recibe el mismo alumnos_al_dia y montos NULL (privacidad por rol intacta)", async () => {
    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const k = await kpis(COACH, rango);
      expect(k.ingresos).toBeNull();
      expect(Number(k.alumnos_al_dia)).toBe(1);
    }
  });

  it("alumnos_al_dia del RPC coincide con la cantidad de al_dia de v_estado_alumno", async () => {
    const vista = await como<{ n: number }>(
      "authenticated",
      COACH,
      `SELECT count(*)::int AS n FROM public.v_estado_alumno WHERE al_dia`,
    );
    const k = await kpis(COACH, RANGO_HASTA_HOY);
    expect(Number(k.alumnos_al_dia)).toBe(vista.rows[0]!.n);
  });

  it("ALUMNO y anon siguen sin poder ejecutar el RPC", async () => {
    await expect(
      como("authenticated", ALU_PAGADO, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/Solo un administrador o entrenador/);
    await expect(
      como("anon", null, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/permission denied/);
  });
});
