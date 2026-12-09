import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, listarMigraciones, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1070: limpieza selectiva de sesiones fantasma vacías remanentes + recálculo de ultimo_entreno_at.

const MIGRATION_FILE = "20261209120000_limpieza_sesiones_fantasma_remanentes.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001070c1";
const AL_SOLO_FANTASMA = "00000000-0000-4000-8000-0000001070a1";
const AL_CON_PREVIA = "00000000-0000-4000-8000-0000001070a2";
const AL_PRESERVAR = "00000000-0000-4000-8000-0000001070a3";
const AL_NO_AFECTADO = "00000000-0000-4000-8000-0000001070a4";

const PLAN = "10000000-0000-4000-8000-000000107001";
const DIA_1 = "20000000-0000-4000-8000-000000107001";
const DIA_2 = "20000000-0000-4000-8000-000000107002";
const EJ = "30000000-0000-4000-8000-000000107001";

const S = (n: number) => `70000000-0000-4000-8000-0000001070${String(n).padStart(2, "0")}`;
const FANTASMA_SOLO = S(1);
const FANTASMA_CON_PREVIA = S(2);
const REAL_PREVIA = S(3);
const REAL_SERIE_CERO = S(4);
const REAL_MOLESTIA = S(5);
const REAL_DURACION = S(6);
const EN_CURSO_VACIA = S(7);
const COMPLETADA_SIN_SUGERIDO = S(8);
const NO_AFECTADO_REAL = S(9);

const FECHA_FANTASMA = "2026-12-01T15:00:00.000Z";
const FECHA_PREVIA = "2026-11-10T10:00:00.000Z";
const FECHA_NO_AFECTADO = "2026-11-05T12:00:00.000Z";

let db: PGlite;

type FilaSesion = { id: string; estado: string; duracion_minutos: number | null; volumen_total_kg: string; updated_at: string };
type FilaPerfil = { id: string; ultimo_entreno_at: string | null; updated_at: string };

async function sesion(
  id: string,
  alumno: string,
  estado: "COMPLETADA" | "EN_CURSO",
  fecha: string,
  opts: { sugerido?: boolean; duracion?: number | null } = {},
) {
  await db.query(
    `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, fecha)
     VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
    [id, alumno, DIA_2, opts.sugerido === false ? null : DIA_1, estado, opts.duracion ?? null, fecha],
  );
}

async function sesiones(): Promise<FilaSesion[]> {
  return (
    await db.query<FilaSesion>(
      `SELECT id::text, estado, duracion_minutos, volumen_total_kg::text, updated_at::text
       FROM public.registro_sesiones WHERE id::text LIKE '70000000-0000-4000-8000-0000001070%' ORDER BY id`,
    )
  ).rows;
}

async function perfiles(): Promise<FilaPerfil[]> {
  return (
    await db.query<FilaPerfil>(
      `SELECT id::text, ultimo_entreno_at::text, updated_at::text
       FROM public.perfiles WHERE id IN ($1, $2, $3, $4) ORDER BY id`,
      [AL_SOLO_FANTASMA, AL_CON_PREVIA, AL_PRESERVAR, AL_NO_AFECTADO],
    )
  ).rows;
}

const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());

beforeAll(async () => {
  db = await crearDbMigrada();
  const alumnos = [AL_SOLO_FANTASMA, AL_CON_PREVIA, AL_PRESERVAR, AL_NO_AFECTADO];
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1070@test.local'),
      ${alumnos.map((a, i) => `('${a}', 'alumno${i}-1070@test.local')`).join(",\n")};

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1070@test.local', 'Coach 1070', 'ENTRENADOR', NULL, 'ACTIVA'),
      ${alumnos.map((a, i) => `('${a}', 'alumno${i}-1070@test.local', 'Alumno ${i}', 'ALUMNO', '${COACH}', 'ACTIVA')`).join(",\n")}
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por)
    VALUES ('${EJ}', 'Sentadilla 1070', '{PIERNAS}', '${COACH}') ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('${PLAN}', 'Plan 1070', '${AL_CON_PREVIA}', '${COACH}');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN}', 'Día 1', 1), ('${DIA_2}', '${PLAN}', 'Día 2', 2);
  `);

  // Afectado sin sesiones previas: solo la fantasma (con su push SESION_COMPLETADA al coach).
  await sesion(FANTASMA_SOLO, AL_SOLO_FANTASMA, "COMPLETADA", FECHA_FANTASMA);
  await db.query(
    `INSERT INTO public.push_cola (destinatario_id, tipo, sesion_id) VALUES ($1, 'SESION_COMPLETADA', $2)
     ON CONFLICT (destinatario_id, sesion_id) WHERE sesion_id IS NOT NULL DO NOTHING`,
    [COACH, FANTASMA_SOLO],
  );

  // Afectado con sesión previa real: la fantasma posterior contaminó ultimo_entreno_at.
  await sesion(REAL_PREVIA, AL_CON_PREVIA, "COMPLETADA", FECHA_PREVIA, { sugerido: false, duracion: 50 });
  await sesion(FANTASMA_CON_PREVIA, AL_CON_PREVIA, "COMPLETADA", FECHA_FANTASMA);

  // Sesiones reales con dia_sugerido_id que deben quedar intactas.
  await sesion(REAL_SERIE_CERO, AL_PRESERVAR, "COMPLETADA", "2026-11-20T10:00:00Z");
  await db.query(
    `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
     VALUES ($1, $2, 1, 0, 15, true)`,
    [REAL_SERIE_CERO, EJ],
  );
  await sesion(REAL_MOLESTIA, AL_PRESERVAR, "COMPLETADA", "2026-11-21T10:00:00Z");
  await db.query(
    `INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, eva, sesion_id, fecha_reporte)
     VALUES ('50000000-0000-4000-8000-000000107001', $1, $2, 'RODILLA', 3, $3, CURRENT_DATE)`,
    [AL_PRESERVAR, EJ, REAL_MOLESTIA],
  );
  await sesion(REAL_DURACION, AL_PRESERVAR, "COMPLETADA", "2026-11-22T10:00:00Z", { duracion: 30 });
  // Trampas: vacías pero fuera del criterio (no COMPLETADA / sin dia_sugerido_id).
  await sesion(EN_CURSO_VACIA, AL_PRESERVAR, "EN_CURSO", "2026-11-23T10:00:00Z");
  await sesion(COMPLETADA_SIN_SUGERIDO, AL_PRESERVAR, "COMPLETADA", "2026-11-24T10:00:00Z", { sugerido: false });

  // No afectado.
  await sesion(NO_AFECTADO_REAL, AL_NO_AFECTADO, "COMPLETADA", FECHA_NO_AFECTADO, { sugerido: false, duracion: 40 });
}, 120_000);

