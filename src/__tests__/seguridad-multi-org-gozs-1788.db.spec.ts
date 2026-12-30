import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1788 · Hallazgos de la auditoría de aislamiento (GOZS-1787): vista_ranking, cron sin usuario,
// mensajes del staff nuevo, org por defecto y endurecimiento. Dos orgs: GOZS y PIRULO.

const uid = (n: number) => `17880000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3);
const A1 = uid(4); // alumno de GOZS asignado a CO_G
const A3 = uid(5); // alumno de GOZS asignado a CO_G que se da de baja
const HC_P = uid(6);
const A_P = uid(7); // alumno de PIRULO
const STAFF_P = uid(8); // coach nuevo de PIRULO (alta por invitacion-miembro)
const MOVIDO = uid(9); // alumno de PIRULO que el superadmin mueve a GOZS

const EJ_GLOBAL = "17880000-0000-4000-8000-0000000e0001";
const MEM_P = "17880000-0000-4000-8000-0000000c0001";
const CONTR_AP = "17880000-0000-4000-8000-0000000b0001";
const PRECIO_P = "17880000-0000-4000-8000-0000000b0002";
// GOZS-1798: aplicar_precios_vigentes() usa la fecha de Buenos Aires; CURRENT_DATE (UTC en CI) no coincide entre 00 y 03 UTC.
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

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
  const email = `${id.slice(-4)}@t1788`;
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

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1788')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS);
  await altaUsuario(A3, "ALUMNO", CO_G, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(A_P, "ALUMNO", HC_P, ORG_PIRULO);
  await altaUsuario(MOVIDO, "ALUMNO", HC_P, ORG_PIRULO);

  // Marcas de un ejercicio global para un alumno de cada org (las llena el trigger de sesiones; acá directo).
  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_GLOBAL}', 'Global 1788');
    INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id) VALUES
      ('${A1}', '${EJ_GLOBAL}', 100, 5, now(), gen_random_uuid()),
      ('${A_P}', '${EJ_GLOBAL}', 80, 5, now(), gen_random_uuid());

    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id)
      VALUES ('${MEM_P}', 'Pase PIRULO', NULL, 2, 1, 20000, '${ORG_PIRULO}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES ('${CONTR_AP}', '${A_P}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEM_P}', 20000);
  `);
}, 180_000);

