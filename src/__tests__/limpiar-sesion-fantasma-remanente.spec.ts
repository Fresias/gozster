import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1070: limpieza de la sesión fantasma vacía remanente + recálculo de ultimo_entreno_at.

const MIGRATION_FILE = "20261209120000_limpiar_sesion_fantasma_remanente.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001070c1";
const AL_SOLO_FANTASMA = "00000000-0000-4000-8000-0000001070a1";
const AL_MIXTO = "00000000-0000-4000-8000-0000001070a2";
const AL_PRESERVAR = "00000000-0000-4000-8000-0000001070a3";
const AL_NO_AFECTADO = "00000000-0000-4000-8000-0000001070a4";

const PLAN = "10000000-0000-4000-8000-000000107001";
const DIA_1 = "20000000-0000-4000-8000-000000107001";
const DIA_2 = "20000000-0000-4000-8000-000000107002";
const EJ = "30000000-0000-4000-8000-000000107001";

const S_FANTASMA_UNICA = "70000000-0000-4000-8000-000000107001";
const S_MIXTO_REAL = "70000000-0000-4000-8000-000000107002";
const S_MIXTO_FANTASMA = "70000000-0000-4000-8000-000000107003";
const S_SERIE_CERO = "70000000-0000-4000-8000-000000107004";
const S_MOLESTIA = "70000000-0000-4000-8000-000000107005";
const S_DURACION = "70000000-0000-4000-8000-000000107006";
const S_EN_CURSO_VACIA = "70000000-0000-4000-8000-000000107007";
const S_NO_AFECTADO = "70000000-0000-4000-8000-000000107008";

const F_MIXTO_REAL = "2026-11-10T10:00:00.000Z";
const F_FANTASMA = "2026-12-05T15:00:00.000Z";
const F_PRESERVAR_MAX = "2026-11-23T10:00:00.000Z";
const F_NO_AFECTADO = "2026-11-05T12:00:00.000Z";

const TODAS = [
  S_FANTASMA_UNICA, S_MIXTO_REAL, S_MIXTO_FANTASMA, S_SERIE_CERO,
  S_MOLESTIA, S_DURACION, S_EN_CURSO_VACIA, S_NO_AFECTADO,
];
const ALUMNOS = [AL_SOLO_FANTASMA, AL_MIXTO, AL_PRESERVAR, AL_NO_AFECTADO];

let db: PGlite;

type Perfil = { id: string; ultimo: string | null; updated_at: string };

async function leerPerfiles(): Promise<Record<string, Perfil>> {
  const r = await db.query<{ id: string; ultimo: Date | null; updated_at: Date }>(
    `SELECT id::text, ultimo_entreno_at AS ultimo, updated_at FROM public.perfiles WHERE id = ANY($1::uuid[])`,
    [ALUMNOS],
  );
  return Object.fromEntries(
    r.rows.map((p) => [
      p.id,
      {
        id: p.id,
        ultimo: p.ultimo ? new Date(p.ultimo).toISOString() : null,
        updated_at: new Date(p.updated_at).toISOString(),
      },
    ]),
  );
}

