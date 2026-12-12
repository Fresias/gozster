import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1101 (Refs #837 · Dogfood Corrida #2 B-N1 + B-N2):
//   - B-N2: v_estado_alumno clasifica cobros PENDIENTE con vencimiento hoy o futuro como PENDIENTE (al_dia = false).
//   - B-N1: obtener_kpis_negocio incorpora cobros reales PENDIENTE/VENCIDO incluyendo plan_membresia_id IS NULL.

const NEW_MIGRATION = "20261204020000_v_estado_alumno_pendiente_y_kpis_cobros.sql";

const ADMIN = "00000000-0000-0000-0000-000000001101";
const COACH = "00000000-0000-0000-0000-000000001102";
const APOYO = "00000000-0000-0000-0000-000000001103";
const ALU_1 = "00000000-0000-0000-0000-000000001111";
const ALU_2 = "00000000-0000-0000-0000-000000001112";
const ALU_SIN_CONTRATO = "00000000-0000-0000-0000-000000001113";
const ALU_VENCIDO = "00000000-0000-0000-0000-000000001114";

type Rol = "anon" | "authenticated" | "service_role";

type FilaEstado = {
  alumno_id: string;
  estado: string;
  al_dia: boolean;
  cobros_vencidos: number;
  fecha_vencimiento: string | null;
};

type KpisRow = {
  ingresos: string | null;
  ingresos_6m: string[] | null;
  ingresos_periodo_anterior: string | null;
  cobranza_esperada: string | null;
  cobranza_pendiente_monto: string | null;
  cobranza_vencidas_cant: number;
  activos_fin: number;
  ingresos_presencial: string | null;
  ingresos_online: string | null;
  cobranza_vencida_monto: string | null;
  cobranza_por_vencer_monto: string | null;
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
    ('${ADMIN}', 'admin1101@test.local'),
    ('${COACH}', 'coach1101@test.local'),
    ('${APOYO}', 'apoyo1101@test.local'),
    ('${ALU_1}', 'alu1_1101@test.local'),
    ('${ALU_2}', 'alu2_1101@test.local'),
    ('${ALU_SIN_CONTRATO}', 'alusin_1101@test.local'),
    ('${ALU_VENCIDO}', 'aluvenc_1101@test.local');

  INSERT INTO public.perfiles (
    id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id, apoyo_acceso_financiero, estado_membresia
  ) VALUES
    ('${ADMIN}', 'admin1101@test.local', 'Admin 1101', 'ADMIN', NULL, NULL, false, 'ACTIVA'),
    ('${COACH}', 'coach1101@test.local', 'Coach 1101', 'ENTRENADOR', NULL, NULL, false, 'ACTIVA'),
    ('${APOYO}', 'apoyo1101@test.local', 'Apoyo 1101', 'ENTRENADOR', NULL, NULL, false, 'ACTIVA'),
    ('${ALU_1}', 'alu1_1101@test.local', 'Alumno Uno', 'ALUMNO', '${COACH}', '${APOYO}', false, 'ACTIVA'),
    ('${ALU_2}', 'alu2_1101@test.local', 'Alumno Dos', 'ALUMNO', '${COACH}', '${APOYO}', false, 'ACTIVA'),
    ('${ALU_SIN_CONTRATO}', 'alusin_1101@test.local', 'Alumno Sin Contrato', 'ALUMNO', '${COACH}', NULL, false, 'ACTIVA'),
    ('${ALU_VENCIDO}', 'aluvenc_1101@test.local', 'Alumno Vencido', 'ALUMNO', '${COACH}', NULL, false, 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET
    rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    profesor_apoyo_id = EXCLUDED.profesor_apoyo_id,
    apoyo_acceso_financiero = EXCLUDED.apoyo_acceso_financiero,
    estado_membresia = EXCLUDED.estado_membresia;
`;

let db: PGlite;
let cobroAlu1: string;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function estadoDe(rol: Rol, sub: string | null, alumnoId: string) {
  const r = await como<FilaEstado>(
    rol,
    sub,
    `SELECT alumno_id, estado, al_dia, cobros_vencidos, fecha_vencimiento::text
     FROM public.v_estado_alumno
     WHERE alumno_id = $1`,
    [alumnoId],
  );
  return r.rows[0] ?? null;
}

describe("GOZS-1101: v_estado_alumno con cobros PENDIENTE y obtener_kpis_negocio sin plan_membresia_id (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Verificar idempotencia de la migración nueva
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    // GOZS-1412 reescribió la vista y la RPC: se re-aplican sus migraciones para volver al contrato vigente.
    for (const m of ["20261213100000_entrenador_auxiliar_acceso_financiero.sql", "20261213110000_auxiliar_finanzas_alumnos_del_admin.sql"]) {
      await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf-8"));
    }
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero al titular (el apoyo queda sin permiso).
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE id IN ('${COACH}')`);

    // Alta hoy de ALU_1 y ALU_2 con arancel pactado $50.000 sin plantilla (plan_membresia_id = NULL) y p_pagado = false
    const alta1 = await como<{ cobro_id: string }>(
      "authenticated",
      COACH,
      `SELECT cobro_id::text FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => $1::uuid,
        p_plan_id => NULL,
        p_actividad => 'FUNCIONAL',
        p_monto => 50000,
        p_pagado => false
      )`,
      [ALU_1],
    );
    cobroAlu1 = alta1.rows[0]!.cobro_id;

    await como(
      "authenticated",
      COACH,
      `SELECT cobro_id FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => $1::uuid,
        p_plan_id => NULL,
        p_actividad => 'FUNCIONAL',
        p_monto => 50000,
        p_pagado => false
      )`,
      [ALU_2],
    );
  }, 120_000);

  it("la migración es append-only y posterior a 20261204010000", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(NEW_MIGRATION);
    expect(NEW_MIGRATION > "20261204010000_asignar_suscripcion_multiactividad_sin_plan.sql").toBe(true);
  });

  it("B-N2: alta hoy con cobro PENDIENTE ($50.000, plan_membresia_id NULL) devuelve estado PENDIENTE y al_dia = false", async () => {
    const fila = await estadoDe("authenticated", COACH, ALU_1);
    expect(fila).toMatchObject({
      alumno_id: ALU_1,
      estado: "PENDIENTE",
      al_dia: false,
      cobros_vencidos: 0,
    });
  });

  it("B-N2: alumno sin contrataciones devuelve estado SIN_CONTRATACION y al_dia = false", async () => {
    const fila = await estadoDe("authenticated", COACH, ALU_SIN_CONTRATO);
    expect(fila).toMatchObject({
      alumno_id: ALU_SIN_CONTRATO,
      estado: "SIN_CONTRATACION",
      al_dia: false,
      cobros_vencidos: 0,
      fecha_vencimiento: null,
    });
  });

  it("privacidad v_estado_alumno: entrenador_apoyo sin permiso financiero no ve filas", async () => {
    const apoyo = await como<FilaEstado>("authenticated", APOYO, `SELECT alumno_id FROM public.v_estado_alumno`);
    expect(apoyo.rows).toHaveLength(0);

    const admin = await estadoDe("authenticated", ADMIN, ALU_1);
    expect(admin?.estado).toBe("PENDIENTE");
  });

  it("B-N1: ADMIN con 2 cobros PENDIENTE de $50.000 (plan_membresia_id NULL) refleja $100.000 por vencer antes de cobrar", async () => {
    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const r = await como<KpisRow>("authenticated", ADMIN, `SELECT * FROM public.obtener_kpis_negocio(${rango})`);
      const k = r.rows[0]!;
      expect(Number(k.ingresos)).toBe(0);
      expect(Number(k.cobranza_por_vencer_monto)).toBe(100000);
      expect(Number(k.cobranza_vencida_monto)).toBe(0);
      expect(Number(k.cobranza_pendiente_monto)).toBe(100000);
      expect(Number(k.cobranza_esperada)).toBe(100000);
      expect(Number(k.cobranza_vencidas_cant)).toBe(0);
      expect(Number(k.alumnos_morosos)).toBe(0);
      // 4 alumnos activos (ALU_1, ALU_2 con cobro pendiente + ALU_SIN_CONTRATO + ALU_VENCIDO sin cobro aún) -> 2 no al día
      expect(Number(k.alumnos_al_dia)).toBe(2);
    }
  });

  it("B-N2 + B-N1: tras registrar_pago de $50.000 en ALU_1, v_estado_alumno pasa a AL_DIA y KPIs reflejan $50.000 cobrado / $50.000 por vencer", async () => {
    await como(
      "authenticated",
      COACH,
      `SELECT * FROM public.registrar_pago($1::uuid, 50000, 'TRANSFERENCIA', NULL)`,
      [cobroAlu1],
    );

    const filaAlu1 = await estadoDe("authenticated", COACH, ALU_1);
    expect(filaAlu1).toMatchObject({
      alumno_id: ALU_1,
      estado: "AL_DIA",
      al_dia: true,
      cobros_vencidos: 0,
    });

    const filaAlu2 = await estadoDe("authenticated", COACH, ALU_2);
    expect(filaAlu2).toMatchObject({
      alumno_id: ALU_2,
      estado: "PENDIENTE",
      al_dia: false,
      cobros_vencidos: 0,
    });

    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const r = await como<KpisRow>("authenticated", ADMIN, `SELECT * FROM public.obtener_kpis_negocio(${rango})`);
      const k = r.rows[0]!;
      expect(Number(k.ingresos)).toBe(50000);
      expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
      expect(Number(k.cobranza_vencida_monto)).toBe(0);
      expect(Number(k.cobranza_pendiente_monto)).toBe(50000);
      expect(Number(k.cobranza_esperada)).toBe(100000);
      expect(Number(k.alumnos_al_dia)).toBe(3);
    }
  });

  it("B-N1: cobro real vencido sin plan_membresia_id suma en cobranza_vencida_monto, vencidas_cant y alumnos_morosos", async () => {
    const cId = "10000000-0000-0000-0000-000000001114";
    await db.exec(`
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado)
      VALUES ('${cId}', '${ALU_VENCIDO}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 20, ${HOY_AR} + 10, NULL, 'FUNCIONAL', 40000);
      INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
      VALUES ('${cId}', '${ALU_VENCIDO}', date_trunc('month', ${HOY_AR} - 5)::date, 40000, ${HOY_AR} - 5, 'PENDIENTE');
    `);

    const filaVenc = await estadoDe("authenticated", COACH, ALU_VENCIDO);
    expect(filaVenc).toMatchObject({
      alumno_id: ALU_VENCIDO,
      estado: "VENCIDA",
      al_dia: false,
      cobros_vencidos: 1,
    });

    const r = await como<KpisRow>("authenticated", ADMIN, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_MES_COMPLETO})`);
    const k = r.rows[0]!;
    expect(Number(k.cobranza_vencida_monto)).toBe(40000);
    expect(Number(k.cobranza_por_vencer_monto)).toBe(50000);
    expect(Number(k.cobranza_pendiente_monto)).toBe(90000);
    expect(Number(k.cobranza_vencidas_cant)).toBe(1);
    expect(Number(k.alumnos_morosos)).toBe(1);
    expect(Number(k.alumnos_al_dia)).toBe(2);
  });

  it("privacidad obtener_kpis_negocio: ENTRENADOR sin permiso financiero recibe NULL en montos; ALUMNO y anon rechazados", async () => {
    // GOZS-1412: sin el permiso del perfil (lo da el ADMIN), los montos llegan en NULL.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = false WHERE id = '${COACH}'`);
    for (const sub of [COACH, APOYO]) {
      const r = await como<KpisRow>("authenticated", sub, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_MES_COMPLETO})`);
      const k = r.rows[0]!;
      expect(k.ingresos).toBeNull();
      expect(k.ingresos_6m).toBeNull();
      expect(k.ingresos_periodo_anterior).toBeNull();
      expect(k.cobranza_esperada).toBeNull();
      expect(k.cobranza_pendiente_monto).toBeNull();
      expect(k.cobranza_vencida_monto).toBeNull();
      expect(k.cobranza_por_vencer_monto).toBeNull();
      expect(k.ingresos_presencial).toBeNull();
      expect(k.ingresos_online).toBeNull();
      expect(Number(k.cobranza_vencidas_cant)).toBe(1);
      expect(Number(k.alumnos_morosos)).toBe(1);
    }

    await expect(
      como("authenticated", ALU_1, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/Solo un administrador o entrenador/);

    await expect(
      como("anon", null, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/permission denied/);
  });
});
