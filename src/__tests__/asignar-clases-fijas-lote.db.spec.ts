import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1656 · OPT-08: `asignar_clases_fijas` asigna todos los horarios del alta en un viaje,
// con éxito parcial por horario (mismas reglas que `asignar_clase_fija`).

const uid = (n: number) => `16561000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const OTRO_COACH = uid(2);
const DOS_BOXEO = uid(10); // plan 2 por semana, BOXEO
const SIN_CONTRATO = uid(11); // recién dado de alta, todavía sin suscripción
const LIBRE = uid(12); // pase libre
const PLAN_2 = uid(20);
const PLAN_LIBRE = uid(21);

type Resultado = {
  asignadas: Array<{ id: string; alumno_id: string; horario_id: string; ya_estaba: boolean }>;
  fallidas: Array<{ horario_id: string; code: string; message: string }>;
};

let db: PGlite;
const H: Record<string, string> = {};

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

const asignarLote = async (sub: string, alumno: string, horarios: string[]) =>
  (
    await como<{ r: Resultado }>(sub, `SELECT public.asignar_clases_fijas($1::uuid, $2::uuid[]) AS r`, [
      alumno,
      horarios,
    ])
  ).rows[0]!.r;

const filas = async (alumno: string) =>
  (
    await db.query<{ horario_id: string }>(
      `SELECT horario_id FROM public.clases_fijas WHERE alumno_id = $1 ORDER BY horario_id`,
      [alumno],
    )
  ).rows.map((r) => r.horario_id);

async function crearHorario(actividad: "FUNCIONAL" | "BOXEO", dia: number) {
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.clases_horario (actividad, dia_semana, hora_inicio, duracion_minutos, activo)
     VALUES ('${actividad}', ${dia}, '19:00', 60, true) RETURNING id`,
  );
  return r.rows[0]!.id;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'c16561@t'), ('${OTRO_COACH}', 'o16561@t'),
      ('${DOS_BOXEO}', 'a16561@t'), ('${SIN_CONTRATO}', 'b16561@t'), ('${LIBRE}', 'l16561@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'c16561@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${OTRO_COACH}', 'o16561@t', 'Otro', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${DOS_BOXEO}', 'a16561@t', 'Dos Boxeo', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${SIN_CONTRATO}', 'b16561@t', 'Sin contrato', 'ALUMNO', '${COACH}', 'ACTIVA'),
      ('${LIBRE}', 'l16561@t', 'Libre', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
      ('${PLAN_2}', '2 por semana 1656', 2, 1, 1, 20000),
      ('${PLAN_LIBRE}', 'Libre 1656', NULL, 2, 1, 35000);
    INSERT INTO public.contrataciones
      (alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, actividad) VALUES
      ('${DOS_BOXEO}', 'PRESENCIAL', 5, CURRENT_DATE - 1, CURRENT_DATE + 30, 'VIGENTE', '${PLAN_2}', 'BOXEO'),
      ('${LIBRE}', 'PRESENCIAL', 5, CURRENT_DATE - 1, CURRENT_DATE + 30, 'VIGENTE', '${PLAN_LIBRE}', NULL);
  `);
  H.box1 = await crearHorario("BOXEO", 1);
  H.box2 = await crearHorario("BOXEO", 3);
  H.box3 = await crearHorario("BOXEO", 5);
}, 120_000);

describe("GOZS-1656 · asignar_clases_fijas en lote (PGlite)", () => {
  it("GIVEN un plan de 2 por semana WHEN se piden 3 horarios THEN quedan 2 asignadas y 1 fallida con GZ002", async () => {
    const r = await asignarLote(COACH, DOS_BOXEO, [H.box1!, H.box2!, H.box3!]);
    expect(r.asignadas.map((a) => a.horario_id)).toEqual([H.box1, H.box2]);
    expect(r.asignadas.every((a) => a.alumno_id === DOS_BOXEO && a.ya_estaba === false)).toBe(true);
    expect(r.fallidas).toEqual([expect.objectContaining({ horario_id: H.box3, code: "GZ002" })]);
    expect(await filas(DOS_BOXEO)).toEqual([H.box1, H.box2].sort());
  });

  it("GIVEN un reintento con los mismos horarios WHEN se ejecuta THEN fallidas vacío y no se crean filas nuevas", async () => {
    const r = await asignarLote(COACH, DOS_BOXEO, [H.box1!, H.box2!, H.box1!]);
    expect(r.fallidas).toEqual([]);
    expect(r.asignadas.map((a) => [a.horario_id, a.ya_estaba])).toEqual([
      [H.box1, true],
      [H.box2, true],
    ]);
    expect(await filas(DOS_BOXEO)).toEqual([H.box1, H.box2].sort());
  });

  it("GIVEN un alumno sin contratación WHEN se piden horarios THEN todos vuelven en fallidas con GZ004", async () => {
    const r = await asignarLote(COACH, SIN_CONTRATO, [H.box1!, H.box2!]);
    expect(r.asignadas).toEqual([]);
    expect(r.fallidas.map((f) => [f.horario_id, f.code])).toEqual([
      [H.box1, "GZ004"],
      [H.box2, "GZ004"],
    ]);
    expect(await filas(SIN_CONTRATO)).toEqual([]);
  });

  it("GIVEN un plan de membresía y 2 horarios WHEN se asignan en un viaje THEN clases_fijas tiene las 2 filas", async () => {
    const r = await asignarLote(COACH, LIBRE, [H.box1!, H.box3!]);
    expect(r.fallidas).toEqual([]);
    expect(await filas(LIBRE)).toEqual([H.box1, H.box3].sort());
  });

  it("GIVEN un entrenador ajeno WHEN pide horarios THEN 42501 corta toda la llamada", async () => {
    await expect(asignarLote(OTRO_COACH, LIBRE, [H.box2!])).rejects.toMatchObject({ code: "42501" });
    expect(await filas(LIBRE)).toEqual([H.box1, H.box3].sort());
  });

  it("más de 30 horarios en una llamada da 22023", async () => {
    const muchos = Array.from({ length: 31 }, (_, i) => uid(1000 + i));
    await expect(asignarLote(COACH, LIBRE, muchos)).rejects.toMatchObject({ code: "22023" });
  });
});
