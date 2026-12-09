import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1070: limpieza de la sesión fantasma vacía remanente + recálculo de ultimo_entreno_at.

const MIGRATION_FILE = "20261203120000_limpiar_sesion_fantasma_remanente.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001070c1";
const A_SOLO_FANTASMA = "00000000-0000-4000-8000-0000001070a1";
const A_CON_PREVIA = "00000000-0000-4000-8000-0000001070a2";
const A_PRESERVAR = "00000000-0000-4000-8000-0000001070a3";
const A_NO_AFECTADO = "00000000-0000-4000-8000-0000001070a4";

const PLAN = "10000000-0000-4000-8000-000000107001";
const DIA_1 = "20000000-0000-4000-8000-000000107001";
const DIA_2 = "20000000-0000-4000-8000-000000107002";
const EJ = "30000000-0000-4000-8000-000000107001";

const S_FANTASMA_SOLO = "70000000-0000-4000-8000-000000107001";
const S_PREVIA_REAL = "70000000-0000-4000-8000-000000107002";
const S_FANTASMA_CON_PREVIA = "70000000-0000-4000-8000-000000107003";
const S_SERIE_CERO = "70000000-0000-4000-8000-000000107004";
const S_MOLESTIA = "70000000-0000-4000-8000-000000107005";
const S_DURACION = "70000000-0000-4000-8000-000000107006";
const S_EN_CURSO_VACIA = "70000000-0000-4000-8000-000000107007";
const S_SIN_SUGERIDO = "70000000-0000-4000-8000-000000107008";
const S_NO_AFECTADO = "70000000-0000-4000-8000-000000107009";

const F_PREVIA = "2026-11-10T10:00:00.000Z";
const F_FANTASMA = "2026-11-30T15:00:00.000Z";
const F_NO_AFECTADO = "2026-11-05T12:00:00.000Z";

let db: PGlite;

type Perfil = { id: string; ultimo_entreno_at: string | null; updated_at: string };

async function perfiles(): Promise<Record<string, Perfil>> {
  const r = await db.query<{ id: string; ultimo_entreno_at: Date | null; updated_at: Date }>(
    `SELECT id::text, ultimo_entreno_at, updated_at FROM public.perfiles
     WHERE id IN ($1, $2, $3, $4)`,
    [A_SOLO_FANTASMA, A_CON_PREVIA, A_PRESERVAR, A_NO_AFECTADO],
  );
  return Object.fromEntries(
    r.rows.map((f) => [
      f.id,
      {
        id: f.id,
        ultimo_entreno_at: f.ultimo_entreno_at ? new Date(f.ultimo_entreno_at).toISOString() : null,
        updated_at: new Date(f.updated_at).toISOString(),
      },
    ]),
  );
}

