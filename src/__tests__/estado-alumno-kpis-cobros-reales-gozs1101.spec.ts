import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1101: v_estado_alumno (B-N2) y obtener_kpis_negocio (B-N1) leen los cobros
// reales, incluidas las contrataciones con arancel pactado sin plan.

const NEW_MIGRATION = "20261209120000_estado_alumno_y_kpis_con_cobros_reales.sql";

const ADMIN = "00000000-0000-0000-0000-0000001101ad";
const COACH = "00000000-0000-0000-0000-0000001101c1";
const APOYO = "00000000-0000-0000-0000-0000001101c2";
const ALU_1 = "00000000-0000-0000-0000-0000001101a1";
const ALU_2 = "00000000-0000-0000-0000-0000001101a2";
const ALU_SIN = "00000000-0000-0000-0000-0000001101a3";
const ALU_DEUDA = "00000000-0000-0000-0000-0000001101a4";

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const C_DEUDA = "11010000-0000-4000-8000-000000000001";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin@t1101'), ('${COACH}', 'coach@t1101'), ('${APOYO}', 'apoyo@t1101'),
    ('${ALU_1}', 'a1@t1101'), ('${ALU_2}', 'a2@t1101'), ('${ALU_SIN}', 'a3@t1101');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin@t1101', 'Admin', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'coach@t1101', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${APOYO}', 'apoyo@t1101', 'Apoyo', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_1}', 'a1@t1101', 'Alumno Uno', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_2}', 'a2@t1101', 'Alumno Dos', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_SIN}', 'a3@t1101', 'Sin Contratacion', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;

  -- Apoyo sin permiso financiero sobre ALU_1 (default apoyo_acceso_financiero = false)
  UPDATE public.perfiles SET profesor_apoyo_id = '${APOYO}' WHERE id = '${ALU_1}';
