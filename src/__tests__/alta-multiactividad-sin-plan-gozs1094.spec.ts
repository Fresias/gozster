import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

const NEW_MIGRATION = "20261204010000_asignar_suscripcion_multiactividad_sin_plan.sql";

const COACH = "00000000-0000-0000-0000-00000000c094";
const COACH_AJENO = "00000000-0000-0000-0000-00000000c095";
const ALU_MULTI = "00000000-0000-0000-0000-00000000a094";
const ALU_RUTINAS = "00000000-0000-0000-0000-00000000a095";
const ALU_SIN_ACT = "00000000-0000-0000-0000-00000000a096";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach1094@test.local'),
    ('${COACH_AJENO}', 'coach1095@test.local'),
    ('${ALU_MULTI}', 'alumulti1094@test.local'),
    ('${ALU_RUTINAS}', 'alurut1094@test.local'),
    ('${ALU_SIN_ACT}', 'alusin1094@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    -- GOZS-1768: el alta con cobro la hace el head coach (rol espejo ADMIN); el coach ajeno sigue rechazado.
    ('${COACH}', 'coach1094@test.local', 'Coach 1094', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH_AJENO}', 'coach1095@test.local', 'Coach Ajeno', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_MULTI}', 'alumulti1094@test.local', 'Alumno Multi', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_RUTINAS}', 'alurut1094@test.local', 'Alumno Solo Rutinas', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALU_SIN_ACT}', 'alusin1094@test.local', 'Alumno Sin Actividades', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;

  -- Paso 2 del alta (persistirDatosPostAlta): actividades ya guardadas antes del cobro
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ('${ALU_MULTI}', 'FUNCIONAL', NULL, true),
    ('${ALU_MULTI}', 'RUTINAS', NULL, true),
    ('${ALU_RUTINAS}', 'RUTINAS', NULL, true);
`;

let db: PGlite;

function comoCoach<T>(sub: string, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql);
  });
}

const llamadaAlta = (alumnoId: string) => `
  SELECT * FROM public.asignar_suscripcion_y_cobro(
    p_alumno_id => '${alumnoId}'::uuid,
    p_plan_id => NULL,
    p_actividad => NULL,
    p_monto => 50000,
    p_pagado => false,
    p_medio_pago => 'TRANSFERENCIA',
    p_es_adicional => false,
    p_concepto => 'Funcional + Rutinas Online',
    p_nota => NULL,
    p_veces_por_semana => NULL,
    p_pase_libre => true
  )`;

describe("GOZS-1094: alta multi-actividad sin plan en asignar_suscripcion_y_cobro", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: re-aplicar la migración no debe fallar ni duplicar el parche
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero a los entrenadores de este escenario.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE rol = 'ENTRENADOR'`);
  }, 60_000);

  it("GIVEN Funcional + Rutinas Online registradas WHEN el coach da de alta con $50.000 Pendiente sin plan THEN persiste contratación y cobro PENDIENTE (sin 22023)", async () => {
    const res = await comoCoach<{ cobro_id: string; contratacion_id: string; estado_cobro: string; monto: string; concepto: string }>(
      COACH,
      llamadaAlta(ALU_MULTI),
    );
    const row = res.rows[0]!;
    expect(row.estado_cobro).toBe("PENDIENTE");
    expect(Number(row.monto)).toBe(50000);
    expect(row.concepto).toBe("Funcional + Rutinas Online");

    const contratacion = await db.query<{ tipo_servicio: string; actividad: string | null; estado: string; plan_membresia_id: string | null }>(
      `SELECT tipo_servicio, actividad, estado, plan_membresia_id FROM public.contrataciones WHERE id = $1`,
      [row.contratacion_id],
    );
    expect(contratacion.rows[0]).toEqual({
      tipo_servicio: "PRESENCIAL",
      actividad: null,
      estado: "VIGENTE",
      plan_membresia_id: null,
    });

    const cobro = await db.query<{ estado: string; monto: number; alumno_id: string }>(
      `SELECT estado, monto::numeric::float8 AS monto, alumno_id FROM public.cobros WHERE id = $1`,
      [row.cobro_id],
    );
    expect(cobro.rows[0]).toEqual({ estado: "PENDIENTE", monto: 50000, alumno_id: ALU_MULTI });

    // Las actividades del alta no se pisan
    const acts = await db.query<{ actividad: string }>(
      `SELECT actividad FROM public.alumno_actividades WHERE alumno_id = $1 ORDER BY actividad`,
      [ALU_MULTI],
    );
    expect(acts.rows.map((a) => a.actividad)).toEqual(["FUNCIONAL", "RUTINAS"]);
  });

  it("GIVEN solo Rutinas registrada sin plan ni actividad THEN la contratación es ASESORIA_ONLINE", async () => {
    const res = await comoCoach<{ contratacion_id: string }>(COACH, llamadaAlta(ALU_RUTINAS));
    const contratacion = await db.query<{ tipo_servicio: string }>(
      `SELECT tipo_servicio FROM public.contrataciones WHERE id = $1`,
      [res.rows[0]!.contratacion_id],
    );
    expect(contratacion.rows[0]!.tipo_servicio).toBe("ASESORIA_ONLINE");
  });

  it("GIVEN alumno sin actividades registradas WHEN se llama sin plan ni actividad THEN sigue rechazando con 22023", async () => {
    await expect(comoCoach(COACH, llamadaAlta(ALU_SIN_ACT))).rejects.toMatchObject({
      code: "22023",
    });
  });

  it("GIVEN coach ajeno WHEN intenta el alta multi-actividad THEN 42501 (autorización intacta)", async () => {
    await expect(comoCoach(COACH_AJENO, llamadaAlta(ALU_MULTI))).rejects.toMatchObject({
      code: "42501",
    });
  });
});