describe("GOZS-1788 · seguridad multi-org (auditoría GOZS-1787)", () => {
  it("Gherkin 1: un head coach de PIRULO llama vista_ranking con un ejercicio global y no recibe marcas de GOZS", async () => {
    const filas = async (sub: string) =>
      ((await como<{ v: { filas: Array<{ alumno_id: string }> } }>(sub, `SELECT public.vista_ranking($1) AS v`, [EJ_GLOBAL])).rows[0]!.v.filas)
        .map((f) => f.alumno_id);
    expect(await filas(HC_P)).toEqual([A_P]);
    expect(await filas(HC_G)).toEqual([A1]);
    // Lectura directa de la tabla de private: mismo corte.
    const directas = await como<{ a: string }>(HC_P, `SELECT alumno_id::text AS a FROM private.marcas_alumno_ejercicio`);
    expect(directas.rows).toEqual([{ a: A_P }]);
  });

  it("Gherkin 2: el cron aplicar_precios_vigentes sin usuario deja la auditoría de un precio de PIRULO en PIRULO y GOZS no la ve", async () => {
    // Precio programado por el dueño de la base (sin sesión): con dos orgs va con su org explícita.
    await db.query(
      `INSERT INTO public.planes_membresia_precios (id, plan_membresia_id, precio, vigente_desde, organizacion_id)
       VALUES ($1, $2, 25000, ${HOY}, $3)`,
      [PRECIO_P, MEM_P, ORG_PIRULO],
    );
    const ap = await db.query<{ org: string }>(`SELECT organizacion_id::text AS org FROM public.planes_precios_aplicacion WHERE precio_id = $1`, [PRECIO_P]);
    expect(ap.rows).toEqual([{ org: ORG_PIRULO }]);

    // Como el job de pg_cron: sin JWT.
    const r = await db.query<{ v: { planes: number; contrataciones: number } }>(`SELECT public.aplicar_precios_vigentes() AS v`);
    expect(r.rows[0]!.v).toEqual({ planes: 1, contrataciones: 1 });

    const aud = await db.query<{ org: string }>(
      `SELECT organizacion_id::text AS org FROM public.auditoria_cambios WHERE entidad = 'contrataciones' AND entidad_id = $1 AND accion = 'UPDATE'`,
      [CONTR_AP],
    );
    expect(aud.rows).toEqual([{ org: ORG_PIRULO }]);
    const vistoGozs = await como<{ n: number }>(HC_G, `SELECT count(*)::int AS n FROM public.auditoria_cambios WHERE entidad_id = $1`, [CONTR_AP]);
    expect(vistoGozs.rows[0]!.n).toBe(0);
    const vistoPirulo = await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.auditoria_cambios WHERE entidad_id = $1 AND accion = 'UPDATE'`, [CONTR_AP]);
    expect(vistoPirulo.rows[0]!.n).toBe(1);
  });

  it("el staff nuevo dado de alta por invitacion-miembro (service_role) tiene sus mensajes predeterminados en su org", async () => {
    // Como createUser de la Edge Function: solo app_metadata con la org; el trigger crea perfil y membresía.
    await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data) VALUES ($1, $2, $3, $4)`, [
      STAFF_P, "staff.p@t1788", JSON.stringify({ rol: "ENTRENADOR", organizacion_id: ORG_PIRULO }), JSON.stringify({ nombre_completo: "Staff P" }),
    ]);
    const m = await db.query<{ org: string; rol: string }>(`SELECT organizacion_id::text AS org, rol::text FROM public.organizacion_miembros WHERE perfil_id = $1`, [STAFF_P]);
    expect(m.rows).toEqual([{ org: ORG_PIRULO, rol: "COACH" }]);
    const msj = await db.query<{ org: string; n: number }>(
      `SELECT organizacion_id::text AS org, count(*)::int AS n FROM public.mensajes_predeterminados WHERE entrenador_id = $1 GROUP BY 1`,
      [STAFF_P],
    );
    expect(msj.rows).toEqual([{ org: ORG_PIRULO, n: 4 }]);
  });

  it("org_por_defecto: sin usuario y con dos orgs no inventa GOZS (NULL), y el NOT NULL corta el INSERT", async () => {
    expect((await db.query<{ v: string | null }>(`SELECT private.org_por_defecto()::text AS v`)).rows[0]!.v).toBeNull();
    expect(await codigoDe(db.query(
      `INSERT INTO public.clases (actividad, inicio, duracion_minutos, capacidad, estado) VALUES ('FUNCIONAL', now(), 60, 10, 'PROGRAMADA')`,
    ))).toBe("23502");
    // Con usuario: su org.
    expect((await como<{ v: string }>(HC_P, `SELECT private.org_por_defecto()::text AS v`)).rows[0]!.v).toBe(ORG_PIRULO);
  });

  it("authenticated no escribe platform_admins ni organizacion_miembros directo (ni el superadmin ni un head coach)", async () => {
    expect(await codigoDe(como(SUPER, `UPDATE public.organizacion_miembros SET ve_finanzas = true WHERE perfil_id = $1`, [CO_G]))).toBe("42501");
    expect(await codigoDe(como(HC_G, `UPDATE public.organizacion_miembros SET rol = 'HEAD_COACH' WHERE perfil_id = $1`, [CO_G]))).toBe("42501");
    expect(await codigoDe(como(SUPER, `INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $2, 'ALUMNO')`, [STAFF_P, ORG_GOZS]))).toBe("42501");
    expect(await codigoDe(como(SUPER, `DELETE FROM public.organizacion_miembros WHERE perfil_id = $1`, [A1]))).toBe("42501");
    expect(await codigoDe(como(SUPER, `INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [HC_G]))).toBe("42501");
    expect(await codigoDe(como(SUPER, `DELETE FROM public.platform_admins WHERE user_id = $1`, [SUPER]))).toBe("42501");
    expect(await codigoDe(como(SUPER, `TRUNCATE public.platform_admins`))).toBe("42501");
  });

  it("mover_persona_org sigue funcionando para el superadmin (DEFINER de org_definer) y no para un head coach", async () => {
    const dueño = await db.query<{ o: string; d: boolean }>(
      `SELECT pg_get_userbyid(proowner) AS o, prosecdef AS d FROM pg_proc WHERE oid = 'public.mover_persona_org(uuid, uuid)'::regprocedure`,
    );
    expect(dueño.rows).toEqual([{ o: "org_definer", d: true }]);
    expect(await codigoDe(como(HC_P, `SELECT public.mover_persona_org($1, $2)`, [MOVIDO, ORG_GOZS]))).toBe("42501");

    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    await como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [MOVIDO, ORG_GOZS]);
    const m = await db.query<{ org: string }>(`SELECT organizacion_id::text AS org FROM public.organizacion_miembros WHERE perfil_id = $1`, [MOVIDO]);
    expect(m.rows).toEqual([{ org: ORG_GOZS }]);
    const p = await db.query<{ prof: string | null }>(`SELECT profesor_asignado_id::text AS prof FROM public.perfiles WHERE id = $1`, [MOVIDO]);
    expect(p.rows).toEqual([{ prof: null }]);
  });

  // GOZS-1824 (decisión b de Gabriel, H3 de GOZS-1819): la baja de un alumno marca su membresía BAJA y el
  // coach asignado de la org de origen sigue viendo su historial. Lo que no se afloja: un alumno de otra org
  // (de baja o no) nunca entra en mis_alumnos(), aunque figure asignado a este coach.
  it("mis_alumnos() conserva al alumno de baja de mi org y deja afuera al de otra org", async () => {
    const mios = async () => (await como<{ a: string }>(CO_G, `SELECT a::text FROM private.mis_alumnos() a ORDER BY 1`)).rows.map((r) => r.a);
    expect(await mios()).toEqual([A1, A3].sort());
    await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [A3]);
    expect(await mios()).toEqual([A1, A3].sort());

    const prof = (await db.query<{ p: string | null }>(`SELECT profesor_asignado_id::text AS p FROM public.perfiles WHERE id = $1`, [A_P])).rows[0]!.p;
    await db.query(`UPDATE public.perfiles SET profesor_asignado_id = $2 WHERE id = $1`, [A_P, CO_G]);
    await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [A_P]);
    expect(await mios()).toEqual([A1, A3].sort());
    await db.query(`UPDATE public.organizacion_miembros SET estado = 'ACTIVO', fecha_baja = NULL WHERE perfil_id = $1`, [A_P]);
    expect(await mios()).toEqual([A1, A3].sort());
    await db.query(`UPDATE public.perfiles SET profesor_asignado_id = $2 WHERE id = $1`, [A_P, prof]);
  });

  it("private.datos_directorio tiene search_path fijo", async () => {
    const r = await db.query<{ cfg: string[] | null }>(
      `SELECT proconfig AS cfg FROM pg_proc WHERE oid = 'private.datos_directorio(uuid)'::regprocedure`,
    );
    expect(r.rows[0]!.cfg).toEqual(['search_path=""']);
  });

  // #6 de la auditoría: excepción documentada con OK escrito del PM (GOZS-1788). El superadmin queda
  // con membresía ALUMNO/ACTIVO en GOZS (20261231253000) y perfiles.rol = ADMIN por la bandera de plataforma.
  it("superadmin: excepción documentada (membresía ALUMNO/ACTIVO, perfiles.rol ADMIN) y head coach de GOZS sin org elegida", async () => {
    // Como lo deja 20261231253000 (no toca perfiles.rol).
    await db.query(`UPDATE public.organizacion_miembros SET rol = 'ALUMNO', ve_finanzas = false WHERE perfil_id = $1`, [SUPER]);
    await db.query(`DELETE FROM private.superadmin_org_activa WHERE user_id = $1`, [SUPER]);
    const estado = await db.query<{ rol_org: string; estado: string; org: string; rol_perfil: string }>(
      `SELECT m.rol::text AS rol_org, m.estado, m.organizacion_id::text AS org, p.rol::text AS rol_perfil
       FROM public.organizacion_miembros m JOIN public.perfiles p ON p.id = m.perfil_id WHERE m.perfil_id = $1`,
      [SUPER],
    );
    expect(estado.rows).toEqual([{ rol_org: "ALUMNO", estado: "ACTIVO", org: ORG_GOZS, rol_perfil: "ADMIN" }]);
    // Sin org elegida: la org de su membresía, como head coach (lo que leen las Edge Functions con su JWT).
    const ctx = await como<{ org: string; rol: string }>(SUPER, `SELECT public.mi_organizacion()::text AS org, public.mi_rol_org()::text AS rol`);
    expect(ctx.rows).toEqual([{ org: ORG_GOZS, rol: "HEAD_COACH" }]);
    // Con otra org elegida: head coach de esa, no de GOZS.
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    const elegida = await como<{ org: string; rol: string }>(SUPER, `SELECT public.mi_organizacion()::text AS org, public.mi_rol_org()::text AS rol`);
    expect(elegida.rows).toEqual([{ org: ORG_PIRULO, rol: "HEAD_COACH" }]);
  });
});
