import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1101: un cobro PENDIENTE (aún no vencido) cuenta en v_estado_alumno y
// obtener_kpis_negocio usa los montos reales de public.cobros, incluidas las
// altas sin plan (plan_membresia_id IS NULL).

const NEW_MIGRATION = "20261209230000_estado_alumno_y_kpis_cobros_pendientes.sql";

const ADMIN = "00000000-0000-0000-0000-0000000110ad";
const COACH = "00000000-0000-0000-0000-0000000110c1";
const APOYO = "00000000-0000-0000-0000-0000000110c2";
const ALU_1 = "00000000-0000-0000-0000-0000000110a1";
const ALU_2 = "00000000-0000-0000-0000-0000000110a2";
const ALU_SIN = "00000000-0000-0000-0000-0000000110a3";

type Rol = "anon" | "authenticated" | "service_role";
type Fila = { alumno_id: string; estado: string; al_dia: boolean; cobros_vencidos: number };
type Kpis = {
  ingresos: string | null;
  cobranza_pendiente_monto: string | null;
  cobranza_vencida_monto: string | null;
  cobranza_por_vencer_monto: string | null;
  cobranza_vencidas_cant: number;
  alumnos_morosos: number;
};

const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const KPIS = `SELECT * FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY})::date, ${HOY})`;

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin1101@test.local'), ('${COACH}', 'coach1101@test.local'),
    ('${APOYO}', 'apoyo1101@test.local'), ('${ALU_1}', 'a1101@test.local'),
    ('${ALU_2}', 'b1101@test.local'), ('${ALU_SIN}', 'c1101@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin1101@test.local', 'Admin', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'coach1101@test.local', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${APOYO}', 'apoyo1101@test.local', 'Apoyo', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_1}', 'a1101@test.local', 'Alumno Uno', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_2}', 'b1101@test.local', 'Alumno Dos', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_SIN}', 'c1101@test.local', 'Sin Contratacion', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;

  -- Apoyo sin acceso financiero (default false) sobre ALU_1.
  UPDATE public.perfiles SET profesor_apoyo_id = '${APOYO}' WHERE id = '${ALU_1}';

  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ('${ALU_1}', 'FUNCIONAL', NULL, true),
    ('${ALU_2}', 'FUNCIONAL', NULL, true);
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

const alta = (alumnoId: string) => `
  SELECT cobro_id, estado_cobro FROM public.asignar_suscripcion_y_cobro(
    p_alumno_id => '${alumnoId}'::uuid,
    p_plan_id => NULL,
    p_actividad => NULL,
    p_monto => 50000,
    p_pagado => false,
    p_medio_pago => 'TRANSFERENCIA',
    p_es_adicional => false
  )`;

async function estadoDe(alumnoId: string, rol: Rol = "service_role", sub: string | null = null) {
  const r = await como<Fila>(rol, sub, `SELECT * FROM public.v_estado_alumno WHERE alumno_id = $1`, [alumnoId]);
  return r.rows[0];
}

async function kpis(sub: string) {
  const r = await como<Kpis>("authenticated", sub, KPIS);
  return r.rows[0]!;
}

describe("GOZS-1101: v_estado_alumno y obtener_kpis_negocio con cobros pendientes", () => {
  let cobroAlu1: string;

  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: re-aplicar la migración no falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
    const r1 = await como<{ cobro_id: string; estado_cobro: string }>("authenticated", COACH, alta(ALU_1));
    const r2 = await como<{ cobro_id: string; estado_cobro: string }>("authenticated", COACH, alta(ALU_2));
    expect(r1.rows[0]!.estado_cobro).toBe("PENDIENTE");
    expect(r2.rows[0]!.estado_cobro).toBe("PENDIENTE");
    cobroAlu1 = r1.rows[0]!.cobro_id;
  }, 120_000);

  it("las altas sin plan quedan con plan_membresia_id NULL", async () => {
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.contrataciones WHERE alumno_id IN ($1, $2) AND plan_membresia_id IS NULL`,
      [ALU_1, ALU_2],
    );
    expect(r.rows[0]!.n).toBe(2);
  });

  it("GIVEN alta de hoy con cobro PENDIENTE de $50.000 WHEN se consulta v_estado_alumno THEN estado PENDIENTE y al_dia false", async () => {
    expect(await estadoDe(ALU_1)).toMatchObject({ estado: "PENDIENTE", al_dia: false, cobros_vencidos: 0 });
    expect(await estadoDe(ALU_2)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
  });

  it("alumno sin contrataciones → SIN_CONTRATACION, al_dia false", async () => {
    expect(await estadoDe(ALU_SIN)).toMatchObject({ estado: "SIN_CONTRATACION", al_dia: false });
  });

  it("GIVEN 2 cobros PENDIENTE de $50.000 sin plan WHEN ADMIN consulta los KPIs THEN $100.000 por vencer", async () => {
    const k = await kpis(ADMIN);
    expect(Number(k.cobranza_por_vencer_monto)).toBeGreaterThanOrEqual(100000);
    expect(Number(k.cobranza_vencida_monto)).toBe(0);
    expect(Number(k.cobranza_pendiente_monto)).toBe(100000);
    expect(Number(k.cobranza_vencidas_cant)).toBe(0);
    expect(Number(k.alumnos_morosos)).toBe(0);
  });

  it("privacidad: ENTRENADOR recibe montos NULL y el apoyo sin permiso financiero no ve la fila", async () => {
    const k = await kpis(COACH);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect(k.cobranza_vencida_monto).toBeNull();
    expect(k.cobranza_por_vencer_monto).toBeNull();

    expect(await estadoDe(ALU_1, "authenticated", APOYO)).toBeUndefined();
    expect(await estadoDe(ALU_1, "authenticated", COACH)).toMatchObject({ estado: "PENDIENTE" });
  });

  it("anon no puede leer la vista ni ejecutar la RPC", async () => {
    await expect(como("anon", null, `SELECT 1 FROM public.v_estado_alumno`)).rejects.toThrow(/permission denied/);
    await expect(como("anon", null, KPIS)).rejects.toThrow(/permission denied/);
  });

  it("GIVEN se cobra 1 de los 2 WHEN se consulta THEN el alumno pasa a AL_DIA y los KPIs reflejan $50.000 cobrado / $50.000 por vencer", async () => {
    await como("authenticated", COACH, `SELECT public.registrar_pago($1, 50000, 'EFECTIVO', NULL)`, [cobroAlu1]);

    expect(await estadoDe(ALU_1)).toMatchObject({ estado: "AL_DIA", al_dia: true });
    expect(await estadoDe(ALU_2)).toMatchObject({ estado: "PENDIENTE", al_dia: false });

    const k = await kpis(ADMIN);
    expect(Number(k.ingresos)).toBeGreaterThanOrEqual(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBeGreaterThanOrEqual(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
  });

  it("un cobro impago vencido marca VENCIDA y cuenta como moroso con su monto real", async () => {
    await db.exec(`UPDATE public.cobros SET fecha_vencimiento = ${HOY} - 3 WHERE alumno_id = '${ALU_2}'`);

    expect(await estadoDe(ALU_2)).toMatchObject({ estado: "VENCIDA", al_dia: false, cobros_vencidos: 1 });

    const k = await kpis(ADMIN);
    expect(Number(k.cobranza_vencida_monto)).toBe(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(0);
    expect(Number(k.cobranza_vencidas_cant)).toBe(1);
    expect(Number(k.alumnos_morosos)).toBe(1);
  });
});
