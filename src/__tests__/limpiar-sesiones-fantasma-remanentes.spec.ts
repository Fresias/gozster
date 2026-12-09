import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, listarMigraciones, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { escanearTexto } from "../../scripts/privacy-guard.mjs";

// GOZS-1070: limpieza de sesiones fantasma vacías remanentes + recálculo de ultimo_entreno_at.

const MIGRATION_FILE = "20261203000000_limpiar_sesiones_fantasma_remanentes.sql";
const MIGRATION_SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001070c1";
const ALUMNO_CON_PREVIA = "00000000-0000-4000-8000-0000001070a1";
const ALUMNO_SOLO_FANTASMA = "00000000-0000-4000-8000-0000001070a2";
const ALUMNO_PRESERVAR = "00000000-0000-4000-8000-0000001070a3";
const ALUMNO_NO_AFECTADO = "00000000-0000-4000-8000-0000001070a4";

const PLAN = "10000000-0000-4000-8000-000000107001";
const DIA_1 = "20000000-0000-4000-8000-000000107001";
const DIA_2 = "20000000-0000-4000-8000-000000107002";
const EJ = "30000000-0000-4000-8000-000000107001";

const SES = {
  previaReal: "70000000-0000-4000-8000-000000107001",
  fantasmaConPrevia: "70000000-0000-4000-8000-000000107002",
  fantasmaUnica: "70000000-0000-4000-8000-000000107003",
  serieCeroKg: "70000000-0000-4000-8000-000000107004",
  conMolestia: "70000000-0000-4000-8000-000000107005",
  conDuracion: "70000000-0000-4000-8000-000000107006",
  vaciaEnCurso: "70000000-0000-4000-8000-000000107007",
  vaciaSinSugerido: "70000000-0000-4000-8000-000000107008",
  noAfectado: "70000000-0000-4000-8000-000000107009",
};

const FECHA_PREVIA = "2026-11-10T10:00:00.000Z";
const FECHA_FANTASMA = "2026-12-02T15:00:00.000Z";
const FECHA_NO_AFECTADO = "2026-11-20T12:00:00.000Z";

let db: PGlite;

type Fila = Record<string, unknown>;

async function instantanea(): Promise<{ sesiones: Fila[]; perfiles: Fila[]; push: Fila[] }> {
  const sesiones = await db.query<Fila>(
    `SELECT id::text, alumno_id::text, estado, dia_sugerido_id::text, duracion_minutos,
            volumen_total_kg::text, fecha::text, updated_at::text
       FROM public.registro_sesiones
      WHERE alumno_id = ANY($1::uuid[])
      ORDER BY id`,
    [[ALUMNO_CON_PREVIA, ALUMNO_SOLO_FANTASMA, ALUMNO_PRESERVAR, ALUMNO_NO_AFECTADO]],
  );
  const perfiles = await db.query<Fila>(
    `SELECT id::text, ultimo_entreno_at::text, updated_at::text
       FROM public.perfiles
      WHERE id = ANY($1::uuid[])
      ORDER BY id`,
    [[ALUMNO_CON_PREVIA, ALUMNO_SOLO_FANTASMA, ALUMNO_PRESERVAR, ALUMNO_NO_AFECTADO]],
  );
  const push = await db.query<Fila>(
    `SELECT sesion_id::text FROM public.push_cola WHERE sesion_id IS NOT NULL ORDER BY sesion_id`,
  );
  return { sesiones: sesiones.rows, perfiles: perfiles.rows, push: push.rows };
}

async function ultimoEntreno(alumnoId: string): Promise<string | null> {
  const r = await db.query<{ v: Date | string | null }>(
    `SELECT ultimo_entreno_at AS v FROM public.perfiles WHERE id = $1`,
    [alumnoId],
  );
  const v = r.rows[0]?.v;
  return v ? new Date(v).toISOString() : null;
}