async function sesionesExistentes(): Promise<string[]> {
  const r = await db.query<{ id: string }>(
    `SELECT id::text FROM public.registro_sesiones WHERE id::text LIKE '70000000-0000-4000-8000-0000001070%' ORDER BY id`,
  );
  return r.rows.map((f) => f.id);
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1070@test.local'),
      ('${A_SOLO_FANTASMA}', 'a1-1070@test.local'),
      ('${A_CON_PREVIA}', 'a2-1070@test.local'),
      ('${A_PRESERVAR}', 'a3-1070@test.local'),
      ('${A_NO_AFECTADO}', 'a4-1070@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1070@test.local', 'Coach 1070', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${A_SOLO_FANTASMA}', 'a1-1070@test.local', 'Alumno Uno', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${A_CON_PREVIA}', 'a2-1070@test.local', 'Alumno Dos', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${A_PRESERVAR}', 'a3-1070@test.local', 'Alumno Tres', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${A_NO_AFECTADO}', 'a4-1070@test.local', 'Alumno Cuatro', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ}', 'Sentadilla 1070', '{PIERNAS}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('${PLAN}', 'Plan 1070', '${A_SOLO_FANTASMA}', '${COACH}');

    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN}', 'Día 1', 1),
      ('${DIA_2}', '${PLAN}', 'Día 2', 2);

    -- Alumno 1: solo la fantasma (+ push SESION_COMPLETADA asociado)
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${S_FANTASMA_SOLO}', '${A_SOLO_FANTASMA}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '${F_FANTASMA}');
    INSERT INTO public.push_cola (destinatario_id, tipo, sesion_id)
    VALUES ('${COACH}', 'SESION_COMPLETADA', '${S_FANTASMA_SOLO}')
    ON CONFLICT (destinatario_id, sesion_id) WHERE sesion_id IS NOT NULL DO NOTHING;

    -- Alumno 2: una sesión real previa + la fantasma posterior
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${S_PREVIA_REAL}', '${A_CON_PREVIA}', '${DIA_1}', 'COMPLETADA', 45, 1200, '${F_PREVIA}');
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${S_FANTASMA_CON_PREVIA}', '${A_CON_PREVIA}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '${F_FANTASMA}');

    -- Alumno 3: sesiones reales que parecen fantasma pero no lo son
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha) VALUES
      ('${S_SERIE_CERO}',     '${A_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '2026-11-21T10:00:00Z'),
      ('${S_MOLESTIA}',       '${A_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', NULL, 0, '2026-11-22T10:00:00Z'),
      ('${S_DURACION}',       '${A_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'COMPLETADA', 25,   0, '2026-11-23T10:00:00Z'),
      ('${S_EN_CURSO_VACIA}', '${A_PRESERVAR}', '${DIA_2}', '${DIA_1}', 'EN_CURSO',   NULL, 0, '2026-11-24T10:00:00Z'),
      ('${S_SIN_SUGERIDO}',   '${A_PRESERVAR}', '${DIA_2}', NULL,       'COMPLETADA', NULL, 0, '2026-11-20T10:00:00Z');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
    VALUES ('${S_SERIE_CERO}', '${EJ}', 1, 0, 12, true);
    INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, eva, sesion_id, fecha_reporte)
    VALUES ('50000000-0000-4000-8000-000000107001', '${A_PRESERVAR}', '${EJ}', 'RODILLA', 4, '${S_MOLESTIA}', CURRENT_DATE);

    -- Alumno 4: sesión real, nada que limpiar
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, volumen_total_kg, fecha)
    VALUES ('${S_NO_AFECTADO}', '${A_NO_AFECTADO}', '${DIA_1}', 'COMPLETADA', 50, 900, '${F_NO_AFECTADO}');
  `);
}, 120_000);

describe("GOZS-1070: migración de limpieza de sesión fantasma remanente", () => {
  it("es transaccional y no contiene PII", () => {
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("borra solo fantasmas, preserva reales, recalcula ultimo_entreno_at de afectados y es idempotente", async () => {
    const antes = await perfiles();
    // Precondición: la fantasma contaminó ultimo_entreno_at de los alumnos 1 y 2.
    expect(antes[A_SOLO_FANTASMA]!.ultimo_entreno_at).toBe(F_FANTASMA);
    expect(antes[A_CON_PREVIA]!.ultimo_entreno_at).toBe(F_FANTASMA);
    const preservarAntes = antes[A_PRESERVAR]!;
    const noAfectadoAntes = antes[A_NO_AFECTADO]!;

    await aplicarMigracion(db, MIGRATION_SQL);

    // Limpieza selectiva + CASCADE del push asociado.
    expect(await sesionesExistentes()).toEqual([
      S_PREVIA_REAL,
      S_SERIE_CERO,
      S_MOLESTIA,
      S_DURACION,
      S_EN_CURSO_VACIA,
      S_SIN_SUGERIDO,
      S_NO_AFECTADO,
    ]);
    const push = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`,
      [S_FANTASMA_SOLO],
    );
    expect(push.rows[0]?.n).toBe(0);

    // Preservación: serie de 0 kg y molestia siguen vinculadas.
    const serie = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1 AND peso_kg = 0`,
      [S_SERIE_CERO],
    );
    expect(serie.rows[0]?.n).toBe(1);
    const dolor = await db.query<{ sesion_id: string | null }>(
      `SELECT sesion_id::text FROM public.alumno_historial_dolor WHERE id = '50000000-0000-4000-8000-000000107001'`,
    );
    expect(dolor.rows[0]?.sesion_id).toBe(S_MOLESTIA);

    // Recálculo: sin sesiones previas -> NULL; con previa -> MAX(fecha) real; no afectados intactos.
    const tras1 = await perfiles();
    expect(tras1[A_SOLO_FANTASMA]!.ultimo_entreno_at).toBeNull();
    expect(tras1[A_CON_PREVIA]!.ultimo_entreno_at).toBe(F_PREVIA);
    expect(tras1[A_PRESERVAR]).toEqual(preservarAntes);
    expect(tras1[A_NO_AFECTADO]).toEqual(noAfectadoAntes);
    expect(tras1[A_NO_AFECTADO]!.ultimo_entreno_at).toBe(F_NO_AFECTADO);

    // Idempotencia: segunda corrida sin errores ni cambios.
    await aplicarMigracion(db, MIGRATION_SQL);
    expect(await sesionesExistentes()).toHaveLength(7);
    expect(await perfiles()).toEqual(tras1);
  });
});
