import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1029 (GH #769):
// 1) registrar_molestia() crea registro_sesiones con estado = 'EN_CURSO' (sin disparar ultimo_entreno_at ni push SESION_COMPLETADA).
// 2) fn_actualizar_ultimo_entreno() usa GREATEST(COALESCE(ultimo_entreno_at, '-infinity'), COALESCE(NEW.fecha, now())).
// 3) Limpieza idempotente de sesiones fantasma vacías con dia_sugerido_id IS NOT NULL + recálculo de ultimo_entreno_at.

const MIGRATION_FILE = "20261201120000_sesiones_fantasma_molestia_ultimo_entreno.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000000769c1";
const ALUMNO_MOL = "00000000-0000-4000-8000-0000000769a1";
const ALUMNO_HIST = "00000000-0000-4000-8000-0000000769a2";
const ALUMNO_SOLO_FANTASMA = "00000000-0000-4000-8000-0000000769a3";
const ALUMNO_MIXTO = "00000000-0000-4000-8000-0000000769a4";
const ALUMNO_PRESERVAR = "00000000-0000-4000-8000-0000000769a5";
const ALUMNO_NO_AFECTADO = "00000000-0000-4000-8000-0000000769a6";

const PLAN_1 = "10000000-0000-4000-8000-000000076901";
const DIA_1 = "20000000-0000-4000-8000-000000076901";
const DIA_2 = "20000000-0000-4000-8000-000000076902";
const EJ_1 = "30000000-0000-4000-8000-000000076901";
const EJ_RUT_1 = "40000000-0000-4000-8000-000000076901";

let db: PGlite;

async function como<T>(
  rol: "anon" | "authenticated" | "service_role",
  sub: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  let rows: T[] = [];
  await db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    rows = (await tx.query<T>(sql, params)).rows;
  });
  return rows;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach769@test.local'),
      ('${ALUMNO_MOL}', 'mol769@test.local'),
      ('${ALUMNO_HIST}', 'hist769@test.local'),
      ('${ALUMNO_SOLO_FANTASMA}', 'fantasma769@test.local'),
      ('${ALUMNO_MIXTO}', 'mixto769@test.local'),
      ('${ALUMNO_PRESERVAR}', 'preservar769@test.local'),
      ('${ALUMNO_NO_AFECTADO}', 'intacto769@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach769@test.local', 'Coach 769', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO_MOL}', 'mol769@test.local', 'Alumno Molestia', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_HIST}', 'hist769@test.local', 'Alumno Historico', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_SOLO_FANTASMA}', 'fantasma769@test.local', 'Alumno Fantasma', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_MIXTO}', 'mixto769@test.local', 'Alumno Mixto', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_PRESERVAR}', 'preservar769@test.local', 'Alumno Preservar', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_NO_AFECTADO}', 'intacto769@test.local', 'Alumno Intacto', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ_1}', 'Press Banca 769', '{PECHO}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('${PLAN_1}', 'Plan 769', '${ALUMNO_MOL}', '${COACH}');

    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN_1}', 'Día 1', 1),
      ('${DIA_2}', '${PLAN_1}', 'Día 2', 2);

    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos)
    VALUES ('${EJ_RUT_1}', '${DIA_1}', '${EJ_1}', 1, 3, '8-10', 90);
  `);
}, 120_000);

describe("GOZS-1029 (GH #769): migración, seguridad y privilegios", () => {
  it("la migración está encapsulada en BEGIN/COMMIT y no contiene PII", () => {
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("preserva SECURITY DEFINER, search_path y privilegios en registrar_molestia y fn_actualizar_ultimo_entreno", async () => {
    const fns = await db.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      anon_exec: boolean;
      auth_exec: boolean;
    }>(`
      SELECT
        p.proname,
        p.prosecdef,
        p.proconfig,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN ('registrar_molestia', 'fn_actualizar_ultimo_entreno')
      ORDER BY p.proname
    `);

    expect(fns.rows).toHaveLength(2);
    const fnMolestia = fns.rows.find((r) => r.proname === "registrar_molestia");
    const fnUltimo = fns.rows.find((r) => r.proname === "fn_actualizar_ultimo_entreno");
    expect(fnMolestia).toBeDefined();
    expect(fnUltimo).toBeDefined();

    expect(fnMolestia!.prosecdef).toBe(true);
    expect(fnMolestia!.proconfig).toContain("search_path=public, pg_temp");
    expect(fnMolestia!.anon_exec).toBe(false);
    expect(fnMolestia!.auth_exec).toBe(true);

    expect(fnUltimo!.prosecdef).toBe(true);
    expect(fnUltimo!.proconfig).toContain("search_path=public, pg_temp");
    expect(fnUltimo!.anon_exec).toBe(false);
    expect(fnUltimo!.auth_exec).toBe(false);

    const trg = await db.query<{ def: string }>(`
      SELECT pg_get_triggerdef(t.oid) AS def
      FROM pg_trigger t
      WHERE NOT t.tgisinternal
        AND t.tgname = 'trg_actualizar_ultimo_entreno'
    `);
    expect(trg.rows[0]?.def).toContain("AFTER INSERT OR UPDATE OF estado ON public.registro_sesiones");
    expect(trg.rows[0]?.def).toContain("WHEN ((new.estado = 'COMPLETADA'::text))");
  });
});

describe("GOZS-1029 (GH #769): registrar_molestia() crea registro_sesiones en EN_CURSO", () => {
  it("crea sesión con estado = EN_CURSO, no modifica ultimo_entreno_at y no encola push SESION_COMPLETADA", async () => {
    const molestiaId = "50000000-0000-4000-8000-000000076901";
    const sesionId = "60000000-0000-4000-8000-000000076901";

    const res = await como<{ registrar_molestia: string }>(
      "authenticated",
      ALUMNO_MOL,
      `SELECT public.registrar_molestia($1, $2, $3, 'HOMBRO', 6, $4, $5, NULL, 'CALENTAMIENTO', '{}', 'Tensión al calentar')`,
      [molestiaId, sesionId, EJ_1, DIA_1, EJ_RUT_1],
    );
    expect(res[0]?.registrar_molestia).toBe(molestiaId);

    const sesion = await db.query<{ alumno_id: string; dia_id: string; estado: string }>(
      `SELECT alumno_id::text, dia_id::text, estado FROM public.registro_sesiones WHERE id = $1`,
      [sesionId],
    );
    expect(sesion.rows[0]).toEqual({
      alumno_id: ALUMNO_MOL,
      dia_id: DIA_1,
      estado: "EN_CURSO",
    });

    const perfil = await db.query<{ ultimo_entreno_at: string | null }>(
      `SELECT ultimo_entreno_at::text FROM public.perfiles WHERE id = $1`,
      [ALUMNO_MOL],
    );
    expect(perfil.rows[0]?.ultimo_entreno_at).toBeNull();

    const pushes = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM public.push_cola
       WHERE sesion_id = $1 AND tipo = 'SESION_COMPLETADA'`,
      [sesionId],
    );
    expect(pushes.rows[0]?.n).toBe(0);

    const dolor = await db.query<{ id: string; sesion_id: string; eva: number }>(
      `SELECT id::text, sesion_id::text, eva FROM public.alumno_historial_dolor WHERE id = $1`,
      [molestiaId],
    );
    expect(dolor.rows[0]).toEqual({ id: molestiaId, sesion_id: sesionId, eva: 6 });
  });

  it("rechaza sesión ajena con 42501 y no degrada una sesión COMPLETADA existente", async () => {
    const sesionAjena = "60000000-0000-4000-8000-000000076901"; // pertenece a ALUMNO_MOL
    await expect(
      como(
        "authenticated",
        ALUMNO_HIST,
        `SELECT public.registrar_molestia($1, $2, $3, 'RODILLA', 5)`,
        ["50000000-0000-4000-8000-000000076902", sesionAjena, EJ_1],
      ),
    ).rejects.toThrow(/Sesión ajena/);

    const sesionCompletada = "60000000-0000-4000-8000-000000076902";
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, fecha)
       VALUES ($1, $2, $3, 'COMPLETADA', 40, '2026-11-18T12:00:00Z')`,
      [sesionCompletada, ALUMNO_MOL, DIA_1],
    );

    await como(
      "authenticated",
      ALUMNO_MOL,
      `SELECT public.registrar_molestia($1, $2, $3, 'CODO', 3, $4, $5, NULL, 'EN_SERIE', '{}', NULL)`,
      ["50000000-0000-4000-8000-000000076903", sesionCompletada, EJ_1, DIA_1, EJ_RUT_1],
    );

    const ses = await db.query<{ estado: string }>(
      `SELECT estado FROM public.registro_sesiones WHERE id = $1`,
      [sesionCompletada],
    );
    expect(ses.rows[0]?.estado).toBe("COMPLETADA");
  });
});

describe("GOZS-1029 (GH #769): fn_actualizar_ultimo_entreno() respeta NEW.fecha y GREATEST", () => {
  const leerUltimo = async (alumnoId: string): Promise<string | null> => {
    const r = await db.query<{ ultimo_entreno_at: Date | string | null }>(
      `SELECT ultimo_entreno_at FROM public.perfiles WHERE id = $1`,
      [alumnoId],
    );
    const val = r.rows[0]?.ultimo_entreno_at;
    return val ? new Date(val).toISOString() : null;
  };

  it("con fecha antigua (30 días atrás) guarda esa fecha y nunca now(), y no retrocede una fecha más reciente", async () => {
    const fechaHace30d = "2026-10-15T14:30:00.000Z";
    const fechaMasReciente = "2026-11-20T18:00:00.000Z";
    const fechaHistoricaAunMasVieja = "2026-09-01T09:00:00.000Z";
    const fechaEnCursoLuegoCompletada = "2026-11-25T16:15:00.000Z";

    expect(await leerUltimo(ALUMNO_HIST)).toBeNull();

    // 1. Inserción COMPLETADA con fecha de hace 30 días
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, fecha)
       VALUES ($1, $2, $3, 'COMPLETADA', 50, $4::timestamptz)`,
      ["60000000-0000-4000-8000-000000076911", ALUMNO_HIST, DIA_1, fechaHace30d],
    );
    expect(await leerUltimo(ALUMNO_HIST)).toBe(fechaHace30d);

    // 2. Inserción COMPLETADA más reciente -> avanza ultimo_entreno_at
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, fecha)
       VALUES ($1, $2, $3, 'COMPLETADA', 45, $4::timestamptz)`,
      ["60000000-0000-4000-8000-000000076912", ALUMNO_HIST, DIA_1, fechaMasReciente],
    );
    expect(await leerUltimo(ALUMNO_HIST)).toBe(fechaMasReciente);

    // 3. Importación histórica más antigua -> NO retrocede ni pisa con now()
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, fecha)
       VALUES ($1, $2, $3, 'COMPLETADA', 35, $4::timestamptz)`,
      ["60000000-0000-4000-8000-000000076913", ALUMNO_HIST, DIA_1, fechaHistoricaAunMasVieja],
    );
    expect(await leerUltimo(ALUMNO_HIST)).toBe(fechaMasReciente);

    // 4. Transición EN_CURSO -> COMPLETADA usa NEW.fecha (no now())
    const sesTransicion = "60000000-0000-4000-8000-000000076914";
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, fecha)
       VALUES ($1, $2, $3, 'EN_CURSO', NULL, $4::timestamptz)`,
      [sesTransicion, ALUMNO_HIST, DIA_1, fechaEnCursoLuegoCompletada],
    );
    expect(await leerUltimo(ALUMNO_HIST)).toBe(fechaMasReciente);

    await db.query(
      `UPDATE public.registro_sesiones SET estado = 'COMPLETADA', duracion_minutos = 40 WHERE id = $1`,
      [sesTransicion],
    );
    expect(await leerUltimo(ALUMNO_HIST)).toBe(fechaEnCursoLuegoCompletada);
  });
});

describe("GOZS-1029 (GH #769): limpieza idempotente de sesiones fantasma y recálculo de ultimo_entreno_at", () => {
  it("elimina solo sesiones fantasma vacías con dia_sugerido_id, preserva reales, recalcula ultimo_entreno_at y es 100% idempotente", async () => {
    const sesFantasmaUnica = "70000000-0000-4000-8000-000000076901";
    const sesMixtoReal = "70000000-0000-4000-8000-000000076902";
    const sesMixtoFantasma = "70000000-0000-4000-8000-000000076903";
    const sesMixtoEnCurso = "70000000-0000-4000-8000-000000076904";
    const sesRealConSeriePesoCero = "70000000-0000-4000-8000-000000076905";
    const sesRealConMolestia = "70000000-0000-4000-8000-000000076906";
    const sesRealConDuracion = "70000000-0000-4000-8000-000000076907";

    const fechaMixtoReal = "2026-11-10T10:00:00.000Z";
    const fechaFantasmaHoy = "2026-11-30T15:00:00.000Z";
    const fechaIntacto = "2026-11-05T12:00:00.000Z";

    // Alumno 1: únicamente sesión fantasma + push_cola asociada
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
       VALUES ($1, $2, $3, $4, 'COMPLETADA', NULL, 0, $5::timestamptz)`,
      [sesFantasmaUnica, ALUMNO_SOLO_FANTASMA, DIA_2, DIA_1, fechaFantasmaHoy],
    );
    await db.query(
      `INSERT INTO public.push_cola (destinatario_id, tipo, sesion_id)
       VALUES ($1, 'SESION_COMPLETADA', $2)
       ON CONFLICT (destinatario_id, sesion_id) WHERE sesion_id IS NOT NULL DO NOTHING`,
      [COACH, sesFantasmaUnica],
    );

    // Alumno 2 (mixto): 1 real COMPLETADA anterior + 1 fantasma COMPLETADA posterior + 1 real EN_CURSO aún más reciente
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, volumen_total_kg, fecha)
       VALUES ($1, $2, $3, 'COMPLETADA', 45, 1200, $4::timestamptz)`,
      [sesMixtoReal, ALUMNO_MIXTO, DIA_1, fechaMixtoReal],
    );
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
       VALUES ($1, $2, $3, $4, 'COMPLETADA', NULL, 0, $5::timestamptz)`,
      [sesMixtoFantasma, ALUMNO_MIXTO, DIA_2, DIA_1, fechaFantasmaHoy],
    );
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, duracion_minutos, volumen_total_kg, fecha)
       VALUES ($1, $2, $3, 'EN_CURSO', NULL, 0, '2026-12-01T08:00:00Z')`,
      [sesMixtoEnCurso, ALUMNO_MIXTO, DIA_1],
    );
    await db.query(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
       VALUES ($1, $2, 1, 60, 8, true)`,
      [sesMixtoEnCurso, EJ_1],
    );

    // Alumno 3 (preservar): 3 sesiones con dia_sugerido_id IS NOT NULL pero reales (serie peso 0 / molestia / duración)
    await db.query(
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, volumen_total_kg, fecha)
       VALUES
         ($1, $4, $5, $6, 'COMPLETADA', NULL, 0, '2026-11-21T10:00:00Z'),
         ($2, $4, $5, $6, 'EN_CURSO',   NULL, 0, '2026-11-22T10:00:00Z'),
         ($3, $4, $5, $6, 'COMPLETADA', 25,   0, '2026-11-23T10:00:00Z')`,
      [sesRealConSeriePesoCero, sesRealConMolestia, sesRealConDuracion, ALUMNO_PRESERVAR, DIA_2, DIA_1],
    );
    await db.query(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
       VALUES ($1, $2, 1, 0, 12, true)`,
      [sesRealConSeriePesoCero, EJ_1],
    );
    await db.query(
      `INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, eva, sesion_id, fecha_reporte)
       VALUES ($1, $2, $3, 'HOMBRO', 4, $4, CURRENT_DATE)`,
      ["50000000-0000-4000-8000-000000076999", ALUMNO_PRESERVAR, EJ_1, sesRealConMolestia],
    );

    // Alumno 4 (no afectado): sin sesiones fantasma; su perfil no debe tocarse
    await db.query(
      `UPDATE public.perfiles SET ultimo_entreno_at = $1::timestamptz WHERE id = $2`,
      [fechaIntacto, ALUMNO_NO_AFECTADO],
    );
    const updatedIntactoAntes = (
      await db.query<{ updated_at: Date | string }>(
        `SELECT updated_at FROM public.perfiles WHERE id = $1`,
        [ALUMNO_NO_AFECTADO],
      )
    ).rows[0]!.updated_at;

    // Precondiciones: ambos alumnos con fantasma tienen ultimo_entreno_at contaminado por la fantasma
    const pre = await db.query<{ id: string; ultimo_entreno_at: Date | string | null }>(
      `SELECT id::text, ultimo_entreno_at FROM public.perfiles WHERE id IN ($1, $2)`,
      [ALUMNO_SOLO_FANTASMA, ALUMNO_MIXTO],
    );
    for (const fila of pre.rows) {
      expect(new Date(fila.ultimo_entreno_at!).toISOString()).toBe(fechaFantasmaHoy);
    }

    // Ejecutar migración completa (1ª corrida)
    await aplicarMigracion(db, MIGRATION_SQL);

    // 1. Sesiones fantasma eliminadas + CASCADE en push_cola
    const fantasmasRestantes = await db.query<{ id: string }>(
      `SELECT id::text FROM public.registro_sesiones WHERE id IN ($1, $2)`,
      [sesFantasmaUnica, sesMixtoFantasma],
    );
    expect(fantasmasRestantes.rows).toEqual([]);

    const pushFantasma = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`,
      [sesFantasmaUnica],
    );
    expect(pushFantasma.rows[0]?.n).toBe(0);

    // 2. Sesiones reales preservadas intactas
    const preservadas = await db.query<{ id: string }>(
      `SELECT id::text FROM public.registro_sesiones
       WHERE id IN ($1, $2, $3, $4, $5)
       ORDER BY id`,
      [sesMixtoReal, sesMixtoEnCurso, sesRealConSeriePesoCero, sesRealConMolestia, sesRealConDuracion],
    );
    expect(preservadas.rows.map((r) => r.id)).toEqual([
      sesMixtoReal,
      sesMixtoEnCurso,
      sesRealConSeriePesoCero,
      sesRealConMolestia,
      sesRealConDuracion,
    ]);

    // 3. Recálculo exacto de ultimo_entreno_at solo en afectados
    const postPerfiles = await db.query<{ id: string; ultimo_entreno_at: Date | string | null; updated_at: Date | string }>(
      `SELECT id::text, ultimo_entreno_at, updated_at
       FROM public.perfiles
       WHERE id IN ($1, $2, $3)`,
      [ALUMNO_SOLO_FANTASMA, ALUMNO_MIXTO, ALUMNO_NO_AFECTADO],
    );
    const soloFantasma = postPerfiles.rows.find((r) => r.id === ALUMNO_SOLO_FANTASMA)!;
    const mixto = postPerfiles.rows.find((r) => r.id === ALUMNO_MIXTO)!;
    const noAfectado = postPerfiles.rows.find((r) => r.id === ALUMNO_NO_AFECTADO)!;

    expect(soloFantasma.ultimo_entreno_at).toBeNull();
    expect(new Date(mixto.ultimo_entreno_at!).toISOString()).toBe(fechaMixtoReal);
    expect(new Date(noAfectado.ultimo_entreno_at!).toISOString()).toBe(fechaIntacto);
    expect(new Date(noAfectado.updated_at).toISOString()).toBe(
      new Date(updatedIntactoAntes).toISOString(),
    );

    const updatedMixtoTrasPrimera = new Date(mixto.updated_at).toISOString();

    // 4. Re-ejecución (2ª corrida) -> 100% idempotente, cero escrituras redundantes
    await aplicarMigracion(db, MIGRATION_SQL);

    const postSegunda = await db.query<{ id: string; ultimo_entreno_at: Date | string | null; updated_at: Date | string }>(
      `SELECT id::text, ultimo_entreno_at, updated_at
       FROM public.perfiles
       WHERE id IN ($1, $2)`,
      [ALUMNO_SOLO_FANTASMA, ALUMNO_MIXTO],
    );
    const soloFantasma2 = postSegunda.rows.find((r) => r.id === ALUMNO_SOLO_FANTASMA)!;
    const mixto2 = postSegunda.rows.find((r) => r.id === ALUMNO_MIXTO)!;
    expect(soloFantasma2.ultimo_entreno_at).toBeNull();
    expect(new Date(mixto2.ultimo_entreno_at!).toISOString()).toBe(fechaMixtoReal);
    expect(new Date(mixto2.updated_at).toISOString()).toBe(updatedMixtoTrasPrimera);
  });
});