`;

type Rol = "authenticated" | "service_role";
type FilaEstado = { alumno_id: string; estado: string; al_dia: boolean; cobros_vencidos: number };
type Kpis = {
  ingresos: string | null;
  cobranza_pendiente_monto: string | null;
  cobranza_vencida_monto: string | null;
  cobranza_por_vencer_monto: string | null;
  cobranza_vencidas_cant: number;
  alumnos_al_dia: number;
  alumnos_morosos: number;
};

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql);
  });
}

const altaPendiente = (alumnoId: string) => `
  SELECT cobro_id FROM public.asignar_suscripcion_y_cobro(
    p_alumno_id => '${alumnoId}'::uuid,
    p_plan_id => NULL,
    p_actividad => 'FUNCIONAL',
    p_monto => 50000,
    p_pagado => false,
    p_medio_pago => 'TRANSFERENCIA'
  )`;

async function estadoDe(alumnoId: string, rol: Rol = "service_role", sub: string | null = null) {
  const r = await como<FilaEstado>(rol, sub, `SELECT * FROM public.v_estado_alumno WHERE alumno_id = '${alumnoId}'`);
  return r.rows;
}

// Mes en curso (como el tablero) y período que termina hoy.
const KPIS_MES = `SELECT * FROM public.obtener_kpis_negocio(
  date_trunc('month', ${HOY_AR})::date,
  (date_trunc('month', ${HOY_AR}) + interval '1 month - 1 day')::date)`;
const KPIS_HOY = `SELECT * FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY_AR})::date, ${HOY_AR})`;

async function kpis(sub: string, sql = KPIS_MES) {
  const r = await como<Kpis>("authenticated", sub, sql);
  return r.rows[0]!;
}

let cobroAlu1: string;

describe("GOZS-1101: estado del alumno y KPIs con cobros reales", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: re-aplicar la migración no falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
    const r1 = await como<{ cobro_id: string }>("authenticated", COACH, altaPendiente(ALU_1));
    cobroAlu1 = r1.rows[0]!.cobro_id;
    await como("authenticated", COACH, altaPendiente(ALU_2));
  }, 120_000);

  it("GIVEN alta hoy con cobro PENDIENTE de $50.000 sin plan WHEN se consulta v_estado_alumno THEN estado PENDIENTE y al_dia false", async () => {
    const cobro = await db.query<{ estado: string; vence_hoy: boolean; plan: string | null }>(
      `SELECT cb.estado, cb.fecha_vencimiento = ${HOY_AR} AS vence_hoy, c.plan_membresia_id AS plan
       FROM public.cobros cb JOIN public.contrataciones c ON c.id = cb.contratacion_id WHERE cb.id = $1`,
      [cobroAlu1],
    );
    expect(cobro.rows[0]).toEqual({ estado: "PENDIENTE", vence_hoy: true, plan: null });

    expect(await estadoDe(ALU_1)).toMatchObject([{ estado: "PENDIENTE", al_dia: false, cobros_vencidos: 0 }]);
  });

  it("GIVEN alumno sin contrataciones THEN SIN_CONTRATACION y al_dia false", async () => {
    expect(await estadoDe(ALU_SIN)).toMatchObject([{ estado: "SIN_CONTRATACION", al_dia: false }]);
  });

  it("GIVEN apoyo sin permiso financiero THEN no ve la fila del alumno; el titular sí", async () => {
    expect(await estadoDe(ALU_1, "authenticated", APOYO)).toHaveLength(0);
    expect(await estadoDe(ALU_1, "authenticated", COACH)).toHaveLength(1);
  });

  it("GIVEN 2 altas PENDIENTE de $50.000 sin plan WHEN ADMIN consulta KPIs THEN $100.000 por vencer y nadie al día", async () => {
    for (const sql of [KPIS_MES, KPIS_HOY]) {
      const k = await kpis(ADMIN, sql);
      expect(Number(k.cobranza_por_vencer_monto)).toBe(100000);
      expect(Number(k.cobranza_vencida_monto)).toBe(0);
      expect(Number(k.cobranza_pendiente_monto)).toBe(100000);
      expect(Number(k.ingresos)).toBe(0);
      expect(Number(k.alumnos_morosos)).toBe(0);
      // ALU_SIN no tiene deuda; ALU_1 y ALU_2 tienen la cuota inicial pendiente.
      expect(Number(k.alumnos_al_dia)).toBe(1);
    }
  });

  it("GIVEN rol ENTRENADOR THEN los montos siguen en NULL", async () => {
    const k = await kpis(COACH);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect(k.cobranza_vencida_monto).toBeNull();
    expect(k.cobranza_por_vencer_monto).toBeNull();
    expect(Number(k.alumnos_al_dia)).toBe(1);
  });

  it("GIVEN registrar_pago del primer alumno THEN v_estado_alumno AL_DIA y KPIs $50.000 cobrado / $50.000 por vencer", async () => {
    await como("authenticated", COACH, `SELECT public.registrar_pago('${cobroAlu1}'::uuid, 50000, 'EFECTIVO', NULL)`);

    expect(await estadoDe(ALU_1)).toMatchObject([{ estado: "AL_DIA", al_dia: true }]);
    expect(await estadoDe(ALU_2)).toMatchObject([{ estado: "PENDIENTE", al_dia: false }]);

    const k = await kpis(ADMIN);
    expect(Number(k.ingresos)).toBe(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
    expect(Number(k.cobranza_vencida_monto)).toBe(0);
    expect(Number(k.alumnos_al_dia)).toBe(2);
  });

  it("GIVEN un cobro impago vencido de una contratación sin plan THEN VENCIDA en la vista y monto/moroso en los KPIs", async () => {
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${ALU_DEUDA}', 'a4@t1101');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
        VALUES ('${ALU_DEUDA}', 'a4@t1101', 'Con Deuda', 'ALUMNO', '${COACH}', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.contrataciones (id, alumno_id, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado)
        VALUES ('${C_DEUDA}', '${ALU_DEUDA}', 1, ${HOY_AR} - 40, ${HOY_AR} + 20, 'VIGENTE', 30000);
      INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
        VALUES ('${C_DEUDA}', '${ALU_DEUDA}', date_trunc('month', ${HOY_AR} - 40)::date, 30000, ${HOY_AR} - 10, 'PENDIENTE');
    `);

    expect(await estadoDe(ALU_DEUDA)).toMatchObject([{ estado: "VENCIDA", al_dia: false, cobros_vencidos: 1 }]);

    const k = await kpis(ADMIN);
    expect(Number(k.cobranza_vencida_monto)).toBe(30000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
    expect(Number(k.cobranza_vencidas_cant)).toBe(1);
    expect(Number(k.alumnos_morosos)).toBe(1);
  });
});
