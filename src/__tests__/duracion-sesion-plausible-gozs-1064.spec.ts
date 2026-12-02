import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1064 (GH #787):
// 1) Saneamiento previo (duracion_minutos > 480 -> NULL) y guarda
//    chk_registro_sesiones_duracion_plausible: NULL o [0, 480] (máx. 8 h).
// 2) Migración append-only e idempotente.
// 3) Verificación PGlite del bloque SQL idempotente de purga para entorno DEV.

const MIGRATION_FILE = "20261202190000_duracion_sesion_plausible.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

/** Bloque SQL puntual e idempotente para purgar en DEV sesiones anómalas (>480 min) o EN_CURSO huérfanas (>12 h). */
const DEV_PURGE_SQL = `
BEGIN;

DO $$
DECLARE
  v_afectados UUID[];
BEGIN
  WITH purgadas AS (
    DELETE FROM public.registro_sesiones rs
    WHERE rs.duracion_minutos > 480
       OR (
         rs.estado = 'EN_CURSO'
         AND COALESCE(rs.updated_at, rs.fecha, rs.created_at) < now() - interval '12 hours'
       )
    RETURNING rs.alumno_id
  )
  SELECT array_agg(DISTINCT alumno_id)
  INTO v_afectados
  FROM purgadas;

  IF v_afectados IS NOT NULL THEN
    UPDATE public.perfiles p
    SET ultimo_entreno_at = (
          SELECT max(s.fecha)
          FROM public.registro_sesiones s
          WHERE s.alumno_id = p.id
            AND s.estado = 'COMPLETADA'
        ),
        updated_at = now()
    WHERE p.id = ANY(v_afectados);
  END IF;
END;
$$;

COMMIT;
`;

const COACH = "00000000-0000-4000-8000-0000001064c1";
const ALUMNO = "00000000-0000-4000-8000-0000001064a1";
const ALUMNO_DEV = "00000000-0000-4000-8000-0000001064a2";

let db: PGlite;

async function como<T>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  let rows: T[] = [];
  await db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    rows = (await tx.query<T>(sql, params)).rows;
  });
  return rows;
}

