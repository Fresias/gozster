import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1561 (B1 de T08): el directorio de /studio marcaba "Sin rutina" y "Sin entrenar +7 días" a un
// alumno con rutina vigente que entrenó hoy, y "Sin entrenar" marcaba 1 con 0 alumnos.
// Este spec prueba la base: la proyección trae la rutina vigente (también si se asigna después) y
// `obtener_kpis_negocio.sin_entrenar_7d_ids` solo lista alumnos que ve quien consulta.

const uid = (n: number) => `15610000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN_DUAL = uid(1); // ADMIN que también entrena y nunca registró sesión (como en gozster-dev)
const COACH_X = uid(2); // ENTRENADOR con el alumno X
const COACH_VACIO = uid(3); // ENTRENADOR con 0 alumnos
const ALUMNO_X = uid(4);
const ALUMNO_Y = uid(5); // alumno de COACH_X sin entrenar hace 10 días
// Altas de hace 30 días: desde GOZS-1570 un alta reciente que nunca entrenó no cuenta como «Sin entrenar».
const PLAN_X = uid(6);
const SESION_X = uid(7);

// GOZS-1812: obtener_kpis_negocio() usa la fecha de Buenos Aires; CURRENT_DATE (UTC en CI) no coincide entre 00 y 03 UTC.
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

type Rol = "authenticated";
let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" as Rol }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

const sinEntrenar = async (sub: string) =>
  (
    await como<{ ids: string[] }>(
      sub,
      `SELECT sin_entrenar_7d_ids AS ids FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY})::date, ${HOY})`,
    )
  ).rows[0]!.ids;

type Fila = { id: string; plan_activo: { id: string; nombre: string } | null };
const filasDirectorio = async (sub: string) =>
  (
    await como<{ v: { filas: Fila[] } }>(
      sub,
      `SELECT public.vista_alumnos(NULL, 50, '{"pestana":"activos"}'::jsonb) AS v`,
    )
  ).rows[0]!.v.filas;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${ADMIN_DUAL}', 'admin1561@t'), ('${COACH_X}', 'coachx1561@t'), ('${COACH_VACIO}', 'vacio1561@t'),
      ('${ALUMNO_X}', 'x1561@t'), ('${ALUMNO_Y}', 'y1561@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, tambien_entrena, estado_membresia, estado_cuenta, ultimo_entreno_at, created_at) VALUES
      ('${ADMIN_DUAL}', 'admin1561@t', 'Admin Dual', 'ADMIN', NULL, true, 'ACTIVA', 'ACTIVO', NULL, now() - interval '30 days'),
      ('${COACH_X}', 'coachx1561@t', 'Coach X', 'ENTRENADOR', NULL, false, 'ACTIVA', 'ACTIVO', NULL, now() - interval '30 days'),
      ('${COACH_VACIO}', 'vacio1561@t', 'Coach Vacio', 'ENTRENADOR', NULL, false, 'ACTIVA', 'ACTIVO', NULL, now() - interval '30 days'),
      ('${ALUMNO_X}', 'x1561@t', 'Alumno X', 'ALUMNO', '${COACH_X}', false, 'ACTIVA', 'ACTIVO', NULL, now() - interval '30 days'),
      ('${ALUMNO_Y}', 'y1561@t', 'Alumno Y', 'ALUMNO', '${COACH_X}', false, 'ACTIVA', 'ACTIVO', now() - interval '10 days', now() - interval '30 days')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, tambien_entrena = EXCLUDED.tambien_entrena,
      estado_membresia = EXCLUDED.estado_membresia, estado_cuenta = EXCLUDED.estado_cuenta,
      ultimo_entreno_at = EXCLUDED.ultimo_entreno_at, created_at = EXCLUDED.created_at;
  `);
}, 120_000);

describe("GOZS-1561 · directorio y KPIs de alumnos (PGlite)", () => {
  it("GIVEN X con rutina asignada después del alta WHEN el entrenador lee el directorio THEN la fila trae la rutina vigente", async () => {
    const antes = (await filasDirectorio(COACH_X)).find((f) => f.id === ALUMNO_X);
    expect(antes?.plan_activo).toBeNull();

    // Asignar la rutina refresca la proyección por trigger (sin esperar al cron nocturno).
    await db.exec(`
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado)
      VALUES ('${PLAN_X}', '${COACH_X}', '${ALUMNO_X}', 'Fuerza 1561', 'ACTIVO');
    `);
    const despues = (await filasDirectorio(COACH_X)).find((f) => f.id === ALUMNO_X);
    expect(despues?.plan_activo).toEqual({ id: PLAN_X, nombre: "Fuerza 1561" });
  });

  it("GIVEN X registra una sesión hoy WHEN el entrenador pide los KPIs THEN «Sin entrenar +7 días» no cuenta a X", async () => {
    expect(await sinEntrenar(COACH_X)).toContain(ALUMNO_X);
    await db.exec(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, duracion_minutos, estado)
      VALUES ('${SESION_X}', '${ALUMNO_X}', now(), 50, 'COMPLETADA');
    `);
    const ids = await sinEntrenar(COACH_X);
    expect(ids).not.toContain(ALUMNO_X);
    // Sigue contando a su alumno sin entrenar hace 10 días.
    expect(ids).toContain(ALUMNO_Y);
  });

  it("TRAMPA: un ENTRENADOR con alumnos no ve en «Sin entrenar» a alumnos que no son suyos (ADMIN dual)", async () => {
    // Antes de GOZS-1561 la lista era de todo el gimnasio e incluía al ADMIN de rol dual.
    expect(await sinEntrenar(COACH_X)).toEqual([ALUMNO_Y]);
  });

  it("GIVEN un ENTRENADOR con 0 alumnos WHEN pide los KPIs THEN «Sin entrenar» está vacío y su directorio no tiene filas", async () => {
    expect(await sinEntrenar(COACH_VACIO)).toEqual([]);
    expect(await filasDirectorio(COACH_VACIO)).toEqual([]);
    const conteo = (
      await como<{ c: { todos: number; activos: number } }>(
        COACH_VACIO,
        `SELECT public.contar_alumnos('{"pestana":"activos"}'::jsonb) AS c`,
      )
    ).rows[0]!.c;
    expect(conteo.todos).toBe(0);
    expect(conteo.activos).toBe(0);
  });

  it("el ADMIN sigue viendo a todos los alumnos sin entrenar (incluido él mismo si entrena)", async () => {
    expect([...(await sinEntrenar(ADMIN_DUAL))].sort()).toEqual([ADMIN_DUAL, ALUMNO_Y].sort());
  });
});
