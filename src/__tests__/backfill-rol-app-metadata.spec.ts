import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, listarMigraciones, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

const MIGRATION_FILE = "20261202180000_backfill_rol_app_metadata.sql";
const PREV_LATEST_MIGRATION = "20261202120000_sesion_default_en_curso.sql";

const U_HIST_ADMIN = "00000000-0000-4000-8000-000000001051";
const U_HIST_COACH_NULL_META = "00000000-0000-4000-8000-000000001052";
const U_HIST_ALUMNO_TEMP_PASS = "00000000-0000-4000-8000-000000001053";
const U_HIST_LOWERCASE_COACH = "00000000-0000-4000-8000-000000001054";
const U_ALREADY_SYNCED_ADMIN = "00000000-0000-4000-8000-000000001055";

let db: PGlite;

describe("GOZS-1056: backfill de perfiles.rol en auth.users.raw_app_meta_data (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
  }, 120_000);

  afterAll(async () => {
    await db?.close();
  });

  it("la migración es posterior a 20261202120000_sesion_default_en_curso.sql y aparece ordenada en supabase/migrations", () => {
    expect(MIGRATION_FILE > PREV_LATEST_MIGRATION).toBe(true);
    const migraciones = listarMigraciones();
    const idxPrev = migraciones.indexOf(PREV_LATEST_MIGRATION);
    const idxCurr = migraciones.indexOf(MIGRATION_FILE);
    expect(idxPrev).toBeGreaterThanOrEqual(0);
    expect(idxCurr).toBeGreaterThan(idxPrev);
  });

  it("hace backfill de ADMIN, ENTRENADOR y ALUMNO sin loop con trg_auth_users_sync_rol_app_metadata y preservando otras claves", async () => {
    // 1. Insertar usuarios históricos simulando estados previos al backfill
    await db.query(
      `INSERT INTO auth.users (id, email, raw_app_meta_data)
       VALUES
         ($1, 'hist-admin@test.local', '{"provider":"email","providers":["email"]}'::jsonb),
         ($2, 'hist-coach@test.local', NULL),
         ($3, 'hist-alumno@test.local', '{"provider":"email","must_change_password":true}'::jsonb),
         ($4, 'hist-lower-coach@test.local', '{"provider":"email","rol":"entrenador"}'::jsonb),
         ($5, 'synced-admin@test.local', '{"provider":"email","rol":"ADMIN"}'::jsonb)`,
      [
        U_HIST_ADMIN,
        U_HIST_COACH_NULL_META,
        U_HIST_ALUMNO_TEMP_PASS,
        U_HIST_LOWERCASE_COACH,
        U_ALREADY_SYNCED_ADMIN,
      ],
    );

    // Promover perfiles históricos directamente en public.perfiles (como migraciones/altas legacy)
    await db.query(`UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = $1`, [U_HIST_ADMIN]);
    await db.query(`UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = $1`, [U_HIST_COACH_NULL_META]);

    const antesUpdatedAt = await db.query<{ id: string; rol: string; updated_at: string }>(
      `SELECT id::text, rol::text AS rol, updated_at::text
         FROM public.perfiles
        WHERE id = ANY($1::uuid[])
        ORDER BY id`,
      [
        [
          U_HIST_ADMIN,
          U_HIST_COACH_NULL_META,
          U_HIST_ALUMNO_TEMP_PASS,
          U_HIST_LOWERCASE_COACH,
          U_ALREADY_SYNCED_ADMIN,
        ],
      ],
    );

    // 2. Aplicar la migración de backfill con trg_auth_users_sync_rol_app_metadata activo
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();

    // 3. Verificar que todos los usuarios tienen raw_app_meta_data->>'rol' == perfiles.rol
    const res = await db.query<{
      id: string;
      perfil_rol: string;
      meta: Record<string, unknown> | null;
    }>(
      `SELECT u.id::text, p.rol::text AS perfil_rol, u.raw_app_meta_data AS meta
         FROM auth.users u
         JOIN public.perfiles p ON p.id = u.id
        WHERE u.id = ANY($1::uuid[])
        ORDER BY u.id`,
      [
        [
          U_HIST_ADMIN,
          U_HIST_COACH_NULL_META,
          U_HIST_ALUMNO_TEMP_PASS,
          U_HIST_LOWERCASE_COACH,
          U_ALREADY_SYNCED_ADMIN,
        ],
      ],
    );

    const porId = new Map(res.rows.map((r) => [r.id, r]));

    expect(porId.get(U_HIST_ADMIN)?.perfil_rol).toBe("ADMIN");
    expect(porId.get(U_HIST_ADMIN)?.meta).toEqual({
      provider: "email",
      providers: ["email"],
      rol: "ADMIN",
    });

    expect(porId.get(U_HIST_COACH_NULL_META)?.perfil_rol).toBe("ENTRENADOR");
    expect(porId.get(U_HIST_COACH_NULL_META)?.meta).toEqual({
      rol: "ENTRENADOR",
    });

    expect(porId.get(U_HIST_ALUMNO_TEMP_PASS)?.perfil_rol).toBe("ALUMNO");
    expect(porId.get(U_HIST_ALUMNO_TEMP_PASS)?.meta).toEqual({
      provider: "email",
      must_change_password: true,
      rol: "ALUMNO",
    });

    expect(porId.get(U_HIST_LOWERCASE_COACH)?.perfil_rol).toBe("ENTRENADOR");
    expect(porId.get(U_HIST_LOWERCASE_COACH)?.meta).toEqual({
      provider: "email",
      rol: "ENTRENADOR",
    });

    expect(porId.get(U_ALREADY_SYNCED_ADMIN)?.perfil_rol).toBe("ADMIN");
    expect(porId.get(U_ALREADY_SYNCED_ADMIN)?.meta).toEqual({
      provider: "email",
      rol: "ADMIN",
    });

    // 4. Confirmar que el trigger NO alteró roles ni reescribió updated_at en public.perfiles
    const despuesUpdatedAt = await db.query<{ id: string; rol: string; updated_at: string }>(
      `SELECT id::text, rol::text AS rol, updated_at::text
         FROM public.perfiles
        WHERE id = ANY($1::uuid[])
        ORDER BY id`,
      [
        [
          U_HIST_ADMIN,
          U_HIST_COACH_NULL_META,
          U_HIST_ALUMNO_TEMP_PASS,
          U_HIST_LOWERCASE_COACH,
          U_ALREADY_SYNCED_ADMIN,
        ],
      ],
    );
    expect(despuesUpdatedAt.rows).toEqual(antesUpdatedAt.rows);

    // 5. Idempotencia: re-ejecutar la migración no falla ni altera filas
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();

    const despuesReaplicar = await db.query<{ id: string; rol: string; meta_rol: string | null }>(
      `SELECT u.id::text, p.rol::text AS rol, u.raw_app_meta_data ->> 'rol' AS meta_rol
         FROM auth.users u
         JOIN public.perfiles p ON p.id = u.id
        WHERE u.id = ANY($1::uuid[])
        ORDER BY u.id`,
      [
        [
          U_HIST_ADMIN,
          U_HIST_COACH_NULL_META,
          U_HIST_ALUMNO_TEMP_PASS,
          U_HIST_LOWERCASE_COACH,
          U_ALREADY_SYNCED_ADMIN,
        ],
      ],
    );
    for (const row of despuesReaplicar.rows) {
      expect(row.meta_rol).toBe(row.rol);
    }
  });
});
