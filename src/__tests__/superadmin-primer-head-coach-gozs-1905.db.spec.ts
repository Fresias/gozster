import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1905 · hallazgo en dev: un superadmin sin membresía crea una org y no puede invitar a su primer
// head coach (42501), ni leer el equipo de una org que no es la activa. Tres orgs: GOZS y PIRULO con
// gente, NUEVA recién creada sin head coach.

const uid = (n: number) => `19050000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1); // superadmin sin membresía en ninguna org
const HC_G = uid(2);
const CO_G = uid(3);
const HC_P = uid(6);
const CO_P = uid(8);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
let ORG_NUEVA: string;
let siguiente = 0x500;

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

async function altaUsuario(id: string, rol: string, org: string, email = `${id.slice(-4)}@t1905.test`) {
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, `Persona ${id.slice(-3)}`, rol],
  );
}

const invitar = (sub: string, email: string, rol: string, org: string | null) =>
  como<{ id: string }>(sub, `SELECT public.invitar_miembro_org($1, $2::public.rol_organizacion, false, $3) AS id`, [email, rol, org]);

type Equipo = { total_alumnos: number | null; miembros: Array<{ perfil_id: string; rol: string; alumnos: number | null }> };
const equipo = async (sub: string, org: string) =>
  (await como<{ v: Equipo }>(sub, `SELECT public.listar_equipo_org($1) AS v`, [org]))[0]!.v;

const invitacionesDe = (email: string) =>
  db.query<{ org: string; rol: string; invitado_por: string }>(
    `SELECT organizacion_id AS org, rol::text, invitado_por FROM public.invitaciones WHERE email = $1`,
    [email],
  ).then((r) => r.rows);

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1905.test')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  // El alta de la cuenta lo deja en GOZS por defecto; en dev el superadmin no tiene membresía.
  await db.query(`DELETE FROM public.organizacion_miembros WHERE perfil_id = $1`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`))[0]!.v;
  ORG_NUEVA = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('Ajedrez test', 'ajedrez-test') AS v`))[0]!.v;

  await altaUsuario(HC_G, "ADMIN", ORG_GOZS);
  await altaUsuario(CO_G, "ENTRENADOR", ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", ORG_PIRULO);
  await altaUsuario(CO_P, "ENTRENADOR", ORG_PIRULO);
}, 180_000);

describe("GOZS-1905 · el superadmin invita al primer head coach de una org nueva", () => {
  it("sin membresía ni org activa: la invitación queda en esa org, sin 42501 (Gherkin 1)", async () => {
    const membresia = await db.query(`SELECT 1 FROM public.organizacion_miembros WHERE perfil_id = $1`, [SUPER]);
    expect(membresia.rows).toEqual([]);

    const [{ id }] = (await invitar(SUPER, "primer.head@t1905.test", "HEAD_COACH", ORG_NUEVA)) as [{ id: string }];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await invitacionesDe("primer.head@t1905.test")).toEqual([{ org: ORG_NUEVA, rol: "HEAD_COACH", invitado_por: SUPER }]);
    // El panel la lista como pendiente de esa org.
    const pendientes = await como<{ email: string }>(SUPER, `SELECT email FROM public.listar_invitaciones_org($1)`, [ORG_NUEVA]);
    expect(pendientes).toEqual([{ email: "primer.head@t1905.test" }]);

    // Al aceptar (Edge Function → completar_invitacion_org) queda HEAD_COACH de la org nueva.
    const perfil = uid(siguiente++);
    await altaUsuario(perfil, "ADMIN", ORG_NUEVA, "primer.head@t1905.test");
    const r = await comoServicio<{ rol: string }>(`SELECT public.completar_invitacion_org($1, $2)::text AS rol`, [id, perfil]);
    expect(r[0]!.rol).toBe("HEAD_COACH");
    const m = await db.query(`SELECT organizacion_id AS org, rol::text FROM public.organizacion_miembros WHERE perfil_id = $1`, [perfil]);
    expect(m.rows).toEqual([{ org: ORG_NUEVA, rol: "HEAD_COACH" }]);
  });

  it("con otra org activa, invita a la que pasa en p_organizacion_id (no a la activa)", async () => {
    const otra = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('Otra nueva', 'otra-nueva') AS v`))[0]!.v;
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    try {
      await invitar(SUPER, "head.otra@t1905.test", "HEAD_COACH", otra);
      expect(await invitacionesDe("head.otra@t1905.test")).toEqual([{ org: otra, rol: "HEAD_COACH", invitado_por: SUPER }]);
    } finally {
      await db.query(`DELETE FROM private.superadmin_org_activa WHERE user_id = $1`, [SUPER]);
    }
  });

  it("una org inexistente se rechaza como dato inválido", async () => {
    expect(await error(invitar(SUPER, "nadie@t1905.test", "HEAD_COACH", uid(0xdead)))).toMatch(/^22023:Organización inexistente/);
  });
});

