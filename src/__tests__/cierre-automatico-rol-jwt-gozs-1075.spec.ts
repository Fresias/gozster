import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1075 (Refs #808): cierre automático de sesiones EN_CURSO tras 3 h sin series
// (pg_cron + backfill sin push) y sincronización perfiles.rol → app_metadata.rol (JWT).

const MIG_CIERRE = "20261203140000_cierre_automatico_sesiones_3h.sql";
const MIG_ROL = "20261203150000_sync_perfiles_rol_a_jwt.sql";
const SQL_CIERRE = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG_CIERRE), "utf-8");
const SQL_ROL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG_ROL), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001075c1";
const ALUMNO = "00000000-0000-4000-8000-0000001075a1";
const EJ_1 = "30000000-0000-4000-8000-000000107501";

const SES_INACTIVA = "70000000-0000-4000-8000-000000107501";
const SES_ACTIVA = "70000000-0000-4000-8000-000000107502";
const SES_SIN_SERIES = "70000000-0000-4000-8000-000000107503";
const SES_LARGA = "70000000-0000-4000-8000-000000107504";
const SES_UNA_SERIE = "70000000-0000-4000-8000-000000107505";
const SES_SOLO_PENDIENTES = "70000000-0000-4000-8000-000000107506";
const SES_HUERFANA_BACKFILL = "70000000-0000-4000-8000-000000107507";

const U_COACH_DEGRADA = "00000000-0000-4000-8000-0000001075d1";
const U_PROMOCION = "00000000-0000-4000-8000-0000001075d2";
const U_SIN_ROL = "00000000-0000-4000-8000-0000001075d3";
const U_DESALINEADO = "00000000-0000-4000-8000-0000001075d4";

let db: PGlite;

async function insertarSerie(sesionId: string, numero: number, haceMin: number, completada = true) {
  await db.query(
    `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, created_at, updated_at)
     VALUES ($1, $2, $3, 50, 10, $4, now() - make_interval(mins => $5), now() - make_interval(mins => $5))`,
    [sesionId, EJ_1, numero, completada, haceMin],
  );
}

type FilaSesion = {
  estado: string;
  cierre_automatico: boolean;
  duracion_minutos: number | null;
  fin_vs_ultima: boolean | null;
};

async function leerSesion(id: string): Promise<FilaSesion> {
  const r = await db.query<FilaSesion>(
    `SELECT s.estado::text AS estado, s.cierre_automatico, s.duracion_minutos,
            s.finalizada_at = (SELECT MAX(rs.updated_at) FROM public.registro_series rs
                                WHERE rs.sesion_id = s.id AND rs.completada) AS fin_vs_ultima
       FROM public.registro_sesiones s WHERE s.id = $1`,
    [id],
  );
  return r.rows[0]!;
}

