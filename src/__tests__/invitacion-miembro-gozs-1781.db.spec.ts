import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { generarToken, hashToken, ROL_PERFIL, type RolOrganizacion } from "../../supabase/functions/invitacion-miembro/handler";

// GOZS-1781 · las escrituras exactas de la Edge Function invitacion-miembro contra la base migrada:
// enviar (invitar_miembro_org con el JWT de quien invita + UPDATE del hash como service_role) y aceptar
// (búsqueda por hash, alta en auth.users con la org en app_metadata — el trigger crea perfil y
// membresía, sin insertar el perfil a mano — y completar_invitacion_org). Dos orgs: GOZS y PIRULO.

const uid = (n: number) => `17810000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3);
const HC_P = uid(4);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
let siguiente = 0x100;

type Fila = Record<string, unknown>;

async function como<T extends Fila = Fila>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.exec(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

async function comoServicio<T extends Fila = Fila>(sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "service_role" })]);
    await tx.exec(`SET LOCAL ROLE service_role`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

async function error(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return `${err.code}:${err.message}`;
  }
}

/** Cuenta existente (staff de cada org). */
async function altaStaff(id: string, rol: string, org: string | null) {
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, `${id.slice(-4)}@t1781.test`, JSON.stringify(org ? { rol, organizacion_id: org } : { rol }),
  ]);
  await db.query(`UPDATE public.perfiles SET rol = $2::public.rol_usuario WHERE id = $1`, [id, rol]);
}

/** enviar: invitar_miembro_org con el JWT de quien invita y el hash guardado como lo guarda index.ts. */
async function enviar(sub: string, email: string, rol: RolOrganizacion) {
  const [{ id }] = (await como<{ id: string }>(sub, `SELECT public.invitar_miembro_org($1, $2::public.rol_organizacion, false, NULL) AS id`, [email, rol])) as [{ id: string }];
  const token = generarToken();
  const escritas = await comoServicio(
    `UPDATE public.invitaciones SET token_hash = $2 WHERE id = $1 AND estado = 'PENDIENTE' AND token_hash IS NULL RETURNING id`,
    [id, await hashToken(token)],
  );
  expect(escritas).toHaveLength(1);
  return { id, token };
}

const porHash = async (token: string) =>
  (await comoServicio<{ id: string; organizacion_id: string; email: string; rol: RolOrganizacion; estado: string }>(
    `SELECT id, organizacion_id, email, rol::text AS rol, estado FROM public.invitaciones WHERE token_hash = $1`,
    [await hashToken(token)],
  ))[0] ?? null;

/** aceptar: alta en auth.users como createUser (solo metadata; el trigger crea perfil y membresía) y completar. */
async function aceptar(token: string, nombre: string) {
  const inv = await porHash(token);
  if (!inv || inv.estado !== "PENDIENTE") return null;
  const id = uid(siguiente++);
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data) VALUES ($1, $2, $3, $4)`, [
    id,
    inv.email,
    JSON.stringify({ rol: ROL_PERFIL[inv.rol], organizacion_id: inv.organizacion_id }),
    JSON.stringify({ nombre_completo: nombre }),
  ]);
  const [{ rol }] = (await comoServicio<{ rol: string }>(`SELECT public.completar_invitacion_org($1, $2)::text AS rol`, [inv.id, id])) as [{ rol: string }];
  return { id, rol, invitacionId: inv.id };
}

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1781.test')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`))[0]!.v;
  await altaStaff(HC_G, "ADMIN", ORG_GOZS);
  await altaStaff(CO_G, "ENTRENADOR", ORG_GOZS);
  await altaStaff(HC_P, "ADMIN", ORG_PIRULO);
}, 180_000);