describe("GOZS-1905 · no se abre a otros roles (aislamiento con dos orgs)", () => {
  it("TRAMPA: head coach y coach de otra org reciben 42501 con p_organizacion_id ajeno; no se crea nada", async () => {
    expect(await error(invitar(HC_P, "cruce.hc@t1905.test", "COACH", ORG_GOZS))).toMatch(/^42501:Solo podés invitar a tu organización/);
    expect(await error(invitar(HC_P, "cruce.hc2@t1905.test", "HEAD_COACH", ORG_NUEVA))).toMatch(/^42501:/);
    expect(await error(invitar(CO_P, "cruce.co@t1905.test", "ALUMNO", ORG_GOZS))).toMatch(/^42501:/);
    expect(await error(invitar(HC_G, "cruce.hcg@t1905.test", "HEAD_COACH", ORG_NUEVA))).toMatch(/^42501:/);
    const r = await db.query(`SELECT 1 FROM public.invitaciones WHERE email LIKE 'cruce.%'`);
    expect(r.rows).toEqual([]);
  });

  it("el head coach de otra org no ve las invitaciones que el superadmin mandó a una org ajena", async () => {
    await invitar(SUPER, "oculta@t1905.test", "HEAD_COACH", (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('Oculta', 'oculta') AS v`))[0]!.v);
    expect(await como(HC_P, `SELECT 1 FROM public.invitaciones WHERE email = 'oculta@t1905.test'`)).toEqual([]);
    expect(await como(HC_G, `SELECT 1 FROM public.listar_invitaciones_org(NULL) WHERE email = 'oculta@t1905.test'`)).toEqual([]);
  });

  it("el head coach sigue invitando a su org como antes (con y sin p_organizacion_id)", async () => {
    await invitar(HC_P, "coach.pirulo@t1905.test", "COACH", null);
    await invitar(HC_P, "coach2.pirulo@t1905.test", "HEAD_COACH", ORG_PIRULO);
    expect(await invitacionesDe("coach.pirulo@t1905.test")).toEqual([{ org: ORG_PIRULO, rol: "COACH", invitado_por: HC_P }]);
    expect(await invitacionesDe("coach2.pirulo@t1905.test")).toEqual([{ org: ORG_PIRULO, rol: "HEAD_COACH", invitado_por: HC_P }]);
  });
});

describe("GOZS-1905 · el superadmin ve el equipo de una org que no es la activa (Gherkin 3)", () => {
  it("sin org activa: lista los miembros de GOZS sin 403", async () => {
    const e = await equipo(SUPER, ORG_GOZS);
    const ids = e.miembros.map((m) => m.perfil_id);
    expect(ids).toEqual(expect.arrayContaining([HC_G, CO_G]));
    expect(e.miembros.find((m) => m.perfil_id === CO_G)).toMatchObject({ rol: "COACH", alumnos: null });
    // Fuera de la org activa la RLS no le muestra perfiles: los conteos van NULL, no 0.
    expect(e.total_alumnos).toBeNull();
  });

  it("con PIRULO activa: lee GOZS sin 403 y PIRULO con sus conteos", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    try {
      const gozs = await equipo(SUPER, ORG_GOZS);
      expect(gozs.miembros.map((m) => m.perfil_id)).toEqual(expect.arrayContaining([HC_G, CO_G]));
      expect(gozs.miembros.map((m) => m.perfil_id)).not.toContain(HC_P);
      const pirulo = await equipo(SUPER, ORG_PIRULO);
      expect(pirulo.miembros.map((m) => m.perfil_id).sort()).toEqual([HC_P, CO_P].sort());
      expect(pirulo.total_alumnos).toBe(0);
    } finally {
      await db.query(`DELETE FROM private.superadmin_org_activa WHERE user_id = $1`, [SUPER]);
    }
  });

  it("una org nueva sin miembros devuelve la lista vacía, no 403", async () => {
    const vacia = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('Vacía', 'vacia') AS v`))[0]!.v;
    expect((await equipo(SUPER, vacia)).miembros).toEqual([]);
  });

  it("head coach y coach de otra org siguen recibiendo 42501", async () => {
    expect(await error(equipo(HC_P, ORG_GOZS))).toMatch(/^42501:/);
    expect(await error(equipo(CO_G, ORG_GOZS))).toMatch(/^42501:/);
  });
});
