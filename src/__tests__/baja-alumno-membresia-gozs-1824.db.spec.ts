import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1824 (H3 de GOZS-1819, opción a): la baja de un alumno marca su membresía BAJA con fecha_baja;
// la reactivación la vuelve a ACTIVO. El coach asignado de la org de origen sigue viendo su historial.

const uid = (n: number) => `18240000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const MIGRACION = "20261231261000_baja_alumno_membresia_org.sql";

let db: PGlite;
let siguiente = 0x100;
let nOrg = 0;

type Fila = Record<string, unknown>;

async function como<T extends Fila = Fila>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.exec(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

async function altaUsuario(rol: "ADMIN" | "ENTRENADOR" | "ALUMNO", org: string, profesor: string | null = null) {
  const id = uid(siguiente++);
  const email = `${id.slice(-4)}@t1824.test`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
    [id, email, `Ficticio ${id.slice(-4)}`, rol, profesor],
  );
  return id;
}

/** Org ficticia con un head coach, un coach y un alumno asignado al coach (con una sesión registrada). */
async function orgCon() {
  nOrg += 1;
  const org = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion($1, $2) AS v`, [`Org ${nOrg}`, `org-1824-${nOrg}`]))[0]!.v;
  const hc = await altaUsuario("ADMIN", org);
  const coach = await altaUsuario("ENTRENADOR", org);
  const alumno = await altaUsuario("ALUMNO", org, coach);
  await db.query(`INSERT INTO public.registro_sesiones (alumno_id, duracion_minutos, volumen_total_kg) VALUES ($1, 40, 800)`, [alumno]);
  return { org, hc, coach, alumno };
}

async function miembro(perfil: string) {
  return (await db.query<{ estado: string; fecha_baja: string | null; organizacion_id: string }>(
    `SELECT estado, fecha_baja::text, organizacion_id::text FROM public.organizacion_miembros WHERE perfil_id = $1`, [perfil])).rows[0]!;
}
async function perfil(id: string) {
  return (await db.query<{ estado_cuenta: string; fecha_baja: string | null }>(
    `SELECT estado_cuenta, fecha_baja::text FROM public.perfiles WHERE id = $1`, [id])).rows[0]!;
}
const darDeBaja = (hc: string, alumno: string) =>
  como(hc, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [alumno]);
const reactivar = (hc: string, alumno: string) =>
  como(hc, `UPDATE public.perfiles SET estado_cuenta = 'ACTIVO' WHERE id = $1`, [alumno]);

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1824.test')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
}, 180_000);

describe("GOZS-1824 · baja de alumno → membresía BAJA", () => {
  it("GIVEN un alumno activo WHEN el head coach le da de baja THEN membresía BAJA con la fecha_baja del perfil", async () => {
    const { hc, alumno } = await orgCon();
    expect(await miembro(alumno)).toMatchObject({ estado: "ACTIVO", fecha_baja: null });

    await darDeBaja(hc, alumno);

    const p = await perfil(alumno);
    const m = await miembro(alumno);
    expect(p.estado_cuenta).toBe("BAJA_ADMINISTRATIVA");
    expect(p.fecha_baja).not.toBeNull();
    expect(m.estado).toBe("BAJA");
    expect(m.fecha_baja).toBe(p.fecha_baja);
  });

  it("GIVEN un alumno de baja WHEN se reactiva THEN la membresía vuelve a ACTIVO sin fecha_baja", async () => {
    const { hc, alumno } = await orgCon();
    await darDeBaja(hc, alumno);
    await reactivar(hc, alumno);

    expect(await perfil(alumno)).toMatchObject({ estado_cuenta: "ACTIVO", fecha_baja: null });
    expect(await miembro(alumno)).toMatchObject({ estado: "ACTIVO", fecha_baja: null });
  });

  it("GIVEN 2 orgs ficticias WHEN se da de baja un alumno de una THEN la otra no cambia", async () => {
    const a = await orgCon();
    const b = await orgCon();
    const antes = (await db.query(`SELECT perfil_id, estado, fecha_baja, updated_at FROM public.organizacion_miembros WHERE organizacion_id = $1 ORDER BY perfil_id`, [b.org])).rows;

    await darDeBaja(a.hc, a.alumno);

    expect((await miembro(a.alumno)).estado).toBe("BAJA");
    const despues = (await db.query(`SELECT perfil_id, estado, fecha_baja, updated_at FROM public.organizacion_miembros WHERE organizacion_id = $1 ORDER BY perfil_id`, [b.org])).rows;
    expect(despues).toEqual(antes);
    // Un head coach de otra org no puede dar de baja al alumno ajeno (la RLS de perfiles lo frena).
    await darDeBaja(a.hc, b.alumno);
    expect(await miembro(b.alumno)).toMatchObject({ estado: "ACTIVO", fecha_baja: null });
  });

  it("solo la membresía de rol ALUMNO: la de un coach no se toca por estado_cuenta", async () => {
    const { coach } = await orgCon();
    await db.query(`UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [coach]);
    expect(await miembro(coach)).toMatchObject({ estado: "ACTIVO", fecha_baja: null });
  });
});

describe("GOZS-1824 · el historial sigue visible para el coach de origen (decisión b)", () => {
  it("el coach asignado ve al alumno de baja y sus sesiones; un coach de otra org no", async () => {
    const { hc, coach, alumno } = await orgCon();
    const otra = await orgCon();
    await darDeBaja(hc, alumno);
    expect((await miembro(alumno)).estado).toBe("BAJA");

    const perfilVisto = await como<{ id: string }>(coach, `SELECT id FROM public.perfiles WHERE id = $1`, [alumno]);
    expect(perfilVisto).toEqual([{ id: alumno }]);
    const sesiones = await como<{ n: number }>(coach, `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id = $1`, [alumno]);
    expect(sesiones[0]!.n).toBe(1);
    const enConjunto = await como<{ ok: boolean }>(coach, `SELECT $1::uuid IN (SELECT private.mis_alumnos()) AS ok`, [alumno]);
    expect(enConjunto[0]!.ok).toBe(true);

    const ajeno = await como<{ n: number }>(otra.coach, `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id = $1`, [alumno]);
    expect(ajeno[0]!.n).toBe(0);
  });
});

describe("GOZS-1824 · backfill", () => {
  it("GIVEN alumnos de baja previos con membresía ACTIVO WHEN la migración corre dos veces THEN queda BAJA una sola vez", async () => {
    const { alumno } = await orgCon();
    // Estado previo a la migración: perfil de baja con la membresía todavía activa.
    await db.exec(`SET session_replication_role = replica`);
    await db.query(`UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA', fecha_baja = '2026-11-02T10:00:00Z' WHERE id = $1`, [alumno]);
    await db.exec(`SET session_replication_role = origin`);
    expect((await miembro(alumno)).estado).toBe("ACTIVO");

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf8");
    await db.exec(sql);
    const primera = await miembro(alumno);
    expect(primera.estado).toBe("BAJA");
    expect(primera.fecha_baja).toBe((await perfil(alumno)).fecha_baja);

    const updatedAt = (await db.query<{ u: string }>(`SELECT updated_at::text AS u FROM public.organizacion_miembros WHERE perfil_id = $1`, [alumno])).rows[0]!.u;
    await db.exec(sql);
    expect(await miembro(alumno)).toEqual(primera);
    const updatedAt2 = (await db.query<{ u: string }>(`SELECT updated_at::text AS u FROM public.organizacion_miembros WHERE perfil_id = $1`, [alumno])).rows[0]!.u;
    expect(updatedAt2).toBe(updatedAt);
  });
});