describe("GOZS-1070: migración de limpieza de sesiones fantasma remanentes", () => {
  it("es nueva, con versión mayor que las demás, transaccional y sin PII", () => {
    const versiones = listarMigraciones().map((f) => f.split("_")[0]!);
    expect(versiones.filter((v) => v === "20261209120000")).toHaveLength(1);
    expect(listarMigraciones().at(-1)).toBe(MIGRATION_FILE);
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("borra solo fantasmas, preserva reales, recalcula ultimo_entreno_at y es idempotente", async () => {
    const sesionesAntes = await sesiones();
    const perfilesAntes = await perfiles();
    const perfilAntes = (id: string) => perfilesAntes.find((p) => p.id === id)!;
    // Precondición: la fantasma contaminó ultimo_entreno_at de ambos afectados.
    expect(iso(perfilAntes(AL_SOLO_FANTASMA).ultimo_entreno_at)).toBe(FECHA_FANTASMA);
    expect(iso(perfilAntes(AL_CON_PREVIA).ultimo_entreno_at)).toBe(FECHA_FANTASMA);

    await aplicarMigracion(db, MIGRATION_SQL);

    // 1. Limpieza selectiva (+ CASCADE de push_cola).
    const despues = await sesiones();
    expect(despues.map((s) => s.id)).toEqual(
      sesionesAntes.map((s) => s.id).filter((id) => id !== FANTASMA_SOLO && id !== FANTASMA_CON_PREVIA),
    );
    const push = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`,
      [FANTASMA_SOLO],
    );
    expect(push.rows[0]!.n).toBe(0);

    // 2. Preservación intacta (mismas columnas, mismo updated_at) + series/molestias en su lugar.
    expect(despues).toEqual(sesionesAntes.filter((s) => s.id !== FANTASMA_SOLO && s.id !== FANTASMA_CON_PREVIA));
    const hijos = await db.query<{ series: number; molestia: string | null }>(
      `SELECT (SELECT count(*)::int FROM public.registro_series WHERE sesion_id = $1) AS series,
              (SELECT sesion_id::text FROM public.alumno_historial_dolor WHERE id = '50000000-0000-4000-8000-000000107001') AS molestia`,
      [REAL_SERIE_CERO],
    );
    expect(hijos.rows[0]).toEqual({ series: 1, molestia: REAL_MOLESTIA });

    // 3. Recálculo solo en afectados.
    const perfilesDespues = await perfiles();
    const perfil = (id: string) => perfilesDespues.find((p) => p.id === id)!;
    expect(perfil(AL_SOLO_FANTASMA).ultimo_entreno_at).toBeNull();
    expect(iso(perfil(AL_CON_PREVIA).ultimo_entreno_at)).toBe(FECHA_PREVIA);
    expect(perfil(AL_PRESERVAR)).toEqual(perfilAntes(AL_PRESERVAR));
    expect(perfil(AL_NO_AFECTADO)).toEqual(perfilAntes(AL_NO_AFECTADO));

    // 4. Idempotencia: segunda corrida sin errores ni cambios.
    await expect(aplicarMigracion(db, MIGRATION_SQL)).resolves.toBeUndefined();
    expect(await sesiones()).toEqual(despues);
    expect(await perfiles()).toEqual(perfilesDespues);
  });
});
