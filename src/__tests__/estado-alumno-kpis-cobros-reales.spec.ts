import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1101: v_estado_alumno (B-N2) y obtener_kpis_negocio (B-N1) leen los cobros
// reales, incluidas las contrataciones sin plan (precio_pactado). PGlite con roles simulados.

const MIGRACION = "20261205090000_estado_alumno_y_kpis_con_cobros_reales.sql";

const ADMIN = "00000000-0000-0000-0000-0000000110ad";
const COACH = "00000000-0000-0000-0000-0000000110c0";
const APOYO = "00000000-0000-0000-0000-0000000110a0";
const ALTA_1 = "00000000-0000-0000-0000-000000011001";
const ALTA_2 = "00000000-0000-0000-0000-000000011002";
const SIN_CONTRATO = "00000000-0000-0000-0000-000000011003";

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const KPIS = `SELECT * FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY_AR})::date, ${HOY_AR})`;

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'adm1101@t'), ('${COACH}', 'c1101@t'), ('${APOYO}', 'ap1101@t'),
    ('${ALTA_1}', 'a1@t'), ('${ALTA_2}', 'a2@t'), ('${SIN_CONTRATO}', 'a3@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'adm1101@t', 'Admin', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'c1101@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${APOYO}', 'ap1101@t', 'Apoyo', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALTA_1}', 'a1@t', 'Alta Uno', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALTA_2}', 'a2@t', 'Alta Dos', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${SIN_CONTRATO}', 'a3@t', 'Sin Contrato', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;
  UPDATE public.perfiles SET profesor_apoyo_id = '${APOYO}', apoyo_acceso_financiero = false WHERE id = '${ALTA_1}';
`;

type Estado = { alumno_id: string; estado: string; al_dia: boolean };
type Kpis = {
  ingresos: string | null;
  cobranza_pendiente_monto: string | null;
  cobranza_vencida_monto: string | null;
  cobranza_por_vencer_monto: string | null;
  cobranza_esperada: string | null;
  alumnos_al_dia: number;
  alumnos_morosos: number;
};

let db: PGlite;
const cobros = new Map<string, string>();

function como<T>(sub: string | null, sql: string, params: unknown[] = []) {
  const rol = sub ? "authenticated" : "service_role";
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function estadoDe(alumno: string, sub: string | null = null) {
  const r = await como<Estado>(sub, `SELECT alumno_id, estado, al_dia FROM public.v_estado_alumno WHERE alumno_id = $1`, [alumno]);
  return r.rows[0];
}

async function altaPendiente(alumno: string) {
  const r = await como<{ cobro_id: string; estado_cobro: string }>(
    ADMIN,
    `SELECT * FROM public.asignar_suscripcion_y_cobro(
       p_alumno_id := $1, p_plan_id := NULL, p_actividad := 'FUNCIONAL', p_monto := 50000, p_pagado := false)`,
    [alumno],
  );
  expect(r.rows[0]!.estado_cobro).toBe("PENDIENTE");
  cobros.set(alumno, r.rows[0]!.cobro_id);
}

async function kpis(sub: string) {
  const r = await como<Kpis>(sub, KPIS);
  expect(r.rows).toHaveLength(1);
  return r.rows[0]!;
}

describe("GOZS-1101: v_estado_alumno y obtener_kpis_negocio con cobros reales (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 120_000);

  it("la migración existe y ninguna anterior la pisa (append-only)", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(MIGRACION);
    expect(archivos[archivos.length - 1]! >= MIGRACION).toBe(true);
  });

  it("GIVEN un alumno sin contrataciones WHEN se consulta la vista THEN SIN_CONTRATACION y al_dia = false", async () => {
    expect(await estadoDe(SIN_CONTRATO)).toMatchObject({ estado: "SIN_CONTRATACION", al_dia: false });
  });

  it("GIVEN 2 altas hoy con cobro PENDIENTE de $50.000 sin plan WHEN se consulta la vista THEN PENDIENTE y al_dia = false", async () => {
    await altaPendiente(ALTA_1);
    await altaPendiente(ALTA_2);

    const sinPlan = await como<{ n: number }>(
      null,
      `SELECT count(*)::int AS n FROM public.contrataciones WHERE alumno_id IN ($1, $2) AND plan_membresia_id IS NULL`,
      [ALTA_1, ALTA_2],
    );
    expect(sinPlan.rows[0]!.n).toBe(2);

    expect(await estadoDe(ALTA_1)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
    expect(await estadoDe(ALTA_2)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
    // El coach titular ve lo mismo (security_invoker + RLS).
    expect(await estadoDe(ALTA_1, COACH)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
  });

  it("WHEN un ADMIN consulta los KPIs antes de cobrar THEN $100.000 por vencer y nadie moroso", async () => {
    const k = await kpis(ADMIN);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(100000);
    expect(Number(k.cobranza_vencida_monto)).toBe(0);
    expect(Number(k.cobranza_pendiente_monto)).toBe(100000);
    expect(Number(k.ingresos)).toBe(0);
    expect(Number(k.alumnos_morosos)).toBe(0);
    // 3 alumnos activos; los 2 con cobro pendiente no están al día (como en la vista).
    expect(Number(k.alumnos_al_dia)).toBe(1);
  });

  it("ENTRENADOR recibe NULL en montos y las mismas métricas operativas", async () => {
    const k = await kpis(COACH);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect(k.cobranza_vencida_monto).toBeNull();
    expect(k.cobranza_por_vencer_monto).toBeNull();
    expect(k.cobranza_esperada).toBeNull();
    expect(Number(k.alumnos_al_dia)).toBe(1);
    expect(Number(k.alumnos_morosos)).toBe(0);
  });

  it("el apoyo sin permiso financiero no ve la fila del alumno en v_estado_alumno", async () => {
    expect(await estadoDe(ALTA_1, APOYO)).toBeUndefined();
  });

  it("GIVEN el pago de 1 cobro con registrar_pago WHEN se consulta THEN AL_DIA en la vista y $50.000 cobrado / $50.000 por vencer", async () => {
    await como(ADMIN, `SELECT public.registrar_pago($1, 50000, 'EFECTIVO', NULL)`, [cobros.get(ALTA_1)]);

    expect(await estadoDe(ALTA_1)).toMatchObject({ estado: "AL_DIA", al_dia: true });
    expect(await estadoDe(ALTA_2)).toMatchObject({ estado: "PENDIENTE", al_dia: false });

    const k = await kpis(ADMIN);
    expect(Number(k.ingresos)).toBe(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
    expect(Number(k.cobranza_vencida_monto)).toBe(0);
    expect(Number(k.cobranza_esperada)).toBe(100000);
    expect(Number(k.alumnos_al_dia)).toBe(2);
  });

  it("un cobro PENDIENTE vencido cuenta como deuda vencida en la vista y en los KPIs", async () => {
    await db.query(`UPDATE public.cobros SET fecha_vencimiento = ${HOY_AR} - 3 WHERE id = $1`, [cobros.get(ALTA_2)]);

    expect(await estadoDe(ALTA_2)).toMatchObject({ estado: "VENCIDA", al_dia: false });

    const k = await kpis(ADMIN);
    expect(Number(k.cobranza_vencida_monto)).toBe(50000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(0);
    expect(Number(k.alumnos_morosos)).toBe(1);
    expect(Number(k.alumnos_al_dia)).toBe(2);
  });
});