async function expectConstraint23514(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
    expect.unreachable("Se esperaba rechazo por constraint CHECK (SQLSTATE 23514)");
  } catch (err) {
    const code = (err as { code?: string })?.code;
    expect(code).toBe("23514");
  }
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1064@test.local'),
      ('${ALUMNO}', 'alumno1064@test.local'),
      ('${ALUMNO_DEV}', 'dev1064@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1064@test.local', 'Coach 1064', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'alumno1064@test.local', 'Alumno 1064', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_DEV}', 'dev1064@test.local', 'Alumno Dev 1064', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;
  `);
}, 120_000);

describe("GOZS-1064 (GH #787): migración y saneamiento previo", () => {
  it("está encapsulada en BEGIN/COMMIT, no borra filas ni contiene PII", () => {
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(MIGRATION_SQL).not.toMatch(/DELETE\s+FROM\s+public\.registro_sesiones\b/i);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("GIVEN una fila previa con duracion_minutos = 4500 WHEN se aplica la migración THEN se sanea a NULL, aplica el CHECK y es idempotente al re-ejecutar", async () => {
    const dbPre = await crearDbMigrada();
    const sesAnomala = "50000000-0000-4000-8000-000000106401";
    const sesNormal = "50000000-0000-4000-8000-000000106402";
    const sesLimite = "50000000-0000-4000-8000-000000106403";

    await dbPre.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${ALUMNO}', 'alumno1064pre@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
      VALUES ('${ALUMNO}', 'alumno1064pre@test.local', 'Alumno Pre', 'ALUMNO', 'ACTIVA')
      ON CONFLICT (id) DO NOTHING;

      -- Simular estado previo a la migración (CHECK original >= 0)
      ALTER TABLE public.registro_sesiones
        DROP CONSTRAINT IF EXISTS chk_registro_sesiones_duracion_plausible;
      ALTER TABLE public.registro_sesiones
        ADD CONSTRAINT registro_sesiones_duracion_minutos_check
        CHECK (duracion_minutos IS NULL OR duracion_minutos >= 0);

      INSERT INTO public.registro_sesiones (id, alumno_id, estado, duracion_minutos, fecha) VALUES
        ('${sesAnomala}', '${ALUMNO}', 'COMPLETADA', 4500, '2026-11-29T18:00:00Z'),
        ('${sesNormal}', '${ALUMNO}', 'COMPLETADA', 52, '2026-11-30T18:00:00Z'),
        ('${sesLimite}', '${ALUMNO}', 'COMPLETADA', 480, '2026-12-01T18:00:00Z');
    `);

    // Primera ejecución: sanea 4500 -> NULL y reemplaza el constraint
    await aplicarMigracion(dbPre, MIGRATION_SQL);

    const filas = await dbPre.query<{ id: string; duracion_minutos: number | null }>(`
      SELECT id::text, duracion_minutos
      FROM public.registro_sesiones
      WHERE id IN ('${sesAnomala}', '${sesNormal}', '${sesLimite}')
      ORDER BY id
    `);
    expect(filas.rows).toEqual([
      { id: sesAnomala, duracion_minutos: null },
      { id: sesNormal, duracion_minutos: 52 },
      { id: sesLimite, duracion_minutos: 480 },
    ]);

    const checks = await dbPre.query<{ conname: string; convalidated: boolean }>(`
      SELECT c.conname, c.convalidated
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
      WHERE c.conrelid = 'public.registro_sesiones'::regclass
        AND c.contype = 'c'
        AND a.attname = 'duracion_minutos'
    `);
    expect(checks.rows).toEqual([
      { conname: "chk_registro_sesiones_duracion_plausible", convalidated: true },
    ]);

    // Segunda ejecución consecutiva: 100% idempotente
    await aplicarMigracion(dbPre, MIGRATION_SQL);

    const checksPost = await dbPre.query<{ conname: string }>(`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
      WHERE c.conrelid = 'public.registro_sesiones'::regclass
        AND c.contype = 'c'
        AND a.attname = 'duracion_minutos'
    `);
    expect(checksPost.rows).toEqual([{ conname: "chk_registro_sesiones_duracion_plausible" }]);

    await dbPre.close();
  });
});

describe("GOZS-1064 (GH #787): guarda chk_registro_sesiones_duracion_plausible en INSERT y UPDATE", () => {
  it.each([null, 0, 1, 480])(
    "GIVEN duracion_minutos = %s WHEN se ejecuta INSERT y UPDATE THEN se acepta normalmente",
    async (valor) => {
      const inserted = await como<{ id: string; duracion_minutos: number | null }>(
        ALUMNO,
        `INSERT INTO public.registro_sesiones (alumno_id, estado, duracion_minutos)
         VALUES ($1, 'COMPLETADA', $2)
         RETURNING id::text, duracion_minutos`,
        [ALUMNO, valor],
      );
      expect(inserted[0]!.duracion_minutos).toBe(valor);

      const updated = await como<{ duracion_minutos: number | null }>(
        ALUMNO,
        `UPDATE public.registro_sesiones
         SET duracion_minutos = $1
         WHERE id = $2
         RETURNING duracion_minutos`,
        [valor, inserted[0]!.id],
      );
      expect(updated[0]!.duracion_minutos).toBe(valor);
    },
  );

  it.each([-1, 481, 4500])(
    "GIVEN duracion_minutos = %s WHEN se ejecuta INSERT THEN falla con SQLSTATE 23514",
    async (valor) => {
      await expectConstraint23514(() =>
        como(
          ALUMNO,
          `INSERT INTO public.registro_sesiones (alumno_id, estado, duracion_minutos)
           VALUES ($1, 'COMPLETADA', $2)`,
          [ALUMNO, valor],
        ),
      );
    },
  );

  it.each([-1, 481, 4500])(
    "GIVEN una sesión válida WHEN se ejecuta UPDATE con duracion_minutos = %s THEN falla con SQLSTATE 23514",
    async (valor) => {
      const inserted = await como<{ id: string }>(
        ALUMNO,
        `INSERT INTO public.registro_sesiones (alumno_id, estado, duracion_minutos)
         VALUES ($1, 'COMPLETADA', 45)
         RETURNING id::text`,
        [ALUMNO],
      );

      await expectConstraint23514(() =>
        como(
          ALUMNO,
          `UPDATE public.registro_sesiones SET duracion_minutos = $1 WHERE id = $2`,
          [valor, inserted[0]!.id],
        ),
      );
    },
  );
});

