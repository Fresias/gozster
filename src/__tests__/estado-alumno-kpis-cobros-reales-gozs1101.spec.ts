import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1101: v_estado_alumno y obtener_kpis_negocio leen los cobros reales.
// Los `it` corren en orden sobre la misma base: alta de 2 alumnos con cobro
// PENDIENTE de $50.000 sin plan, consulta, pago de uno, nueva consulta.

const NEW_MIGRATION = "20261209120000_estado_alumno_y_kpis_con_cobros_reales.sql";

const ADMIN = "00000000-0000-0000-0000-0000000011ad";
const COACH = "00000000-0000-0000-0000-0000000011c0";
const APOYO = "00000000-0000-0000-0000-0000000011c1";
const ALU_1 = "00000000-0000-0000-0000-0000000011a1";
const ALU_2 = "00000000-0000-0000-0000-0000000011a2";
const SIN_CONTRATO = "00000000-0000-0000-0000-0000000011a3";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin1101@test.local'), ('${COACH}', 'coach1101@test.local'),
    ('${APOYO}', 'apoyo1101@test.local'), ('${ALU_1}', 'a1_1101@test.local'),
    ('${ALU_2}', 'a2_1101@test.local'), ('${SIN_CONTRATO}', 'a3_1101@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin1101@test.local', 'Admin', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'coach1101@test.local', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${APOYO}', 'apoyo1101@test.local', 'Apoyo', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_1}', 'a1_1101@test.local', 'Alumno Uno', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_2}', 'a2_1101@test.local', 'Alumno Dos', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${SIN_CONTRATO}', 'a3_1101@test.local', 'Sin Contrato', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;

  -- ALU_2 tiene entrenador de apoyo sin acceso financiero (default).
  UPDATE public.perfiles SET profesor_apoyo_id = '${APOYO}' WHERE id = '${ALU_2}';
