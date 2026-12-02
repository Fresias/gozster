import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1038 (GH #775): registro_sesiones.estado DEFAULT 'EN_CURSO';
// el push SESION_COMPLETADA y ultimo_entreno_at solo en la transición a COMPLETADA;
// registrar_marca_funcional() sigue creando la sesión COMPLETADA.

const MIGRATION_FILE = "20261202120000_sesion_default_en_curso.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001038c1";
const ALUMNO = "00000000-0000-4000-8000-0000001038a1";
const ALUMNO_FUNC = "00000000-0000-4000-8000-0000001038a2";
const EJ_1 = "30000000-0000-4000-8000-000000103801";
const SES_A = "50000000-0000-4000-8000-000000103801";
const SES_B = "50000000-0000-4000-8000-000000103802";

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

const pushesDe = async (sesionId: string) =>
  (
    await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1 AND tipo = 'SESION_COMPLETADA'`,
      [sesionId],
    )
  ).rows[0]!.n;

const estadoDe = async (sesionId: string) =>
  (await db.query<{ estado: string }>(`SELECT estado FROM public.registro_sesiones WHERE id = $1`, [sesionId]))
    .rows[0]!.estado;

const ultimoEntreno = async (alumnoId: string) =>
  (
    await db.query<{ u: string | null }>(
      `SELECT ultimo_entreno_at::text AS u FROM public.perfiles WHERE id = $1`,
      [alumnoId],
    )
  ).rows[0]!.u;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1038@test.local'),
      ('${ALUMNO}', 'alumno1038@test.local'),
      ('${ALUMNO_FUNC}', 'func1038@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1038@test.local', 'Coach 1038', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'alumno1038@test.local', 'Alumno 1038', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_FUNC}', 'func1038@test.local', 'Funcional 1038', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;

    UPDATE public.perfiles SET ultimo_entreno_at = NULL WHERE id IN ('${ALUMNO}', '${ALUMNO_FUNC}');

    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana)
      VALUES ('${ALUMNO_FUNC}', 'FUNCIONAL', 3);

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ_1}', 'Sentadilla 1038', '{CUADRICEPS}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;
  `);
}, 120_000);

describe("GOZS-1038 (GH #775): migración", () => {
  it("está encapsulada en BEGIN/COMMIT, sin PII ni backfill", () => {
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(MIGRATION_SQL).not.toMatch(/(UPDATE|DELETE FROM)\s+public\.(registro_sesiones|push_cola)\b/i);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("deja DEFAULT 'EN_CURSO' en registro_sesiones.estado", async () => {
    const r = await db.query<{ d: string }>(`
      SELECT column_default AS d FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'registro_sesiones' AND column_name = 'estado'
    `);
    expect(r.rows[0]!.d).toMatch(/'EN_CURSO'/);
  });

  it("es idempotente (re-aplicar no falla) y preserva SECURITY DEFINER y privilegios", async () => {
    await aplicarMigracion(db, MIGRATION_SQL);
    const fn = await db.query<{ prosecdef: boolean; anon_exec: boolean; auth_exec: boolean }>(`
      SELECT p.prosecdef,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'registrar_marca_funcional'
    `);
    expect(fn.rows).toEqual([{ prosecdef: true, anon_exec: false, auth_exec: true }]);
  });
});

describe("GOZS-1038 (GH #775): ciclo de vida de la sesión", () => {
  it("GIVEN un insert sin estado THEN queda EN_CURSO, sin push y sin tocar ultimo_entreno_at", async () => {
    await como(ALUMNO, `INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES ($1, $2, $3)`, [
      SES_A,
      ALUMNO,
      "2026-12-01T19:00:00Z",
    ]);
    expect(await estadoDe(SES_A)).toBe("EN_CURSO");
    expect(await pushesDe(SES_A)).toBe(0);
    expect(await ultimoEntreno(ALUMNO)).toBeNull();
  });

  it("GIVEN EN_CURSO → COMPLETADA THEN exactamente 1 push y ultimo_entreno_at = fecha de la sesión", async () => {
    await como(ALUMNO, `UPDATE public.registro_sesiones SET estado = 'COMPLETADA', finalizada_at = now() WHERE id = $1`, [
      SES_A,
    ]);
    expect(await estadoDe(SES_A)).toBe("COMPLETADA");
    expect(await pushesDe(SES_A)).toBe(1);
    const u = await db.query<{ ok: boolean }>(
      `SELECT ultimo_entreno_at = '2026-12-01T19:00:00Z'::timestamptz AS ok FROM public.perfiles WHERE id = $1`,
      [ALUMNO],
    );
    expect(u.rows[0]!.ok).toBe(true);
  });

  it("GIVEN un segundo UPDATE a COMPLETADA THEN no hay un segundo push ni cambia ultimo_entreno_at", async () => {
    const antes = await ultimoEntreno(ALUMNO);
    await como(ALUMNO, `UPDATE public.registro_sesiones SET estado = 'COMPLETADA' WHERE id = $1`, [SES_A]);
    // upsert offline tardío con estado explícito sobre la misma sesión
    await como(
      ALUMNO,
      `INSERT INTO public.registro_sesiones (id, alumno_id, estado) VALUES ($1, $2, 'COMPLETADA')
       ON CONFLICT (id) DO UPDATE SET estado = EXCLUDED.estado`,
      [SES_A, ALUMNO],
    );
    expect(await pushesDe(SES_A)).toBe(1);
    expect(await ultimoEntreno(ALUMNO)).toBe(antes);
  });

  it("GIVEN un insert explícito COMPLETADA (finalización en el mismo lote) THEN 1 push", async () => {
    await como(
      ALUMNO,
      `INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado, finalizada_at)
       VALUES ($1, $2, $3, 'COMPLETADA', now())`,
      [SES_B, ALUMNO, "2026-11-30T19:00:00Z"],
    );
    expect(await pushesDe(SES_B)).toBe(1);
    // GREATEST: una sesión más vieja no retrocede ultimo_entreno_at
    const u = await db.query<{ ok: boolean }>(
      `SELECT ultimo_entreno_at = '2026-12-01T19:00:00Z'::timestamptz AS ok FROM public.perfiles WHERE id = $1`,
      [ALUMNO],
    );
    expect(u.rows[0]!.ok).toBe(true);
  });

  it("GIVEN registrar_marca_funcional THEN la sesión queda COMPLETADA, sin push al coach (igual que hoy)", async () => {
    const res = await como<{ id: string }>(
      COACH,
      `SELECT public.registrar_marca_funcional($1, $2, 100, 5, DATE '2026-11-28', NULL) AS id`,
      [ALUMNO_FUNC, EJ_1],
    );
    const id = res[0]!.id;
    expect(await estadoDe(id)).toBe("COMPLETADA");
    expect(await pushesDe(id)).toBe(0);
    expect(await ultimoEntreno(ALUMNO_FUNC)).not.toBeNull();
  });
});