describe("GOZS-1064 (GH #787): bloque SQL de purga puntual DEV (idempotente)", () => {
  it("purga sesiones anómalas (>480 min) y EN_CURSO huérfanas (>12 h), recalcula ultimo_entreno_at y es idempotente", async () => {
    const dbDev = await crearDbMigrada();
    const sesValida = "60000000-0000-4000-8000-000000106401";
    const sesAnomala = "60000000-0000-4000-8000-000000106402";
    const sesEnCursoVieja = "60000000-0000-4000-8000-000000106403";
    const sesEnCursoReciente = "60000000-0000-4000-8000-000000106404";

    await dbDev.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${ALUMNO_DEV}', 'devpurge1064@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
      VALUES ('${ALUMNO_DEV}', 'devpurge1064@test.local', 'Alumno Dev', 'ALUMNO', 'ACTIVA')
      ON CONFLICT (id) DO NOTHING;

      -- Simular DEV previo a migración para cubrir también el caso con 4500 persistido
      ALTER TABLE public.registro_sesiones
        DROP CONSTRAINT IF EXISTS chk_registro_sesiones_duracion_plausible;

      INSERT INTO public.registro_sesiones (id, alumno_id, estado, duracion_minutos, fecha) VALUES
        ('${sesValida}', '${ALUMNO_DEV}', 'COMPLETADA', 50, '2026-11-28T18:00:00Z'),
        ('${sesAnomala}', '${ALUMNO_DEV}', 'COMPLETADA', 4500, '2026-12-02T18:00:00Z'),
        ('${sesEnCursoVieja}', '${ALUMNO_DEV}', 'EN_CURSO', NULL, now() - interval '75 hours'),
        ('${sesEnCursoReciente}', '${ALUMNO_DEV}', 'EN_CURSO', NULL, now() - interval '20 minutes');

      -- Simular updated_at antiguo en la sesión EN_CURSO huérfana (evitando el trigger BEFORE UPDATE)
      ALTER TABLE public.registro_sesiones DISABLE TRIGGER trg_registro_sesiones_updated_at;
      UPDATE public.registro_sesiones
      SET updated_at = now() - interval '75 hours'
      WHERE id = '${sesEnCursoVieja}';
      ALTER TABLE public.registro_sesiones ENABLE TRIGGER trg_registro_sesiones_updated_at;
    `);

    await dbDev.exec(DEV_PURGE_SQL);

    const restantes = await dbDev.query<{ id: string }>(
      `SELECT id::text FROM public.registro_sesiones WHERE alumno_id = $1 ORDER BY id`,
      [ALUMNO_DEV],
    );
    expect(restantes.rows.map((r) => r.id)).toEqual([sesValida, sesEnCursoReciente]);

    // ultimo_entreno_at recalculado a la última COMPLETADA válida (2026-11-28)
    const ultimo = await dbDev.query<{ ok: boolean }>(
      `SELECT ultimo_entreno_at = '2026-11-28T18:00:00Z'::timestamptz AS ok
       FROM public.perfiles WHERE id = $1`,
      [ALUMNO_DEV],
    );
    expect(ultimo.rows[0]!.ok).toBe(true);

    // Idempotente en segunda ejecución
    await dbDev.exec(DEV_PURGE_SQL);
    const restantes2 = await dbDev.query<{ id: string }>(
      `SELECT id::text FROM public.registro_sesiones WHERE alumno_id = $1 ORDER BY id`,
      [ALUMNO_DEV],
    );
    expect(restantes2.rows.map((r) => r.id)).toEqual([sesValida, sesEnCursoReciente]);

    await dbDev.close();
  });
});
