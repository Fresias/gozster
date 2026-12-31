import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1778 · Edge Functions multi-org sobre Postgres real (PGlite):
// las funciones resuelven la org de quien llama con public.mi_organizacion() y su JWT, que es lo que
// prueba este spec. La membresía cruda (lo que leían antes) da otra respuesta para el superadmin con
// org activa y para un head coach en BAJA.

const uid = (n: number) => `17780000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_P = uid(2);
const ALUMNO_NUEVO = uid(3);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

/** Lo que llama la Edge Function: rpc("mi_organizacion") con el JWT del llamante. */
const miOrganizacion = async (sub: string) =>
  (await como<{ v: string | null }>(sub, `SELECT public.mi_organizacion()::text AS v`)).rows[0]!.v;

/** Lo que leía antes alta-alumno-directa: la membresía ACTIVO del llamante, con service_role. */
const membresiaActiva = async (id: string) =>
  (
    await db.query<{ o: string }>(
      `SELECT organizacion_id::text AS o FROM public.organizacion_miembros WHERE perfil_id = $1 AND estado = 'ACTIVO'`,
      [id],
    )
  ).rows[0]?.o ?? null;

/** Alta como la hace la Edge Function: auth.users con app_metadata y después el perfil (service_role). */
async function alta(id: string, rol: string, profesor: string | null, org: string | null) {
  const email = `${id.slice(-4)}@t1778`;
  const meta = org ? { rol, organizacion_id: org } : { rol };
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [id, email, JSON.stringify(meta)]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
    [id, email, `Persona ${id.slice(-2)}`, rol, profesor],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id::text AS id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  // Gabriel: superadmin y miembro de GOZS
  await alta(SUPER, "ADMIN", null, null);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  // Candado abierto, como en la verificación en dev
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo')::text AS v`)).rows[0]!.v;
  await alta(HC_P, "ADMIN", null, ORG_PIRULO);
}, 120_000);

describe("GOZS-1778 · alta-alumno-directa resuelve la org con mi_organizacion()", () => {
  it("GIVEN Gabriel con org activa PIRULO WHEN da de alta un alumno THEN queda en PIRULO", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    // Escenario trampa: la membresía cruda lo manda a GOZS; mi_organizacion() respeta la org activa.
    expect(await membresiaActiva(SUPER)).toBe(ORG_GOZS);
    const org = await miOrganizacion(SUPER);
    expect(org).toBe(ORG_PIRULO);

    // La función pasa esa org en app_metadata.organizacion_id al crear el usuario, antes del perfil.
    await alta(ALUMNO_NUEVO, "ALUMNO", SUPER, org);
    const m = await db.query<{ o: string; rol: string; estado: string }>(
      `SELECT organizacion_id::text AS o, rol::text AS rol, estado FROM public.organizacion_miembros WHERE perfil_id = $1`,
      [ALUMNO_NUEVO],
    );
    expect(m.rows).toEqual([{ o: ORG_PIRULO, rol: "ALUMNO", estado: "ACTIVO" }]);
  });

  it("el head coach de PIRULO da de alta en PIRULO (sin org activa de superadmin)", async () => {
    expect(await miOrganizacion(HC_P)).toBe(ORG_PIRULO);
  });
});

describe("GOZS-1778 · resetear-password-alumno exige membresía ACTIVO", () => {
  it("GIVEN un head coach de PIRULO con membresía en BAJA THEN no tiene org (la función rechaza el reset)", async () => {
    await db.query(
      `UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`,
      [HC_P],
    );
    // Su perfil sigue siendo ADMIN: sin el chequeo de org activa, el rol solo lo dejaba pasar.
    expect((await db.query<{ rol: string }>(`SELECT rol::text AS rol FROM public.perfiles WHERE id = $1`, [HC_P])).rows[0]!.rol).toBe("ADMIN");
    expect(await miOrganizacion(HC_P)).toBeNull();
    expect(await membresiaActiva(HC_P)).toBeNull();
  });
});

describe("GOZS-1778 · registro público cerrado", () => {
  it("config.toml deja enable_signup = false en [auth] (las altas van por la Edge Function con service_role)", () => {
    const toml = fs.readFileSync(path.join(process.cwd(), "supabase", "config.toml"), "utf-8");
    const auth = toml.split(/^\[auth\]\s*$/m)[1]!.split(/^\[/m)[0]!;
    expect(auth).toMatch(/^enable_signup = false$/m);
  });

  // Con dos o más orgs activas, org_por_defecto() ya no inventa GOZS (GOZS-1788): quien se registra
  // sin invitación no queda como alumno de ninguna org. Con una sola org activa caería en esa: por eso
  // además se cierra el registro público.
  it("GIVEN registro sin invitación (sin org en app_metadata) THEN no queda como alumno de GOZS", async () => {
    const intruso = uid(9);
    await alta(intruso, "ALUMNO", null, null);
    const m = await db.query<{ o: string; rol: string }>(
      `SELECT organizacion_id::text AS o, rol::text AS rol FROM public.organizacion_miembros WHERE perfil_id = $1`,
      [intruso],
    );
    expect(m.rows).toEqual([]);
  });
});
