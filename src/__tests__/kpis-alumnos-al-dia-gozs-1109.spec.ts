import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1109 (Refs #850 · Dogfood Corrida #3 B-1):
//   obtener_kpis_negocio devuelve `alumnos_al_dia` exigiendo contratación vigente
//   y ausencia de cobros impagos, alineado 1:1 con `v_estado_alumno.al_dia`:
//   GIVEN 1 Pagado, 1 Pendiente, 1 Vencida y 1 Sin plan (+ 1 En pausa)
//   THEN alumnos_al_dia === 1 (para ADMIN y ENTRENADOR), privacidad intacta.

const NEW_MIGRATION = "20261204030000_kpis_alumnos_al_dia_con_contratacion_vigente.sql";

const ADMIN = "00000000-0000-0000-0000-000000001901";
const COACH = "00000000-0000-0000-0000-000000001902";
const ALU_PAGADO = "00000000-0000-0000-0000-000000001911";
const ALU_PENDIENTE = "00000000-0000-0000-0000-000000001912";
const ALU_VENCIDA = "00000000-0000-0000-0000-000000001913";
const ALU_SIN_PLAN = "00000000-0000-0000-0000-000000001914";
const ALU_EN_PAUSA = "00000000-0000-0000-0000-000000001915";

type Rol = "anon" | "authenticated" | "service_role";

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
    ('${ADMIN}', 'admin1109@test.local'),
    ('${COACH}', 'coach1109@test.local'),
    ('${ALU_PAGADO}', 'pagado1109@test.local'),
    ('${ALU_PENDIENTE}', 'pendiente1109@test.local'),
    ('${ALU_VENCIDA}', 'vencida1109@test.local'),
    ('${ALU_SIN_PLAN}', 'sinplan1109@test.local'),
    ('${ALU_EN_PAUSA}', 'enpausa1109@test.local');

  INSERT INTO public.perfiles (
    id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia
  ) VALUES
    ('${ADMIN}', 'admin1109@test.local', 'Admin 1109', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH}', 'coach1109@test.local', 'Coach 1109', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_PAGADO}', 'pagado1109@test.local', 'Alumno Pagado', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_PENDIENTE}', 'pendiente1109@test.local', 'Alumno Pendiente', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_VENCIDA}', 'vencida1109@test.local', 'Alumno Vencida', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_SIN_PLAN}', 'sinplan1109@test.local', 'Alumno Sin Plan', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_EN_PAUSA}', 'enpausa1109@test.local', 'Alumno En Pausa', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET
    rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;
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