async function contarPush(sesionId: string): Promise<number> {
  const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`, [sesionId]);
  return r.rows[0]!.n;
}

async function rolApp(id: string): Promise<string | null> {
  const r = await db.query<{ rol: string | null }>(`SELECT raw_app_meta_data ->> 'rol' AS rol FROM auth.users WHERE id = $1`, [id]);
  return r.rows[0]?.rol ?? null;
}

async function rolPerfil(id: string): Promise<string | null> {
  const r = await db.query<{ rol: string | null }>(`SELECT rol::text AS rol FROM public.perfiles WHERE id = $1`, [id]);
  return r.rows[0]?.rol ?? null;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1075@test.local'),
      ('${ALUMNO}', 'alumno1075@test.local');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1075@test.local', 'Coach 1075', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'alumno1075@test.local', 'Alumno 1075', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ_1}', 'Press 1075', '{PECTORAL}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.registro_sesiones (id, alumno_id, estado) VALUES
      ('${SES_INACTIVA}', '${ALUMNO}', 'EN_CURSO'),
      ('${SES_ACTIVA}', '${ALUMNO}', 'EN_CURSO'),
      ('${SES_SIN_SERIES}', '${ALUMNO}', 'EN_CURSO'),
      ('${SES_LARGA}', '${ALUMNO}', 'EN_CURSO'),
      ('${SES_UNA_SERIE}', '${ALUMNO}', 'EN_CURSO'),
      ('${SES_SOLO_PENDIENTES}', '${ALUMNO}', 'EN_CURSO');
  `);
  // Inactiva: primera serie hace 5 h, última hace 4 h → 60 min
  await insertarSerie(SES_INACTIVA, 1, 300);
  await insertarSerie(SES_INACTIVA, 2, 240);
  // Activa: última serie hace 2 h 59 min
  await insertarSerie(SES_ACTIVA, 1, 300);
  await insertarSerie(SES_ACTIVA, 2, 179);
  // Larga: 12 h entre primera y última → tope 480
  await insertarSerie(SES_LARGA, 1, 900);
  await insertarSerie(SES_LARGA, 2, 180);
  // Una sola serie → duración 0
  await insertarSerie(SES_UNA_SERIE, 1, 200);
  // Solo series no completadas (viejas) → no se toca
  await insertarSerie(SES_SOLO_PENDIENTES, 1, 600, false);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1075: migración de cierre automático 3 h", () => {
  it("es append-only (> 20261203120000), BEGIN/COMMIT, agenda pg_cron cada 15 min con unschedule previo y sin PII", () => {
    expect(MIG_CIERRE > "20261203120000_limpieza_sesion_fantasma_remanente.sql").toBe(true);
    expect(SQL_CIERRE).toMatch(/^BEGIN;/m);
    expect(SQL_CIERRE).toMatch(/^COMMIT;/m);
    expect(SQL_CIERRE).toMatch(/ADD COLUMN IF NOT EXISTS cierre_automatico BOOLEAN NOT NULL DEFAULT false/);
    expect(SQL_CIERRE).toMatch(/cron\.unschedule\(jobid\)[\s\S]*jobname = 'gozster_cerrar_sesiones_inactivas'/);
    expect(SQL_CIERRE).toMatch(/'gozster_cerrar_sesiones_inactivas',\s*'\*\/15 \* \* \* \*'/);
    expect(escanearTexto(SQL_CIERRE)).toEqual([]);
  });

  it("cerrar_sesiones_inactivas es SECURITY DEFINER, search_path fijo y sin EXECUTE para anon/authenticated", async () => {
    const proc = await db.query<{ prosecdef: boolean; proconfig: string[] }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'cerrar_sesiones_inactivas'`,
    );
    expect(proc.rows[0]?.prosecdef).toBe(true);
    expect(proc.rows[0]?.proconfig).toContain("search_path=public, pg_temp");
    const privs = await db.query<{ anon: boolean; auth: boolean; srv: boolean }>(
      `SELECT has_function_privilege('anon', 'public.cerrar_sesiones_inactivas()', 'EXECUTE') AS anon,
              has_function_privilege('authenticated', 'public.cerrar_sesiones_inactivas()', 'EXECUTE') AS auth,
              has_function_privilege('service_role', 'public.cerrar_sesiones_inactivas()', 'EXECUTE') AS srv`,
    );
    expect(privs.rows[0]).toEqual({ anon: false, auth: false, srv: true });
  });

  it("cierra solo sesiones con series ≥ 3 h (finalizada_at = última serie, duración en [0, 480]) y notifica al coach", async () => {
    const r = await db.query<{ sesion_id: string }>(`SELECT sesion_id::text FROM public.cerrar_sesiones_inactivas() ORDER BY 1`);
    expect(r.rows.map((f) => f.sesion_id)).toEqual([SES_INACTIVA, SES_LARGA, SES_UNA_SERIE].sort());

    expect(await leerSesion(SES_INACTIVA)).toEqual({
      estado: "COMPLETADA",
      cierre_automatico: true,
      duracion_minutos: 60,
      fin_vs_ultima: true,
    });
    expect(await leerSesion(SES_LARGA)).toMatchObject({ estado: "COMPLETADA", duracion_minutos: 480, fin_vs_ultima: true });
    expect(await leerSesion(SES_UNA_SERIE)).toMatchObject({ estado: "COMPLETADA", duracion_minutos: 0, cierre_automatico: true });

    for (const id of [SES_ACTIVA, SES_SIN_SERIES, SES_SOLO_PENDIENTES]) {
      expect(await leerSesion(id)).toMatchObject({ estado: "EN_CURSO", cierre_automatico: false, duracion_minutos: null });
    }

    // Ejecución en vivo (cron): el trigger trg_notificar_sesion_completada encola el push
    expect(await contarPush(SES_INACTIVA)).toBe(1);
    const ult = await db.query<{ ok: boolean }>(
      `SELECT ultimo_entreno_at IS NOT NULL AS ok FROM public.perfiles WHERE id = $1`,
      [ALUMNO],
    );
    expect(ult.rows[0]?.ok).toBe(true);
  });

  it("es idempotente: una segunda ejecución no cierra nada", async () => {
    const r = await db.query(`SELECT * FROM public.cerrar_sesiones_inactivas()`);
    expect(r.rows).toHaveLength(0);
  });

  it("re-aplicar la migración (backfill) cierra huérfanas viejas SIN encolar push al coach", async () => {
    await db.exec(`INSERT INTO public.registro_sesiones (id, alumno_id, estado) VALUES ('${SES_HUERFANA_BACKFILL}', '${ALUMNO}', 'EN_CURSO');`);
    await insertarSerie(SES_HUERFANA_BACKFILL, 1, 60 * 24 * 3);
    await insertarSerie(SES_HUERFANA_BACKFILL, 2, 60 * 24 * 3 - 45);

    await expect(aplicarMigracion(db, SQL_CIERRE)).resolves.toBeUndefined();

    expect(await leerSesion(SES_HUERFANA_BACKFILL)).toMatchObject({
      estado: "COMPLETADA",
      cierre_automatico: true,
      duracion_minutos: 45,
      fin_vs_ultima: true,
    });
    expect(await contarPush(SES_HUERFANA_BACKFILL)).toBe(0);
    // El push en vivo previo no se toca
    expect(await contarPush(SES_INACTIVA)).toBe(1);
    expect(await leerSesion(SES_ACTIVA)).toMatchObject({ estado: "EN_CURSO" });
  });
});

describe("GOZS-1075: sincronización perfiles.rol → auth.users.raw_app_meta_data.rol", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL);
      CREATE TABLE IF NOT EXISTS auth.refresh_tokens (
        id bigserial PRIMARY KEY,
        user_id varchar(255),
        revoked boolean,
        updated_at timestamptz,
        session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE
      );
      INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
        ('${U_COACH_DEGRADA}', 'degrada1075@test.local', '{"rol":"ENTRENADOR"}'),
        ('${U_PROMOCION}', 'promo1075@test.local', '{"rol":"ALUMNO"}'),
        ('${U_DESALINEADO}', 'desal1075@test.local', '{"rol":"ALUMNO"}');
      INSERT INTO auth.sessions (id, user_id) VALUES
        ('90000000-0000-4000-8000-000000107501', '${U_COACH_DEGRADA}'),
        ('90000000-0000-4000-8000-000000107502', '${U_PROMOCION}');
      INSERT INTO auth.refresh_tokens (user_id, revoked, session_id) VALUES
        ('${U_COACH_DEGRADA}', false, '90000000-0000-4000-8000-000000107501'),
        ('${U_COACH_DEGRADA}', false, NULL),
        ('${U_PROMOCION}', false, '90000000-0000-4000-8000-000000107502');
    `);
  });

  it("es append-only, sin PII y con funciones SECURITY DEFINER + search_path fijo + sin EXECUTE público", async () => {
    expect(MIG_ROL > MIG_CIERRE).toBe(true);
    expect(escanearTexto(SQL_ROL)).toEqual([]);
    for (const fn of ["fn_sync_perfiles_rol_a_app_metadata", "fn_completar_rol_app_metadata"]) {
      const proc = await db.query<{ prosecdef: boolean; proconfig: string[]; anon: boolean; auth: boolean }>(
        `SELECT prosecdef, proconfig,
                has_function_privilege('anon', oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', oid, 'EXECUTE') AS auth
           FROM pg_proc WHERE proname = $1`,
        [fn],
      );
      expect(proc.rows[0]).toEqual({
        prosecdef: true,
        proconfig: ["search_path=public, auth, pg_temp"],
        anon: false,
        auth: false,
      });
    }
  });

  it("alta sin rol en raw_app_meta_data: se completa con 'ALUMNO' antes de handle_new_user", async () => {
    await db.exec(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ('${U_SIN_ROL}', 'sinrol1075@test.local', '{"provider":"email"}')`);
    expect(await rolApp(U_SIN_ROL)).toBe("ALUMNO");
    expect(await rolPerfil(U_SIN_ROL)).toBe("ALUMNO");
    const meta = await db.query<{ provider: string }>(`SELECT raw_app_meta_data ->> 'provider' AS provider FROM auth.users WHERE id = $1`, [U_SIN_ROL]);
    expect(meta.rows[0]?.provider).toBe("email");
  });

  it("si Auth reescribe raw_app_meta_data sin rol, se restaura desde perfiles", async () => {
    await db.exec(`UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = '${U_SIN_ROL}'`);
    await db.exec(`UPDATE auth.users SET raw_app_meta_data = '{"provider":"email"}' WHERE id = '${U_SIN_ROL}'`);
    expect(await rolApp(U_SIN_ROL)).toBe("ENTRENADOR");
    expect(await rolPerfil(U_SIN_ROL)).toBe("ENTRENADOR");
  });

  it("promover ALUMNO → ENTRENADOR actualiza el JWT sin bucles y sin revocar sesiones", async () => {
    await db.exec(`UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = '${U_PROMOCION}'`);
    expect(await rolApp(U_PROMOCION)).toBe("ENTRENADOR");
    expect(await rolPerfil(U_PROMOCION)).toBe("ENTRENADOR");
    const s = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth.sessions WHERE user_id = $1`, [U_PROMOCION]);
    expect(s.rows[0]!.n).toBe(1);
  });

  it("degradar ENTRENADOR → ALUMNO sincroniza el rol y revoca sesiones y refresh tokens", async () => {
    expect(await rolPerfil(U_COACH_DEGRADA)).toBe("ENTRENADOR");
    await db.exec(`UPDATE public.perfiles SET rol = 'ALUMNO' WHERE id = '${U_COACH_DEGRADA}'`);
    expect(await rolApp(U_COACH_DEGRADA)).toBe("ALUMNO");

    const s = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth.sessions WHERE user_id = $1`, [U_COACH_DEGRADA]);
    expect(s.rows[0]!.n).toBe(0);
    const rt = await db.query<{ revoked: boolean }>(`SELECT revoked FROM auth.refresh_tokens WHERE user_id = $1`, [U_COACH_DEGRADA]);
    expect(rt.rows.every((f) => f.revoked)).toBe(true);
    // Los tokens de otros usuarios siguen vigentes
    const otro = await db.query<{ revoked: boolean }>(`SELECT revoked FROM auth.refresh_tokens WHERE user_id = $1`, [U_PROMOCION]);
    expect(otro.rows).toEqual([{ revoked: false }]);
  });

  it("degradar vía Admin API (app_metadata.rol) también revoca, sin bucle con trg_auth_users_sync_rol_app_metadata", async () => {
    await db.exec(`UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"rol":"ALUMNO"}' WHERE id = '${U_PROMOCION}'`);
    expect(await rolPerfil(U_PROMOCION)).toBe("ALUMNO");
    expect(await rolApp(U_PROMOCION)).toBe("ALUMNO");
    const s = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth.sessions WHERE user_id = $1`, [U_PROMOCION]);
    expect(s.rows[0]!.n).toBe(0);
  });

  it("re-aplicar la migración (backfill) alinea filas desalineadas y es idempotente", async () => {
    await db.exec(`
      UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = '${U_DESALINEADO}';
      ALTER TABLE auth.users DISABLE TRIGGER USER;
      UPDATE auth.users SET raw_app_meta_data = '{"rol":"ALUMNO"}' WHERE id = '${U_DESALINEADO}';
      ALTER TABLE auth.users ENABLE TRIGGER USER;
    `);
    expect(await rolApp(U_DESALINEADO)).toBe("ALUMNO");

    await expect(aplicarMigracion(db, SQL_ROL)).resolves.toBeUndefined();
    expect(await rolApp(U_DESALINEADO)).toBe("ADMIN");
    expect(await rolPerfil(U_DESALINEADO)).toBe("ADMIN");

    await expect(aplicarMigracion(db, SQL_ROL)).resolves.toBeUndefined();
    expect(await rolApp(U_DESALINEADO)).toBe("ADMIN");
  });
});