async function insertarSesion(
  id: string,
  alumnoId: string,
  estado: "COMPLETADA" | "EN_CURSO",
  diaSugerido: string | null,
  duracion: number | null,
  fecha: string,
): Promise<void> {
  await db.query(
    `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, estado, duracion_minutos, fecha)
     VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
    [id, alumnoId, DIA_2, diaSugerido, estado, duracion, fecha],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1070@test.local'),
      ('${ALUMNO_CON_PREVIA}', 'previa1070@test.local'),
      ('${ALUMNO_SOLO_FANTASMA}', 'fantasma1070@test.local'),
      ('${ALUMNO_PRESERVAR}', 'preservar1070@test.local'),
      ('${ALUMNO_NO_AFECTADO}', 'intacto1070@test.local');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach1070@test.local', 'Coach 1070', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO_CON_PREVIA}', 'previa1070@test.local', 'Alumno Previa', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_SOLO_FANTASMA}', 'fantasma1070@test.local', 'Alumno Fantasma', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_PRESERVAR}', 'preservar1070@test.local', 'Alumno Preservar', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${ALUMNO_NO_AFECTADO}', 'intacto1070@test.local', 'Alumno Intacto', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;

    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ}', 'Sentadilla 1070', '{CUADRICEPS}', '${COACH}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('${PLAN}', 'Plan 1070', '${ALUMNO_CON_PREVIA}', '${COACH}');

    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN}', 'Día 1', 1),
      ('${DIA_2}', '${PLAN}', 'Día 2', 2);
  `);

  // Alumno con sesión real previa + fantasma posterior (el trigger lleva ultimo_entreno_at a la fantasma).
  await insertarSesion(SES.previaReal, ALUMNO_CON_PREVIA, "COMPLETADA", null, 50, FECHA_PREVIA);
  await insertarSesion(SES.fantasmaConPrevia, ALUMNO_CON_PREVIA, "COMPLETADA", DIA_1, null, FECHA_FANTASMA);

  // Alumno cuya única sesión es la fantasma (con push al coach encolado por el trigger).
  await insertarSesion(SES.fantasmaUnica, ALUMNO_SOLO_FANTASMA, "COMPLETADA", DIA_1, null, FECHA_FANTASMA);

  // Sesiones reales que se parecen a una fantasma: deben quedar intactas.
  await insertarSesion(SES.serieCeroKg, ALUMNO_PRESERVAR, "COMPLETADA", DIA_1, null, "2026-11-21T10:00:00Z");
  await db.query(
    `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
     VALUES ($1, $2, 1, 0, 15, true)`,
    [SES.serieCeroKg, EJ],
  );
  await insertarSesion(SES.conMolestia, ALUMNO_PRESERVAR, "COMPLETADA", DIA_1, null, "2026-11-22T10:00:00Z");
  await db.query(
    `INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, eva, sesion_id, fecha_reporte)
     VALUES ($1, $2, $3, 'RODILLA', 4, $4, CURRENT_DATE)`,
    ["50000000-0000-4000-8000-000000107001", ALUMNO_PRESERVAR, EJ, SES.conMolestia],
  );
  await insertarSesion(SES.conDuracion, ALUMNO_PRESERVAR, "COMPLETADA", DIA_1, 30, "2026-11-23T10:00:00Z");
  // Vacías pero fuera del criterio: en curso, o sin dia_sugerido_id.
  await insertarSesion(SES.vaciaEnCurso, ALUMNO_PRESERVAR, "EN_CURSO", DIA_1, null, "2026-11-24T10:00:00Z");
  await insertarSesion(SES.vaciaSinSugerido, ALUMNO_PRESERVAR, "COMPLETADA", null, null, "2026-11-25T10:00:00Z");

  // Alumno sin fantasmas.
  await insertarSesion(SES.noAfectado, ALUMNO_NO_AFECTADO, "COMPLETADA", null, 45, FECHA_NO_AFECTADO);
}, 120_000);