describe("GOZS-1109 (B-1): obtener_kpis_negocio.alumnos_al_dia con 4 estados + En pausa (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Verificar idempotencia de la migración nueva
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    // GOZS-1412 reescribió la vista y la RPC: se re-aplican sus migraciones para volver al contrato vigente.
    for (const m of ["20261213100000_entrenador_auxiliar_acceso_financiero.sql", "20261213110000_auxiliar_finanzas_alumnos_del_admin.sql"]) {
      await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf-8"));
    }
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero a los entrenadores de este escenario.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE rol = 'ENTRENADOR'`);

    // 1. ALU_PAGADO: alta con arancel $50.000 y pago confirmado
    const altaPagado = await como<{ cobro_id: string }>(
      "authenticated",
      COACH,
      `SELECT cobro_id::text FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => $1::uuid,
        p_plan_id => NULL,
        p_actividad => 'FUNCIONAL',
        p_monto => 50000,
        p_pagado => true
      )`,
      [ALU_PAGADO],
    );
    expect(altaPagado.rows[0]?.cobro_id).toBeTruthy();

    // 2. ALU_PENDIENTE: alta hoy con arancel $45.000 sin pagar (cobro PENDIENTE)
    await como(
      "authenticated",
      COACH,
      `SELECT cobro_id FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => $1::uuid,
        p_plan_id => NULL,
        p_actividad => 'FUNCIONAL',
        p_monto => 45000,
        p_pagado => false
      )`,
      [ALU_PENDIENTE],
    );

    // 3. ALU_VENCIDA: contratación con cobro vencido ayer ($50.000)
    const cVencId = "20000000-0000-0000-0000-000000001913";
    // 4. ALU_SIN_PLAN: sin fila en contrataciones ni cobros
    // 5. ALU_EN_PAUSA: contratación EN_PAUSA sin cobros impagos
    const cPausaId = "20000000-0000-0000-0000-000000001915";
    await db.exec(`
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado)
      VALUES
        ('${cVencId}', '${ALU_VENCIDA}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 20, ${HOY_AR} + 10, NULL, 'FUNCIONAL', 50000),
        ('${cPausaId}', '${ALU_EN_PAUSA}', 'PRESENCIAL', 'EN_PAUSA', 1, ${HOY_AR} - 10, ${HOY_AR} + 20, NULL, 'FUNCIONAL', 40000);
      INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
      VALUES ('${cVencId}', '${ALU_VENCIDA}', date_trunc('month', ${HOY_AR} - 1)::date, 50000, ${HOY_AR} - 1, 'PENDIENTE');
    `);
  }, 120_000);

  it("la migración es append-only y posterior a 20261204020000", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(NEW_MIGRATION);
    expect(NEW_MIGRATION > "20261204020000_v_estado_alumno_pendiente_y_kpis_cobros.sql").toBe(true);
  });

  it("GIVEN 1 Pagado, 1 Pendiente, 1 Vencida, 1 Sin plan y 1 En pausa WHEN se consulta obtener_kpis_negocio THEN alumnos_al_dia es exactamente 1 y coincide con v_estado_alumno", async () => {
    const vista = await como<{ alumno_id: string; estado: string; al_dia: boolean }>(
      "authenticated",
      ADMIN,
      `SELECT alumno_id::text, estado, al_dia FROM public.v_estado_alumno ORDER BY alumno_id`,
    );
    const porId = new Map(vista.rows.map((r) => [r.alumno_id, r]));
    expect(porId.get(ALU_PAGADO)).toMatchObject({ estado: "AL_DIA", al_dia: true });
    expect(porId.get(ALU_PENDIENTE)).toMatchObject({ estado: "PENDIENTE", al_dia: false });
    expect(porId.get(ALU_VENCIDA)).toMatchObject({ estado: "VENCIDA", al_dia: false });
    expect(porId.get(ALU_SIN_PLAN)).toMatchObject({ estado: "SIN_CONTRATACION", al_dia: false });
    expect(porId.get(ALU_EN_PAUSA)).toMatchObject({ estado: "EN_PAUSA", al_dia: false });

    const alDiaVista = vista.rows.filter((r) => r.al_dia).length;
    expect(alDiaVista).toBe(1);

    for (const rango of [RANGO_HASTA_HOY, RANGO_MES_COMPLETO]) {
      const r = await como<KpisRow>("authenticated", ADMIN, `SELECT * FROM public.obtener_kpis_negocio(${rango})`);
      const k = r.rows[0]!;
      expect(Number(k.activos_fin)).toBe(5);
      expect(Number(k.alumnos_al_dia)).toBe(1);
      expect(Number(k.alumnos_al_dia)).toBe(alDiaVista);
      expect(Number(k.alumnos_morosos)).toBe(1);
      expect(Number(k.cobranza_vencidas_cant)).toBe(1);
      expect(Number(k.ingresos)).toBe(50000);
      expect(Number(k.cobranza_por_vencer_monto)).toBe(45000);
      expect(Number(k.cobranza_vencida_monto)).toBe(50000);
    }
  });

  it("privacidad por rol: ENTRENADOR sin permiso financiero recibe alumnos_al_dia = 1 y montos NULL; ALUMNO y anon rechazados", async () => {
    // GOZS-1412: sin el permiso del perfil (lo da el ADMIN), los montos llegan en NULL.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = false WHERE id = '${COACH}'`);
    const rCoach = await como<KpisRow>(
      "authenticated",
      COACH,
      `SELECT * FROM public.obtener_kpis_negocio(${RANGO_MES_COMPLETO})`,
    );
    const k = rCoach.rows[0]!;
    expect(Number(k.activos_fin)).toBe(5);
    expect(Number(k.alumnos_al_dia)).toBe(1);
    expect(Number(k.alumnos_morosos)).toBe(1);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_esperada).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect(k.cobranza_vencida_monto).toBeNull();
    expect(k.cobranza_por_vencer_monto).toBeNull();

    await expect(
      como("authenticated", ALU_PAGADO, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/Solo un administrador o entrenador/);

    await expect(
      como("anon", null, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_HASTA_HOY})`),
    ).rejects.toThrow(/permission denied/);
  });
});
