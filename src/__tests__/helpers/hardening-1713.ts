import type { PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, MEMBRESIAS_SIN_TRIGGER } from "./pglite-migrada";
import { sqlMigracion } from "./rls-conjuntos";

/**
 * GOZS-1713: semilla mínima compartida por los specs de hardening (perfiles, métricas y catálogo).
 * Dos coaches sin acceso financiero con un alumno cada uno, un coach con acceso financiero y un admin.
 */
export const MIGRACION_1713 = "20261231236000_hardening_rls_perfiles_metricas_catalogo.sql";

const id = (n: number) => `00000000-0000-4000-8000-${(0x1713000 + n).toString(16).padStart(12, "0")}`;

export const H = {
  ADMIN: id(0xa1),
  COACH_A: id(0xc1),
  COACH_B: id(0xc2),
  COACH_FIN: id(0xc3),
  ALUMNO_A: id(0xe1),
  ALUMNO_A2: id(0xe2),
  ALUMNO_B: id(0xe3),
  CLASE: id(0xf1),
  HORARIO: id(0xf2),
} as const;

export const SEMILLA_1713 = `
  SET session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES
    ('${H.ADMIN}', 'admin@t1713'), ('${H.COACH_A}', 'ca@t1713'), ('${H.COACH_B}', 'cb@t1713'),
    ('${H.COACH_FIN}', 'cf@t1713'), ('${H.ALUMNO_A}', 'aa@t1713'), ('${H.ALUMNO_A2}', 'aa2@t1713'),
    ('${H.ALUMNO_B}', 'ab@t1713');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, acceso_financiero, estado_membresia) VALUES
    ('${H.ADMIN}', 'admin@t1713', 'Admin', 'ADMIN', NULL, false, 'ACTIVA'),
    ('${H.COACH_A}', 'ca@t1713', 'Coach A', 'ENTRENADOR', NULL, false, 'ACTIVA'),
    ('${H.COACH_B}', 'cb@t1713', 'Coach B', 'ENTRENADOR', NULL, false, 'ACTIVA'),
    ('${H.COACH_FIN}', 'cf@t1713', 'Coach Fin', 'ENTRENADOR', NULL, true, 'ACTIVA'),
    ('${H.ALUMNO_A}', 'aa@t1713', 'Alumno A', 'ALUMNO', '${H.COACH_A}', false, 'ACTIVA'),
    ('${H.ALUMNO_A2}', 'aa2@t1713', 'Alumno A2', 'ALUMNO', '${H.COACH_A}', false, 'ACTIVA'),
    ('${H.ALUMNO_B}', 'ab@t1713', 'Alumno B', 'ALUMNO', '${H.COACH_B}', false, 'ACTIVA');
  ${MEMBRESIAS_SIN_TRIGGER}
  SET session_replication_role = origin;
`;

/** Aplica la migración de GOZS-1713 si ya existe en el repo (los specs se escriben antes que ella). */
export async function aplicarHardening(db: PGlite): Promise<boolean> {
  const sql = sqlMigracion(MIGRACION_1713);
  if (!sql) return false;
  await aplicarMigracion(db, sql);
  return true;
}

/** Corre `sql` en un savepoint y devuelve filas afectadas o el código de error de Postgres. */
export async function intentar(db: PGlite, sql: string): Promise<number | string> {
  await db.exec("SAVEPOINT intento");
  try {
    const r = await db.query(sql);
    return r.affectedRows ?? 0;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (!code) throw e;
    return code;
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT intento");
  }
}
