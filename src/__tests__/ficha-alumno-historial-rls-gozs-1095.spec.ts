import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1095 B1: la ficha mostraba "0 en total" con datos sincronizados. Diagnóstico: RLS
// sí deja al coach leer sesiones y series de su alumno; la ficha nunca las pedía. Este spec
// fija lo que la query de la ficha (registro_sesiones + registro_series embebiendo
// ejercicios) ve con el JWT de cada actor.

const COACH = "00000000-0000-0000-0000-00000010950c";
const OTRO_COACH = "00000000-0000-0000-0000-00000010950d";
const ALUMNO = "00000000-0000-0000-0000-00000010950a";
const SESION_ID = "10950000-0000-4000-8000-0000000000e1";
const EJERCICIO_ID = "10950000-0000-4000-8000-0000000000e2";

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${COACH}', 'coach@t1095', '{"rol":"ENTRENADOR"}'),
    ('${OTRO_COACH}', 'otro@t1095', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO}', 'alumno@t1095', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${COACH}', 'coach@t1095', 'Coach', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${OTRO_COACH}', 'otro@t1095', 'Otro coach', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ALUMNO}', 'alumno@t1095', 'Alumno', 'ALUMNO', 'ACTIVA', '${COACH}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO_ID}', 'Sentadilla 1095');

  INSERT INTO public.registro_sesiones (id, alumno_id, estado, duracion_minutos, volumen_total_kg)
  VALUES ('${SESION_ID}', '${ALUMNO}', 'COMPLETADA', 55, 2915);

  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
    ('${SESION_ID}', '${EJERCICIO_ID}', 1, 80, 8, true),
    ('${SESION_ID}', '${EJERCICIO_ID}', 2, 85, 7, true),
    ('${SESION_ID}', '${EJERCICIO_ID}', 3, 90, 10, true),
    ('${SESION_ID}', '${EJERCICIO_ID}', 4, 97.5, 8, true);
`;

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

// Equivalente SQL de la lectura de fetchHistorialCargasAlumno.
async function historialVisible(sub: string) {
  const sesiones = await como<{ id: string; volumen_total_kg: string }>(
    sub,
    `SELECT id, volumen_total_kg FROM public.registro_sesiones WHERE alumno_id = $1 ORDER BY fecha DESC LIMIT 100`,
    [ALUMNO],
  );
  const series = await como<{ numero_serie: number; nombre: string | null }>(
    sub,
    `SELECT s.numero_serie, e.nombre
       FROM public.registro_series s
       LEFT JOIN public.ejercicios e ON e.id = s.ejercicio_id
      WHERE s.sesion_id = ANY($1::uuid[])
      ORDER BY s.numero_serie`,
    [sesiones.rows.map((r) => r.id)],
  );
  return { sesiones: sesiones.rows, series: series.rows };
}

describe("GOZS-1095: RLS de la ficha (registro_sesiones + registro_series)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  });

  it("GIVEN 1 sesión de 2.915 kg con 4 series WHEN la lee el coach del alumno THEN ve 1 sesión y 4 series con el ejercicio", async () => {
    const { sesiones, series } = await historialVisible(COACH);
    expect(sesiones).toHaveLength(1);
    expect(Number(sesiones[0]!.volumen_total_kg)).toBe(2915);
    expect(series.map((s) => s.numero_serie)).toEqual([1, 2, 3, 4]);
    expect(series.every((s) => s.nombre === "Sentadilla 1095")).toBe(true);
  });

  it("otro coach no ve el historial del alumno (RLS sin abrir datos)", async () => {
    const { sesiones, series } = await historialVisible(OTRO_COACH);
    expect(sesiones).toHaveLength(0);
    expect(series).toHaveLength(0);
  });
});
