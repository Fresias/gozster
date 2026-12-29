import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1783 (ADR-008 §2.5, fila 11): solo el head coach reasigna un alumno. Un COACH que transfiere el
// chat solo cambia el responsable; el destino tiene que ser coach ACTIVO de la misma org. Dos orgs.

const uid = (n: number) => `17830000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3); // titular de A1
const CO2_G = uid(4); // destino de la transferencia
const APOYO_G = uid(5); // apoyo de A1
const BAJA_G = uid(6); // coach de GOZS dado de baja
const A1 = uid(7);
const A2 = uid(8); // otro alumno de GOZS, de CO2_G
const HC_P = uid(9);
const CO_P = uid(10); // coach de PIRULO
const A_P = uid(11);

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

async function codigoDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? "sin-codigo";
  }
  return "ok";
}

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string) {
  const email = `${id.slice(-4)}@t1783`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
    [id, email, `Persona ${id.slice(-2)}`, rol, profesor],
  );
}

const TRANSFERIR = `SELECT (public.transferir_conversacion_gozs($1, $2, 'cobertura')).responsable_id AS r`;

async function conversacionDe(alumno: string): Promise<string> {
  return (await como<{ r: string }>(alumno, `SELECT public.obtener_o_crear_conversacion($1) AS r`, [alumno])).rows[0]!.r;
}

async function vinculo(alumno: string) {
  return (
    await db.query<{ asignado: string | null; apoyo: string | null; responsable: string }>(
      `SELECT p.profesor_asignado_id AS asignado, p.profesor_apoyo_id AS apoyo, c.responsable_id AS responsable
       FROM public.perfiles p JOIN public.conversaciones c ON c.alumno_id = p.id WHERE p.id = $1`,
      [alumno],
    )
  ).rows[0]!;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1783')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(CO2_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(APOYO_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(BAJA_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS);
  await altaUsuario(A2, "ALUMNO", CO2_G, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO);
  await altaUsuario(A_P, "ALUMNO", CO_P, ORG_PIRULO);

  await db.query(`UPDATE public.perfiles SET profesor_apoyo_id = $1 WHERE id = $2`, [APOYO_G, A1]);
  await db.query(
    `UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`,
    [BAJA_G],
  );
}, 120_000);

describe("GOZS-1783 · transferir_conversacion_gozs: solo el head coach reasigna", () => {
  it("fixture: membresías y org de cada persona", async () => {
    const r = await db.query<{ perfil_id: string; organizacion_id: string; rol: string; estado: string }>(
      `SELECT perfil_id, organizacion_id, rol::text, estado FROM public.organizacion_miembros WHERE perfil_id = ANY($1::uuid[])`,
      [[CO_G, CO2_G, BAJA_G, CO_P, HC_G]],
    );
    const de = Object.fromEntries(r.rows.map((m) => [m.perfil_id, m]));
    expect(de[CO_G]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "COACH", estado: "ACTIVO" });
    expect(de[CO2_G]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "COACH", estado: "ACTIVO" });
    expect(de[HC_G]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "HEAD_COACH", estado: "ACTIVO" });
    expect(de[BAJA_G]).toMatchObject({ organizacion_id: ORG_GOZS, estado: "BAJA" });
    expect(de[CO_P]).toMatchObject({ organizacion_id: ORG_PIRULO, rol: "COACH", estado: "ACTIVO" });
  });

  it("COACH titular transfiere a otro coach de su org: cambia el responsable y el alumno conserva titular y apoyo", async () => {
    const conv = await conversacionDe(A1);
    const r = await como<{ r: string }>(CO_G, TRANSFERIR, [conv, CO2_G]);
    expect(r.rows[0]!.r).toBe(CO2_G);
    expect(await vinculo(A1)).toEqual({ asignado: CO_G, apoyo: APOYO_G, responsable: CO2_G });

    // Queda en la auditoría como siempre.
    const aud = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.auditoria_cambios
       WHERE entidad = 'conversaciones' AND entidad_id = $1 AND accion = 'TRANSFERENCIA_RESPONSABLE' AND usuario_id = $2`,
      [conv, CO_G],
    );
    expect(aud.rows[0]!.n).toBe(1);
  });

  it("el coach que recibe el chat (sin ser titular) lee, contesta y marca leídos los mensajes", async () => {
    const conv = await conversacionDe(A1);
    await como(A1, `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1, $2, 'hola coach')`, [conv, A1]);

    const leidos = await como<{ n: number }>(CO2_G, `SELECT count(*)::int AS n FROM public.mensajes WHERE conversacion_id = $1`, [conv]);
    expect(leidos.rows[0]!.n).toBe(1);
    expect(
      await codigoDe(
        como(CO2_G, `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1, $2, 'te cubro yo')`, [conv, CO2_G]),
      ),
    ).toBe("ok");
    expect(await codigoDe(como(CO2_G, `SELECT public.marcar_mensajes_leidos($1)`, [conv]))).toBe("ok");
    const delAlumno = await db.query<{ leido: boolean }>(
      `SELECT leido FROM public.mensajes WHERE conversacion_id = $1 AND remitente_id = $2`,
      [conv, A1],
    );
    expect(delAlumno.rows[0]!.leido).toBe(true);
    // El responsable no gana acceso al perfil del alumno: solo al chat.
    expect((await como<{ n: number }>(CO2_G, `SELECT count(*)::int AS n FROM public.perfiles WHERE id = $1`, [A1])).rows[0]!.n).toBe(0);
  });

  it("un coach de otra org no lee ni escribe ese chat, ni aunque quede como responsable", async () => {
    const conv = await conversacionDe(A1);
    const ver = () => como<{ n: number }>(CO_P, `SELECT count(*)::int AS n FROM public.mensajes WHERE conversacion_id = $1`, [conv]);
    const escribir = () =>
      codigoDe(como(CO_P, `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1, $2, 'intruso')`, [conv, CO_P]));

    expect((await ver()).rows[0]!.n).toBe(0);
    expect(await escribir()).toBe("42501");
    // La RPC no deja ponerlo de responsable (22023); forzado por fuera, la RESTRICTIVE por org lo sigue cortando.
    expect(await codigoDe(como(CO_G, TRANSFERIR, [conv, CO_P]))).toBe("22023");
    await db.query(`UPDATE public.conversaciones SET responsable_id = $1 WHERE id = $2`, [CO_P, conv]);
    expect((await ver()).rows[0]!.n).toBe(0);
    expect(await escribir()).toBe("42501");
    await db.query(`UPDATE public.conversaciones SET responsable_id = $1 WHERE id = $2`, [CO2_G, conv]);
  });

  it("COACH de apoyo no transfiere (42501) ni se autopromueve", async () => {
    const conv = await conversacionDe(A1);
    expect(await codigoDe(como(APOYO_G, TRANSFERIR, [conv, APOYO_G]))).toBe("42501");
    expect(await codigoDe(como(APOYO_G, TRANSFERIR, [conv, CO_G]))).toBe("42501");
    expect(await vinculo(A1)).toEqual({ asignado: CO_G, apoyo: APOYO_G, responsable: CO2_G });
    // El titular la recupera.
    await como(CO_G, TRANSFERIR, [conv, CO_G]);
    expect(await vinculo(A1)).toEqual({ asignado: CO_G, apoyo: APOYO_G, responsable: CO_G });
    // Al devolverla, el coach que cubría deja de ver los mensajes.
    const n = await como<{ n: number }>(CO2_G, `SELECT count(*)::int AS n FROM public.mensajes WHERE conversacion_id = $1`, [conv]);
    expect(n.rows[0]!.n).toBe(0);
  });

  it("COACH que no es titular ni apoyo del alumno no transfiere (42501)", async () => {
    const conv = await conversacionDe(A2);
    expect(await codigoDe(como(CO_G, TRANSFERIR, [conv, CO_G]))).toBe("42501");
    expect((await vinculo(A2)).asignado).toBe(CO2_G);
  });

  it("COACH no cambia profesor_asignado_id por escritura directa (la RPC era el único camino)", async () => {
    expect(
      await codigoDe(como(CO_G, `UPDATE public.perfiles SET profesor_asignado_id = $1 WHERE id = $2`, [CO2_G, A1])),
    ).toBe("42501");
    expect((await vinculo(A1)).asignado).toBe(CO_G);
  });

  it("HEAD_COACH transfiere a un coach: la asignación cambia como hoy", async () => {
    const conv = await conversacionDe(A1);
    await como(HC_G, TRANSFERIR, [conv, CO2_G]);
    expect(await vinculo(A1)).toMatchObject({ asignado: CO2_G, responsable: CO2_G });

    // Y la devuelve al titular original.
    await como(HC_G, TRANSFERIR, [conv, CO_G]);
    expect(await vinculo(A1)).toMatchObject({ asignado: CO_G, responsable: CO_G });
  });

  it("HEAD_COACH se pasa el chat a sí mismo: responsable cambia, el titular COACH queda (como hoy)", async () => {
    const conv = await conversacionDe(A1);
    await como(HC_G, TRANSFERIR, [conv, HC_G]);
    expect(await vinculo(A1)).toMatchObject({ asignado: CO_G, responsable: HC_G });
    await como(HC_G, TRANSFERIR, [conv, CO_G]);
  });

  it("destino de otra organización: se rechaza (22023), lo pida un coach o el head coach", async () => {
    const conv = await conversacionDe(A1);
    expect(await codigoDe(como(CO_G, TRANSFERIR, [conv, CO_P]))).toBe("22023");
    expect(await codigoDe(como(HC_G, TRANSFERIR, [conv, CO_P]))).toBe("22023");
    expect(await codigoDe(como(HC_G, TRANSFERIR, [conv, HC_P]))).toBe("22023");
    expect(await vinculo(A1)).toMatchObject({ asignado: CO_G, responsable: CO_G });
  });

  it("destino dado de baja (membresía BAJA): se rechaza (22023)", async () => {
    const conv = await conversacionDe(A1);
    expect(await codigoDe(como(CO_G, TRANSFERIR, [conv, BAJA_G]))).toBe("22023");
    expect(await codigoDe(como(HC_G, TRANSFERIR, [conv, BAJA_G]))).toBe("22023");
    expect(await vinculo(A1)).toMatchObject({ asignado: CO_G, responsable: CO_G });
  });

  it("destino alumno (de la conversación u otro): se rechaza (22023)", async () => {
    const conv = await conversacionDe(A1);
    expect(await codigoDe(como(HC_G, TRANSFERIR, [conv, A1]))).toBe("22023");
    expect(await codigoDe(como(HC_G, TRANSFERIR, [conv, A2]))).toBe("22023");
  });

  it("head coach o coach de otra org no transfiere una conversación ajena", async () => {
    const conv = await conversacionDe(A1);
    expect(await codigoDe(como(HC_P, TRANSFERIR, [conv, HC_P]))).not.toBe("ok");
    expect(await codigoDe(como(CO_P, TRANSFERIR, [conv, CO_P]))).not.toBe("ok");
    expect(await vinculo(A1)).toMatchObject({ asignado: CO_G, responsable: CO_G });
  });

  it("la función queda DEFINER de org_definer con search_path vacío", async () => {
    const r = await db.query<{ owner: string; definer: boolean; cfg: string[] | null }>(
      `SELECT pg_get_userbyid(proowner) AS owner, prosecdef AS definer, proconfig AS cfg
       FROM pg_proc WHERE oid = 'public.transferir_conversacion_gozs(uuid, uuid, text)'::regprocedure`,
    );
    expect(r.rows[0]).toMatchObject({ owner: "org_definer", definer: true });
    expect(r.rows[0]!.cfg).toContain(`search_path=""`);
  });
});