async function sesionesExistentes(): Promise<string[]> {
  const r = await db.query<{ id: string }>(
    `SELECT id::text FROM public.registro_sesiones WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [TODAS],
  );
  return r.rows.map((x) => x.id);
}

async function pushDe(sesionId: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`,
    [sesionId],
  );
  return r.rows[0]!.n;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1070@test.local'),
      ('${AL_SOLO_FANTASMA}', 'a1-1070@test.local'),
      ('${AL_MIXTO}', 'a2-1070@test.local'),
      ('${AL_PRESERVAR}', 'a3-1070@test.local'),
      ('${AL_NO_AFECTADO}', 'a4-1070@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1070@test.local', 'Coach 1070', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${AL_SOLO_FANTASMA}', 'a1-1070@test.local', 'Alumno A1', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${AL_MIXTO}', 'a2-1070@test.local', 'Alumno A2', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${AL_PRESERVAR}', 'a3-1070@test.local', 'Alumno A3', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${AL_NO_AFECTADO}', 'a4-1070@test.local', 'Alumno A4', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por)
    VALUES ('${EJ}', 'Ejercicio 1070', '{PECHO}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('${PLAN}', 'Plan 1070', '${AL_MIXTO}', '${COACH}');

    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN}', 'Día 1', 1),
      ('${DIA_2}', '${PLAN}', 'Día 2', 2);
  `);

  const ins = `INSERT INTO public.registro_sesiones
      (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ($1, $2, '${DIA_2}', $3, $4, $5, 0, $6::timestamptz)`;

  // A1: solo una fantasma (el trigger encola push SESION_COMPLETADA al coach).
  await db.query(ins, [S_FANTASMA_UNICA, AL_SOLO_FANTASMA, DIA_1, "COMPLETADA", null, F_FANTASMA]);
  // A2: sesión real anterior + fantasma posterior.
  await db.query(ins, [S_MIXTO_REAL, AL_MIXTO, null, "COMPLETADA", 45, F_MIXTO_REAL]);
  await db.query(ins, [S_MIXTO_FANTASMA, AL_MIXTO, DIA_1, "COMPLETADA", null, F_FANTASMA]);
  // A3: reales con dia_sugerido_id (serie 0 kg / molestia / duración) + EN_CURSO vacía.
  await db.query(ins, [S_SERIE_CERO, AL_PRESERVAR, DIA_1, "COMPLETADA", null, "2026-11-21T10:00:00Z"]);
  await db.query(ins, [S_MOLESTIA, AL_PRESERVAR, DIA_1, "COMPLETADA", null, "2026-11-22T10:00:00Z"]);
  await db.query(ins, [S_DURACION, AL_PRESERVAR, DIA_1, "COMPLETADA", 25, F_PRESERVAR_MAX]);
  await db.query(ins, [S_EN_CURSO_VACIA, AL_PRESERVAR, DIA_1, "EN_CURSO", null, "2026-12-01T10:00:00Z"]);
  await db.query(
    `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
     VALUES ($1, $2, 1, 0, 12, true)`,
    [S_SERIE_CERO, EJ],
  );
  await db.query(
    `INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, eva, sesion_id, fecha_reporte)
     VALUES ('50000000-0000-4000-8000-000000107001', $1, $2, 'HOMBRO', 4, $3, CURRENT_DATE)`,
    [AL_PRESERVAR, EJ, S_MOLESTIA],
  );
  // A4: sesión real sin dia_sugerido_id; no afectado.
  await db.query(ins, [S_NO_AFECTADO, AL_NO_AFECTADO, null, "COMPLETADA", null, F_NO_AFECTADO]);
}, 120_000);

describe("GOZS-1070: migración limpiar_sesion_fantasma_remanente", () => {
  it("está encapsulada en BEGIN/COMMIT y no contiene PII", () => {
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("borra solo fantasmas, preserva reales, recalcula afectados y es idempotente", async () => {
    // Precondiciones: fantasmas con push asociado y ultimo_entreno_at contaminado.
    expect(await pushDe(S_FANTASMA_UNICA)).toBe(1);
    const antes = await leerPerfiles();
    expect(antes[AL_SOLO_FANTASMA]!.ultimo).toBe(F_FANTASMA);
    expect(antes[AL_MIXTO]!.ultimo).toBe(F_FANTASMA);

    await aplicarMigracion(db, MIGRATION_SQL);

    // Limpieza selectiva + CASCADE de push_cola.
    expect(await sesionesExistentes()).toEqual(
      [S_MIXTO_REAL, S_SERIE_CERO, S_MOLESTIA, S_DURACION, S_EN_CURSO_VACIA, S_NO_AFECTADO].sort(),
    );
    expect(await pushDe(S_FANTASMA_UNICA)).toBe(0);
    expect(await pushDe(S_MIXTO_FANTASMA)).toBe(0);

    // Preservación intacta: serie de 0 kg y molestia siguen vinculadas.
    const serie = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`,
      [S_SERIE_CERO],
    );
    expect(serie.rows[0]!.n).toBe(1);
    const dolor = await db.query<{ sesion_id: string }>(
      `SELECT sesion_id::text FROM public.alumno_historial_dolor WHERE id = '50000000-0000-4000-8000-000000107001'`,
    );
    expect(dolor.rows[0]!.sesion_id).toBe(S_MOLESTIA);

    // Recálculo: sin sesiones -> NULL; con sesiones previas -> MAX(fecha) COMPLETADA.
    const despues = await leerPerfiles();
    expect(despues[AL_SOLO_FANTASMA]!.ultimo).toBeNull();
    expect(despues[AL_MIXTO]!.ultimo).toBe(F_MIXTO_REAL);
    // No afectados: sin cambios (ni ultimo_entreno_at ni updated_at).
    expect(despues[AL_PRESERVAR]).toEqual(antes[AL_PRESERVAR]);
    expect(despues[AL_NO_AFECTADO]).toEqual(antes[AL_NO_AFECTADO]);
    expect(despues[AL_PRESERVAR]!.ultimo).toBe(F_PRESERVAR_MAX);

    // Idempotencia: 2ª corrida sin errores ni cambios.
    await expect(aplicarMigracion(db, MIGRATION_SQL)).resolves.toBeUndefined();
    expect(await sesionesExistentes()).toEqual(
      [S_MIXTO_REAL, S_SERIE_CERO, S_MOLESTIA, S_DURACION, S_EN_CURSO_VACIA, S_NO_AFECTADO].sort(),
    );
    expect(await leerPerfiles()).toEqual(despues);
  });
});
