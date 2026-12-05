import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1070 (GH #792): limpieza idempotente de sesiones fantasma remanentes
// (COMPLETADA, dia_sugerido_id, sin duración, volumen 0, sin series ni molestias)
// + recálculo de perfiles.ultimo_entreno_at solo para los alumnos afectados.

const MIGRATION_FILE = "20261203120000_limpieza_sesion_fantasma_remanente.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000000792c1";
const ALUMNO_SOLO_FANTASMA = "00000000-0000-4000-8000-0000000792a1";
const ALUMNO_MIXTO = "00000000-0000-4000-8000-0000000792a2";
const ALUMNO_PRESERVAR = "00000000-0000-4000-8000-0000000792a3";
const ALUMNO_NO_AFECTADO = "00000000-0000-4000-8000-0000000792a4";

const PLAN_1 = "10000000-0000-4000-8000-000000079201";
const DIA_1 = "20000000-0000-4000-8000-000000079201";
const DIA_2 = "20000000-0000-4000-8000-000000079202";
const EJ_1 = "30000000-0000-4000-8000-000000079201";

const SES_FANTASMA_UNICA = "70000000-0000-4000-8000-000000079201";
const SES_MIXTO_REAL = "70000000-0000-4000-8000-000000079202";
const SES_MIXTO_FANTASMA = "70000000-0000-4000-8000-000000079203";
const SES_PESO_CERO = "70000000-0000-4000-8000-000000079204";
const SES_MOLESTIA = "70000000-0000-4000-8000-000000079205";
const SES_DURACION = "70000000-0000-4000-8000-000000079206";
const SES_EN_CURSO_VACIA = "70000000-0000-4000-8000-000000079207";

const FECHA_MIXTO_REAL = "2026-11-10T10:00:00.000Z";
const FECHA_FANTASMA = "2026-12-02T03:13:21.000Z";
const FECHA_PRESERVAR_MAX = "2026-11-23T10:00:00.000Z";
const FECHA_INTACTO = "2026-11-05T12:00:00.000Z";

let db: PGlite;

type FilaPerfil = { id: string; ultimo_entreno_at: string | null; updated_at: string };

async function leerPerfiles(): Promise<Record<string, FilaPerfil>> {
  const r = await db.query<FilaPerfil>(
    `SELECT id::text,
            to_char(ultimo_entreno_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ultimo_entreno_at,
            updated_at::text AS updated_at
       FROM public.perfiles
      WHERE id IN ($1, $2, $3, $4)`,
    [ALUMNO_SOLO_FANTASMA, ALUMNO_MIXTO, ALUMNO_PRESERVAR, ALUMNO_NO_AFECTADO],
  );
  return Object.fromEntries(r.rows.map((f) => [f.id, f]));
}

async function idsSesiones(): Promise<string[]> {
  const r = await db.query<{ id: string }>(
    `SELECT id::text FROM public.registro_sesiones
      WHERE alumno_id IN ($1, $2, $3, $4) ORDER BY id`,
    [ALUMNO_SOLO_FANTASMA, ALUMNO_MIXTO, ALUMNO_PRESERVAR, ALUMNO_NO_AFECTADO],
  );
  return r.rows.map((f) => f.id);
}

async function contarPush(sesionId: string): Promise<number> {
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
      ('${COACH}', 'coach792@test.local'),
      ('${ALUMNO_SOLO_FANTASMA}', 'fantasma792@test.local'),
      ('${ALUMNO_MIXTO}', 'mixto792@test.local'),
      ('${ALUMNO_PRESERVAR}', 'preservar792@test.local'),
      ('${ALUMNO_NO_AFECTADO}', 'intacto792@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach792@test.local', 'Coach 792', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO_SOLO_FANTASMA}', 'fantasma792@test.local', 'Alumno Fantasma', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_MIXTO}', 'mixto792@test.local', 'Alumno Mixto', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_PRESERVAR}', 'preservar792@test.local', 'Alumno Preservar', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_NO_AFECTADO}', 'intacto792@test.local', 'Alumno Intacto', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ_1}', 'Sentadilla 792', '{CUADRICEPS}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('${PLAN_1}', 'Plan 792', '${ALUMNO_MIXTO}', '${COACH}');

    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN_1}', 'Día 1', 1),
      ('${DIA_2}', '${PLAN_1}', 'Día 2', 2);

    -- Alumno sin sesiones previas: única sesión = fantasma + push SESION_COMPLETADA pendiente
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${SES_FANTASMA_UNICA}', '${ALUMNO_SOLO_FANTASMA}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '${FECHA_FANTASMA}');
    INSERT INTO public.push_cola (destinatario_id, tipo, sesion_id)
    VALUES ('${COACH}', 'SESION_COMPLETADA', '${SES_FANTASMA_UNICA}')
    ON CONFLICT (destinatario_id, sesion_id) WHERE sesion_id IS NOT NULL DO NOTHING;

    -- Alumno con sesión real previa + fantasma posterior que pisó ultimo_entreno_at
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${SES_MIXTO_REAL}', '${ALUMNO_MIXTO}', '${DIA_1}', 'COMPLETADA', 50, 1500, '${FECHA_MIXTO_REAL}');
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${SES_MIXTO_FANTASMA}', '${ALUMNO_MIXTO}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '${FECHA_FANTASMA}');

    -- Alumno con sesiones reales que comparten dia_sugerido_id: serie 0 kg, molestia, duración, EN_CURSO vacía
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES
      ('${SES_PESO_CERO}',      '${ALUMNO_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '2026-11-21T10:00:00Z'),
      ('${SES_MOLESTIA}',       '${ALUMNO_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '2026-11-22T10:00:00Z'),
      ('${SES_DURACION}',       '${ALUMNO_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', 25,   0, '${FECHA_PRESERVAR_MAX}'),
      ('${SES_EN_CURSO_VACIA}', '${ALUMNO_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'EN_CURSO',   NULL, 0, '2026-12-02T09:00:00Z');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
    VALUES ('${SES_PESO_CERO}', '${EJ_1}', 1, 0, 15, true);
    INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, eva, sesion_id, fecha_reporte)
    VALUES ('50000000-0000-4000-8000-000000079201', '${ALUMNO_PRESERVAR}', '${EJ_1}', 'RODILLA', 3, '${SES_MOLESTIA}', CURRENT_DATE);

    UPDATE public.perfiles SET ultimo_entreno_at = '${FECHA_INTACTO}' WHERE id = '${ALUMNO_NO_AFECTADO}';
  `);
}, 120_000);

describe("GOZS-1070 (GH #792): migración de limpieza de sesiones fantasma remanentes", () => {
  it("está encapsulada en BEGIN/COMMIT, no altera esquema y no contiene PII", () => {
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(MIGRATION_SQL).not.toMatch(/\b(CREATE|ALTER|DROP)\s+(TABLE|POLICY|FUNCTION|TRIGGER)\b/i);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("borra solo fantasmas vacías (y su push_cola), preserva reales, recalcula ultimo_entreno_at y es idempotente", async () => {
    const antes = await leerPerfiles();
    // Precondición: la fantasma pisó ultimo_entreno_at de los afectados
    expect(antes[ALUMNO_SOLO_FANTASMA]!.ultimo_entreno_at).toBe(FECHA_FANTASMA);
    expect(antes[ALUMNO_MIXTO]!.ultimo_entreno_at).toBe(FECHA_FANTASMA);
    expect(await contarPush(SES_FANTASMA_UNICA)).toBe(1);

    await aplicarMigracion(db, MIGRATION_SQL);

    // 1. Fantasmas eliminadas + CASCADE en push_cola; reales (incl. EN_CURSO vacía) intactas
    expect(await idsSesiones()).toEqual(
      [SES_MIXTO_REAL, SES_PESO_CERO, SES_MOLESTIA, SES_DURACION, SES_EN_CURSO_VACIA].sort(),
    );
    expect(await contarPush(SES_FANTASMA_UNICA)).toBe(0);

    // 2. Recálculo exacto solo en afectados (sin sesiones previas -> NULL; con previas -> max real)
    const tras1 = await leerPerfiles();
    expect(tras1[ALUMNO_SOLO_FANTASMA]!.ultimo_entreno_at).toBeNull();
    expect(tras1[ALUMNO_MIXTO]!.ultimo_entreno_at).toBe(FECHA_MIXTO_REAL);
    expect(tras1[ALUMNO_PRESERVAR]).toEqual(antes[ALUMNO_PRESERVAR]);
    expect(tras1[ALUMNO_PRESERVAR]!.ultimo_entreno_at).toBe(FECHA_PRESERVAR_MAX);
    expect(tras1[ALUMNO_NO_AFECTADO]).toEqual(antes[ALUMNO_NO_AFECTADO]);

    // 3. Dos re-ejecuciones seguidas: sin errores ni cambios
    const sesionesTras1 = await idsSesiones();
    await aplicarMigracion(db, MIGRATION_SQL);
    await aplicarMigracion(db, MIGRATION_SQL);
    expect(await idsSesiones()).toEqual(sesionesTras1);
    expect(await leerPerfiles()).toEqual(tras1);
  });
});
