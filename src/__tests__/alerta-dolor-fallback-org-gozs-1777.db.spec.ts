import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1777 (auditoría multi-org #13): un alumno sin coach del plan ni coach asignado que reporta
// dolor generaba la alerta para el staff más antiguo de TODA la plataforma (en la práctica, GOZS).
// Ahora el fallback es staff ACTIVO de la org del alumno: HEAD_COACH primero, después COACH.

const uid = (n: number) => `17770000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2); // staff más antiguo de la plataforma
const A_G = uid(3); // alumno de GOZS sin coach
const CO_P = uid(4); // coach de PIRULO, más antiguo que su head coach
const HC_P = uid(5);
const A_P = uid(6); // alumno de PIRULO sin coach
const CO_Q = uid(7); // única persona de staff de QUILMES
const HC_Q = uid(8); // head coach de QUILMES dado de baja
const A_Q = uid(9);
const EJ = uid(100);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
let ORG_QUILMES: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function altaUsuario(id: string, rol: string, org: string, creado: string) {
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, `${id.slice(-4)}@t1777`, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, NULL, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = NULL`,
    [id, `${id.slice(-4)}@t1777`, `Persona ${id.slice(-2)}`, rol],
  );
  await db.query(`UPDATE public.perfiles SET created_at = $2::timestamptz WHERE id = $1`, [id, creado]);
  await db.query(`UPDATE public.organizacion_miembros SET created_at = $2::timestamptz WHERE perfil_id = $1`, [id, creado]);
}

/** El alumno registra, en su propia sesión, una serie con dolor. Devuelve la alerta generada. */
async function reportarDolor(alumno: string, n: number) {
  const ses = uid(200 + n);
  await como(alumno, `INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, volumen_total_kg) VALUES ($1, $2, 40, 500)`, [ses, alumno]);
  await como(
    alumno,
    `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, pain_reported, pain_notes)
     VALUES ($1, $2, 1, 60, 8, true, true, 'Molestia en la rodilla')`,
    [ses, EJ],
  );
  const alerta = await db.query<{ profesor_id: string; org: string }>(
    `SELECT profesor_id::text, organizacion_id::text AS org FROM public.alertas_entrenador
     WHERE alumno_id = $1 AND tipo_alerta = 'DOLOR_ARTICULAR'`,
    [alumno],
  );
  const historial = await db.query<{ org: string }>(
    `SELECT organizacion_id::text AS org FROM public.alumno_historial_dolor WHERE alumno_id = $1`,
    [alumno],
  );
  return { alertas: alerta.rows, historial: historial.rows };
}

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1777')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;
  ORG_QUILMES = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('QUILMES', 'quilmes') AS v`)).rows[0]!.v;

  // El staff de GOZS es el más antiguo de la plataforma: el fallback viejo elegía a HC_G.
  await altaUsuario(HC_G, "ADMIN", ORG_GOZS, "2000-01-01");
  await altaUsuario(A_G, "ALUMNO", ORG_GOZS, "2025-01-01");
  await altaUsuario(CO_P, "ENTRENADOR", ORG_PIRULO, "2010-01-01");
  await altaUsuario(HC_P, "ADMIN", ORG_PIRULO, "2020-01-01");
  await altaUsuario(A_P, "ALUMNO", ORG_PIRULO, "2025-01-01");
  await altaUsuario(HC_Q, "ADMIN", ORG_QUILMES, "2005-01-01");
  await altaUsuario(CO_Q, "ENTRENADOR", ORG_QUILMES, "2015-01-01");
  await altaUsuario(A_Q, "ALUMNO", ORG_QUILMES, "2025-01-01");
  await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [HC_Q]);

  // Ejercicio global (catálogo): visible para cualquier org.
  await db.query(`INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES ($1, 'Sentadilla 1777', NULL)`, [EJ]);
}, 120_000);

describe("GOZS-1777: fallback de la alerta de dolor dentro de la org del alumno", () => {
  it("el escenario parte de alumnos sin coach asignado y en su org", async () => {
    const r = await db.query<{ id: string; org: string; profe: string | null }>(
      `SELECT p.id::text, m.organizacion_id::text AS org, p.profesor_asignado_id::text AS profe
       FROM public.perfiles p JOIN public.organizacion_miembros m ON m.perfil_id = p.id
       WHERE p.id = ANY($1::uuid[]) ORDER BY p.id`,
      [[A_G, A_P, A_Q]],
    );
    expect(r.rows).toEqual([
      { id: A_G, org: ORG_GOZS, profe: null },
      { id: A_P, org: ORG_PIRULO, profe: null },
      { id: A_Q, org: ORG_QUILMES, profe: null },
    ]);
  });

  it("GIVEN un alumno de PIRULO sin coach WHEN reporta dolor THEN la alerta va al head coach de PIRULO (no al staff más antiguo de GOZS)", async () => {
    const { alertas, historial } = await reportarDolor(A_P, 1);
    expect(alertas).toEqual([{ profesor_id: HC_P, org: ORG_PIRULO }]);
    expect(historial).toEqual([{ org: ORG_PIRULO }]);
  });

  it("el head coach de PIRULO ve la alerta y el staff de GOZS no", async () => {
    const hc = await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.alertas_entrenador WHERE alumno_id = $1`, [A_P]);
    const gozs = await como<{ n: number }>(HC_G, `SELECT count(*)::int AS n FROM public.alertas_entrenador WHERE alumno_id = $1`, [A_P]);
    expect(hc.rows[0]!.n).toBe(1);
    expect(gozs.rows[0]!.n).toBe(0);
  });

  it("si el head coach de la org está de baja, la alerta va a un COACH activo de esa org", async () => {
    const { alertas } = await reportarDolor(A_Q, 2);
    expect(alertas).toEqual([{ profesor_id: CO_Q, org: ORG_QUILMES }]);
  });

  it("un alumno de GOZS sin coach sigue yendo al staff de GOZS", async () => {
    const { alertas } = await reportarDolor(A_G, 3);
    expect(alertas).toEqual([{ profesor_id: HC_G, org: ORG_GOZS }]);
  });
});
