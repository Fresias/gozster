import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1095: la ficha del coach lee datos reales con su JWT.
// B1: RLS deja al entrenador leer la sesión (2.915 kg) y las 4 series de su alumno;
//     el "0 en total" venía de no hidratar historialCargas, no de la política.
// B2: un alumno sin contratación figura SIN_CONTRATACION en v_estado_alumno aunque
//     perfiles.estado_membresia sea 'ACTIVA' (default): la ficha no puede inferir "Pagado" del perfil.

const COACH = "00000000-0000-0000-0000-0000000010c1";
const AJENO = "00000000-0000-0000-0000-0000000010c2";
const ALUMNO = "00000000-0000-0000-0000-0000000010a1";
const SESION = "10950000-0000-4000-8000-000000000031";
const EJERCICIO = "10950000-0000-4000-8000-000000000051";

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${COACH}', 'coach@t1095', '{"rol":"ENTRENADOR"}'),
    ('${AJENO}', 'ajeno@t1095', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO}', 'alumno@t1095', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${COACH}', 'coach@t1095', 'Coach', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${AJENO}', 'ajeno@t1095', 'Ajeno', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ALUMNO}', 'alumno@t1095', 'Alumna Sin Plan', 'ALUMNO', 'ACTIVA', '${COACH}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, estado_membresia = EXCLUDED.estado_membresia,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1095');

  INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos) VALUES ('${SESION}', '${ALUMNO}', 45);

  -- 80x10 + 85x9 + 90x7 + 90x8 = 2.915 kg
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
    ('${SESION}', '${EJERCICIO}', 1, 80, 10, true),
    ('${SESION}', '${EJERCICIO}', 2, 85, 9, true),
    ('${SESION}', '${EJERCICIO}', 3, 90, 7, true),
    ('${SESION}', '${EJERCICIO}', 4, 90, 8, true);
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

describe("GOZS-1095: ficha del alumno con datos reales (RLS + v_estado_alumno)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 60_000);

  it("B1: el coach del alumno lee 1 sesión y sus 4 series (misma forma que fetchHistorialCargasAlumno)", async () => {
    const sesiones = await como<{ id: string }>(
      COACH,
      `SELECT id FROM public.registro_sesiones WHERE alumno_id = $1 ORDER BY fecha DESC LIMIT 100`,
      [ALUMNO],
    );
    expect(sesiones.rows.map((r) => r.id)).toEqual([SESION]);

    const series = await como<{ peso_kg: number; reps_hechas: number; nombre: string }>(
      COACH,
      `SELECT s.peso_kg::float8 AS peso_kg, s.reps_hechas, e.nombre
         FROM public.registro_series s
         LEFT JOIN public.ejercicios e ON e.id = s.ejercicio_id
        WHERE s.sesion_id = ANY($1::uuid[])
        ORDER BY s.numero_serie`,
      [[SESION]],
    );
    expect(series.rows).toHaveLength(4);
    expect(series.rows.every((r) => r.nombre === "Sentadilla 1095")).toBe(true);
    expect(series.rows.reduce((t, r) => t + r.peso_kg * r.reps_hechas, 0)).toBe(2915);
  });

  it("B1: un entrenador ajeno no ve la sesión ni las series", async () => {
    const sesiones = await como<{ n: number }>(
      AJENO,
      `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id = $1`,
      [ALUMNO],
    );
    const series = await como<{ n: number }>(
      AJENO,
      `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`,
      [SESION],
    );
    expect(sesiones.rows[0]!.n).toBe(0);
    expect(series.rows[0]!.n).toBe(0);
  });

  it("B2: sin contratación, v_estado_alumno dice SIN_CONTRATACION / al_dia=false aunque el perfil diga ACTIVA", async () => {
    const perfil = await como<{ estado_membresia: string }>(
      COACH,
      `SELECT estado_membresia FROM public.perfiles WHERE id = $1`,
      [ALUMNO],
    );
    expect(perfil.rows[0]!.estado_membresia).toBe("ACTIVA");

    const vista = await como<{ estado: string; al_dia: boolean | null }>(
      COACH,
      `SELECT estado, al_dia FROM public.v_estado_alumno WHERE alumno_id = $1`,
      [ALUMNO],
    );
    expect(vista.rows).toEqual([{ estado: "SIN_CONTRATACION", al_dia: false }]);
  });
});