`;

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const KPIS = `SELECT * FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY_AR})::date, ${HOY_AR})`;

type Rol = "anon" | "authenticated" | "service_role";
type FilaEstado = { alumno_id: string; estado: string; al_dia: boolean; cobros_vencidos: number };
type Kpis = {
  ingresos: string | null;
  cobranza_pendiente_monto: string | null;
  cobranza_esperada: string | null;
  cobranza_vencida_monto: string | null;
  cobranza_por_vencer_monto: string | null;
  cobranza_vencidas_cant: number;
  alumnos_morosos: number;
  alumnos_al_dia: number;
};

let db: PGlite;
const cobroPorAlumno = new Map<string, string>();

function como<T>(rol: Rol, sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql);
  });
}

async function estadoDe(sub: string | null, alumnoId: string, rol: Rol = "authenticated") {
  const r = await como<FilaEstado>(
    rol,
    sub,
    `SELECT alumno_id, estado, al_dia, cobros_vencidos FROM public.v_estado_alumno WHERE alumno_id = '${alumnoId}'`,
  );
  return r.rows[0];
}

async function kpisComo(sub: string) {
  const r = await como<Kpis>("authenticated", sub, KPIS);
  return r.rows[0]!;
}

async function altaPendienteSinPlan(alumnoId: string) {
  const r = await como<{ cobro_id: string; estado_cobro: string }>(
    "authenticated",
    ADMIN,
    `SELECT * FROM public.asignar_suscripcion_y_cobro(
       p_alumno_id => '${alumnoId}'::uuid,
       p_plan_id => NULL,
       p_actividad => 'FUNCIONAL',
       p_monto => 50000,
       p_pagado => false
     )`,
  );
  const fila = r.rows[0]!;
  expect(fila.estado_cobro).toBe("PENDIENTE");
  cobroPorAlumno.set(alumnoId, fila.cobro_id);
}

describe("GOZS-1101: v_estado_alumno y obtener_kpis_negocio con cobros reales (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: re-aplicar la migración no falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
    await altaPendienteSinPlan(ALU_1);
    await altaPendienteSinPlan(ALU_2);
  }, 120_000);

  it("las altas quedan sin plan, con cobro PENDIENTE que vence hoy", async () => {
    const r = await db.query<{ plan_membresia_id: string | null; estado: string; vence_hoy: boolean }>(
      `SELECT c.plan_membresia_id, cb.estado, cb.fecha_vencimiento = ${HOY_AR} AS vence_hoy
         FROM public.cobros cb JOIN public.contrataciones c ON c.id = cb.contratacion_id
        WHERE cb.alumno_id IN ('${ALU_1}', '${ALU_2}')`,
    );
    expect(r.rows).toHaveLength(2);
    for (const f of r.rows) expect(f).toEqual({ plan_membresia_id: null, estado: "PENDIENTE", vence_hoy: true });
  });

  it("GIVEN alta hoy con cobro PENDIENTE de $50.000 sin plan WHEN se consulta v_estado_alumno THEN estado = 'PENDIENTE' y al_dia = false", async () => {
    expect(await estadoDe(ADMIN, ALU_1)).toMatchObject({ estado: "PENDIENTE", al_dia: false, cobros_vencidos: 0 });
    expect(await estadoDe(COACH, ALU_1)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
  });

  it("GIVEN alumno sin contrataciones WHEN se consulta v_estado_alumno THEN estado = 'SIN_CONTRATACION' y al_dia = false", async () => {
    expect(await estadoDe(ADMIN, SIN_CONTRATO)).toMatchObject({ estado: "SIN_CONTRATACION", al_dia: false });
  });

  it("GIVEN 2 cobros PENDIENTE de $50.000 sin plan WHEN ADMIN consulta obtener_kpis_negocio THEN $100.000 por vencer y nadie moroso", async () => {
    const k = await kpisComo(ADMIN);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(100000);
    expect(Number(k.cobranza_vencida_monto)).toBe(0);
    expect(Number(k.cobranza_pendiente_monto)).toBe(100000);
    expect(Number(k.ingresos)).toBe(0);
    expect(Number(k.cobranza_esperada)).toBe(100000);
    expect(Number(k.alumnos_morosos)).toBe(0);
    expect(Number(k.cobranza_vencidas_cant)).toBe(0);
  });

  it("ENTRENADOR sigue recibiendo NULL en los montos", async () => {
    const k = await kpisComo(COACH);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect(k.cobranza_esperada).toBeNull();
    expect(k.cobranza_vencida_monto).toBeNull();
    expect(k.cobranza_por_vencer_monto).toBeNull();
    expect(Number(k.alumnos_morosos)).toBe(0);
  });

  it("entrenador de apoyo sin permiso financiero no ve la fila en v_estado_alumno; el titular sí", async () => {
    expect(await estadoDe(APOYO, ALU_2)).toBeUndefined();
    expect(await estadoDe(COACH, ALU_2)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
  });

  it("GIVEN el alumno paga con registrar_pago WHEN se consulta v_estado_alumno THEN estado = 'AL_DIA' y al_dia = true", async () => {
    await como("authenticated", ADMIN, `SELECT * FROM public.registrar_pago('${cobroPorAlumno.get(ALU_1)}'::uuid, 50000, 'EFECTIVO', NULL)`);
    expect(await estadoDe(ADMIN, ALU_1)).toMatchObject({ estado: "AL_DIA", al_dia: true, cobros_vencidos: 0 });
    // El otro alumno sigue pendiente.
    expect(await estadoDe(ADMIN, ALU_2)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
  });

  it("GIVEN 1 de los 2 cobros pagado WHEN ADMIN consulta obtener_kpis_negocio THEN $50.000 cobrado y $50.000 por vencer", async () => {
    const k = await kpisComo(ADMIN);
    expect(Number(k.ingresos)).toBe(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
    expect(Number(k.cobranza_pendiente_monto)).toBe(50000);
    expect(Number(k.cobranza_esperada)).toBe(100000);
  });

  it("un cobro vencido sin plan suma a cobranza vencida y marca al alumno moroso en KPIs y VENCIDA en la vista", async () => {
    await db.exec(
      `UPDATE public.cobros SET fecha_vencimiento = ${HOY_AR} - 3 WHERE id = '${cobroPorAlumno.get(ALU_2)}'`,
    );
    const k = await kpisComo(ADMIN);
    expect(Number(k.cobranza_vencida_monto)).toBe(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(0);
    expect(Number(k.cobranza_vencidas_cant)).toBe(1);
    expect(Number(k.alumnos_morosos)).toBe(1);
    expect(await estadoDe(ADMIN, ALU_2)).toMatchObject({ estado: "VENCIDA", al_dia: false, cobros_vencidos: 1 });
  });
});
