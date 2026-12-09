import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1109 B-1: obtener_kpis_negocio.alumnos_al_dia usa la regla de v_estado_alumno.al_dia.
// Cartera: 1 Pagado, 1 Pendiente (cuota sin pagar que aún no vence), 1 Vencida (cuota de ayer)
// y 1 Sin plan (sin contratación). Solo el Pagado está al día.

const NEW_MIGRATION = "20261209120000_kpis_alumnos_al_dia_sin_plan.sql";
const PREV_MIGRATION = "20261204020000_v_estado_alumno_pendiente_y_kpis_cobros.sql";

const ADMIN = "00000000-0000-0000-0000-000000110901";
const COACH = "00000000-0000-0000-0000-000000110902";
const ALU_PAGADO = "00000000-0000-0000-0000-000000110911";
const ALU_PENDIENTE = "00000000-0000-0000-0000-000000110912";
const ALU_VENCIDA = "00000000-0000-0000-0000-000000110913";
const ALU_SIN_PLAN = "00000000-0000-0000-0000-000000110914";
const CONTRATO_VENCIDA = "10000000-0000-0000-0000-000000110913";

type Rol = "anon" | "authenticated" | "service_role";

type KpisRow = {
  ingresos: string | null;
  cobranza_pendiente_monto: string | null;
  activos_fin: number;
  alumnos_al_dia: number;
  alumnos_morosos: number;
};

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const RANGO_MES = `
  date_trunc('month', ${HOY_AR})::date,
  (date_trunc('month', ${HOY_AR}) + INTERVAL '1 month' - INTERVAL '1 day')::date
`;
const RANGO_HASTA_HOY = `date_trunc('month', ${HOY_AR})::date, ${HOY_AR}`;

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

async function kpis(sub: string, rango = RANGO_MES) {
  const r = await como<KpisRow>("authenticated", sub, `SELECT * FROM public.obtener_kpis_negocio(${rango})`);
  return r.rows[0]!;
}

async function alta(alumnoId: string) {
  const r = await como<{ cobro_id: string }>(
    "authenticated",
    COACH,
    `SELECT cobro_id::text FROM public.asignar_suscripcion_y_cobro(
      p_alumno_id => $1::uuid,
      p_plan_id => NULL,
      p_actividad => 'FUNCIONAL',
      p_monto => 50000,
      p_pagado => false
    )`,
    [alumnoId],
  );
  return r.rows[0]!.cobro_id;
}

describe("GOZS-1109 B-1: obtener_kpis_negocio.alumnos_al_dia con Pagado, Pendiente, Vencida y Sin plan (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);

    // Pagado: alta con cuota de $50.000 y pago registrado.
    const cobroPagado = await alta(ALU_PAGADO);
    await como("authenticated", COACH, `SELECT * FROM public.registrar_pago($1::uuid, 50000, 'TRANSFERENCIA', NULL)`, [
      cobroPagado,
    ]);
    // Pendiente: alta con cuota sin pagar que vence hoy o después.
    await alta(ALU_PENDIENTE);
    // Vencida: contrato vigente con una cuota que venció ayer.
    await db.exec(`
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado)
      VALUES ('${CONTRATO_VENCIDA}', '${ALU_VENCIDA}', 'PRESENCIAL', 'VIGENTE', 1, ${HOY_AR} - 31, ${HOY_AR} + 27, NULL, 'FUNCIONAL', 40000);
      INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
      VALUES ('${CONTRATO_VENCIDA}', '${ALU_VENCIDA}', date_trunc('month', ${HOY_AR} - 1)::date, 40000, ${HOY_AR} - 1, 'PENDIENTE');
    `);
    // Sin plan: ALU_SIN_PLAN no tiene contratación.
  }, 120_000);

  it("la migración nueva es append-only y posterior a la última que redefinió el RPC", () => {
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(archivos).toContain(NEW_MIGRATION);
    expect(NEW_MIGRATION > PREV_MIGRATION).toBe(true);
  });

  it("v_estado_alumno (fuente del directorio e Inicio) marca al día solo al Pagado", async () => {
    const r = await como<{ alumno_id: string; estado: string; al_dia: boolean }>(
      "authenticated",
      COACH,
      `SELECT alumno_id, estado, al_dia FROM public.v_estado_alumno WHERE alumno_id = ANY($1::uuid[]) ORDER BY alumno_id`,
      [[ALU_PAGADO, ALU_PENDIENTE, ALU_VENCIDA, ALU_SIN_PLAN]],
    );
    expect(r.rows).toEqual([
      { alumno_id: ALU_PAGADO, estado: "AL_DIA", al_dia: true },
      { alumno_id: ALU_PENDIENTE, estado: "PENDIENTE", al_dia: false },
      { alumno_id: ALU_VENCIDA, estado: "VENCIDA", al_dia: false },
      { alumno_id: ALU_SIN_PLAN, estado: "SIN_CONTRATACION", al_dia: false },
    ]);
  });

  it("trampa: la fórmula anterior (activos - con impago) cuenta al Sin plan y devuelve 2", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, PREV_MIGRATION), "utf-8"));
    expect(Number((await kpis(ADMIN)).alumnos_al_dia)).toBe(2);
    // La migración nueva es idempotente: reaplicarla restaura la regla corregida.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    expect(Number((await kpis(ADMIN)).alumnos_al_dia)).toBe(1);
  });

  it("ADMIN: alumnos_al_dia = 1 (mes completo y hasta hoy); activos, morosos y montos sin cambios", async () => {
    for (const rango of [RANGO_MES, RANGO_HASTA_HOY]) {
      const k = await kpis(ADMIN, rango);
      expect(Number(k.alumnos_al_dia)).toBe(1);
      expect(Number(k.activos_fin)).toBe(4);
      expect(Number(k.alumnos_morosos)).toBe(1);
      expect(Number(k.ingresos)).toBe(50000);
    }
  });

  it("al pagar la cuota del Pendiente pasa a 2; el Sin plan y la Vencida siguen fuera", async () => {
    const r = await como<{ id: string }>(
      "authenticated",
      COACH,
      `SELECT id::text FROM public.cobros WHERE alumno_id = $1::uuid AND estado = 'PENDIENTE'`,
      [ALU_PENDIENTE],
    );
    await como("authenticated", COACH, `SELECT * FROM public.registrar_pago($1::uuid, 50000, 'TRANSFERENCIA', NULL)`, [
      r.rows[0]!.id,
    ]);
    expect(Number((await kpis(ADMIN)).alumnos_al_dia)).toBe(2);
  });

  it("privacidad por rol: ENTRENADOR ve el conteo pero no montos; ALUMNO y anon rechazados", async () => {
    const k = await kpis(COACH);
    expect(Number(k.alumnos_al_dia)).toBe(2);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();

    await expect(como("authenticated", ALU_PAGADO, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_MES})`)).rejects.toThrow(
      /Solo un administrador o entrenador/,
    );
    await expect(como("anon", null, `SELECT * FROM public.obtener_kpis_negocio(${RANGO_MES})`)).rejects.toThrow(
      /permission denied/,
    );
  });
});