describe("GOZS-1070: migración de limpieza de sesiones fantasma remanentes", () => {
  it("es la migración de versión más alta, está en BEGIN/COMMIT y no contiene PII", () => {
    expect(listarMigraciones().at(-1)).toBe(MIGRATION_FILE);
    expect(MIGRATION_SQL).toMatch(/^BEGIN;/m);
    expect(MIGRATION_SQL).toMatch(/^COMMIT;/m);
    expect(escanearTexto(MIGRATION_SQL)).toEqual([]);
  });

  it("elimina solo las fantasma, preserva las reales, recalcula ultimo_entreno_at y es idempotente", async () => {
    // Precondición: las fantasma contaminaron ultimo_entreno_at y encolaron push.
    expect(await ultimoEntreno(ALUMNO_CON_PREVIA)).toBe(FECHA_FANTASMA);
    expect(await ultimoEntreno(ALUMNO_SOLO_FANTASMA)).toBe(FECHA_FANTASMA);
    const antes = await instantanea();
    expect(antes.push.map((p) => p.sesion_id)).toContain(SES.fantasmaUnica);
    const perfilPreservarAntes = antes.perfiles.find((p) => p.id === ALUMNO_PRESERVAR);
    const perfilNoAfectadoAntes = antes.perfiles.find((p) => p.id === ALUMNO_NO_AFECTADO);

    await aplicarMigracion(db, MIGRATION_SQL);

    const despues = await instantanea();
    const ids = despues.sesiones.map((s) => s.id);

    // 1. Limpieza selectiva (+ CASCADE de push_cola).
    expect(ids).not.toContain(SES.fantasmaConPrevia);
    expect(ids).not.toContain(SES.fantasmaUnica);
    expect(despues.push.map((p) => p.sesion_id)).not.toContain(SES.fantasmaUnica);
    expect(despues.push.map((p) => p.sesion_id)).not.toContain(SES.fantasmaConPrevia);

    // 2. Preservación: las sesiones reales quedan idénticas (mismas columnas, mismo updated_at).
    const preservadas = [
      SES.previaReal,
      SES.serieCeroKg,
      SES.conMolestia,
      SES.conDuracion,
      SES.vaciaEnCurso,
      SES.vaciaSinSugerido,
      SES.noAfectado,
    ];
    for (const id of preservadas) {
      expect(despues.sesiones.find((s) => s.id === id)).toEqual(antes.sesiones.find((s) => s.id === id));
    }
    const series = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`,
      [SES.serieCeroKg],
    );
    expect(series.rows[0]?.n).toBe(1);
    const molestia = await db.query<{ sesion_id: string | null }>(
      `SELECT sesion_id::text FROM public.alumno_historial_dolor WHERE id = $1`,
      ["50000000-0000-4000-8000-000000107001"],
    );
    expect(molestia.rows[0]?.sesion_id).toBe(SES.conMolestia);

    // 3. Recálculo: con sesión previa -> MAX(fecha) real; sin ninguna -> NULL.
    expect(await ultimoEntreno(ALUMNO_CON_PREVIA)).toBe(FECHA_PREVIA);
    expect(await ultimoEntreno(ALUMNO_SOLO_FANTASMA)).toBeNull();
    // Los no afectados no cambian (ni ultimo_entreno_at ni updated_at).
    expect(despues.perfiles.find((p) => p.id === ALUMNO_PRESERVAR)).toEqual(perfilPreservarAntes);
    expect(despues.perfiles.find((p) => p.id === ALUMNO_NO_AFECTADO)).toEqual(perfilNoAfectadoAntes);

    // 4. Idempotencia: la segunda corrida no falla ni cambia nada.
    await expect(aplicarMigracion(db, MIGRATION_SQL)).resolves.toBeUndefined();
    expect(await instantanea()).toEqual(despues);
  });
});