describe("GOZS-1781 · invitación de punta a punta en la base", () => {
  it("Gherkin 1: el head coach invita como COACH y, al aceptar con nombre y contraseña, queda COACH solo en GOZS", async () => {
    const { id, token } = await enviar(HC_G, "nora.coach@t1781.test", "COACH");
    const r = await aceptar(token, "Nora Coach");
    expect(r).toMatchObject({ rol: "COACH", invitacionId: id });

    const m = await db.query<{ org: string; rol: string }>(`SELECT organizacion_id AS org, rol::text FROM public.organizacion_miembros WHERE perfil_id = $1`, [r!.id]);
    expect(m.rows).toEqual([{ org: ORG_GOZS, rol: "COACH" }]);
    const p = await db.query<{ rol: string; nombre: string; email: string }>(`SELECT rol::text, nombre_completo AS nombre, email FROM public.perfiles WHERE id = $1`, [r!.id]);
    expect(p.rows[0]).toEqual({ rol: "ENTRENADOR", nombre: "Nora Coach", email: "nora.coach@t1781.test" });
    // Aislamiento: el head coach de GOZS lo ve en su equipo; el de PIRULO no.
    expect(await como(HC_G, `SELECT perfil_id FROM public.organizacion_miembros WHERE perfil_id = $1`, [r!.id])).toHaveLength(1);
    expect(await como(HC_P, `SELECT perfil_id FROM public.organizacion_miembros WHERE perfil_id = $1`, [r!.id])).toEqual([]);
  });

  it("TRAMPA Gherkin 2: el token es de un solo uso; usado, vencido o ajeno no encuentra invitación pendiente", async () => {
    const { token } = await enviar(HC_G, "un.uso@t1781.test", "COACH");
    expect(await aceptar(token, "Primera")).not.toBeNull();
    // completar borró el hash: el mismo token ya no apunta a nada.
    expect(await porHash(token)).toBeNull();
    expect(await aceptar(token, "Segunda")).toBeNull();

    const vencida = await enviar(HC_G, "vencida@t1781.test", "ALUMNO");
    await db.query(`UPDATE public.invitaciones SET expira_at = now() - interval '1 minute' WHERE id = $1`, [vencida.id]);
    // La Edge Function la rechaza por fecha; aunque la saltee, la base también.
    const fila = await porHash(vencida.token);
    expect(fila?.estado).toBe("PENDIENTE");
    const cuenta = uid(siguiente++);
    await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, 'vencida@t1781.test', $2)`, [
      cuenta, JSON.stringify({ rol: "ALUMNO", organizacion_id: ORG_GOZS }),
    ]);
    expect(await error(comoServicio(`SELECT public.completar_invitacion_org($1, $2)`, [vencida.id, cuenta]))).toMatch(/^22023:/);

    expect(await porHash(generarToken())).toBeNull();
  });

  it("el hash no lo escribe ni lo lee quien invita: solo la Edge Function con service_role", async () => {
    const { id } = await enviar(HC_G, "sin.hash@t1781.test", "COACH");
    expect(await error(como(HC_G, `UPDATE public.invitaciones SET token_hash = 'x' WHERE id = $1`, [id]))).toMatch(/^42501:/);
    expect(await error(como(HC_G, `SELECT token_hash FROM public.invitaciones WHERE id = $1`, [id]))).toMatch(/^42501:/);
    expect(await error(como(HC_G, `SELECT public.completar_invitacion_org($1, $2)`, [id, HC_G]))).toMatch(/^42501:/);
  });

  it("enviar respeta la org de quien actúa: un COACH solo invita alumnos (asignados a él) y PIRULO no invita a GOZS", async () => {
    expect(await error(enviar(CO_G, "x.coach@t1781.test", "COACH"))).toMatch(/^42501:/);
    const { token } = await enviar(CO_G, "alumno.de.coach@t1781.test", "ALUMNO");
    const r = await aceptar(token, "Ale Alumno");
    const p = await db.query<{ prof: string }>(`SELECT profesor_asignado_id AS prof FROM public.perfiles WHERE id = $1`, [r!.id]);
    expect(p.rows[0]!.prof).toBe(CO_G);
    // Al aceptar el alumno de un coach, el head coach recibe push genérico (solo destinatario y tipo) y aviso con nombres.
    const push = await db.query<Fila>(`SELECT destinatario_id, tipo FROM public.push_cola WHERE destinatario_id = $1 AND tipo = 'ALTA_ALUMNO'`, [HC_G]);
    expect(push.rows.length).toBeGreaterThan(0);
    const avisos = await como<{ alumno_nombre: string; monto_pendiente: unknown }>(HC_G, `SELECT alumno_nombre, monto_pendiente FROM public.listar_avisos_alta_alumno()`);
    expect(avisos).toContainEqual({ alumno_nombre: "Ale Alumno", monto_pendiente: null }); // sin precio: null, nunca $0

    expect(await error(como(HC_P, `SELECT public.invitar_miembro_org('y@t1781.test', 'COACH', false, $1)`, [ORG_GOZS]))).toMatch(/^42501:/);
  });
});
