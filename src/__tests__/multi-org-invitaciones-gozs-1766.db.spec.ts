import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1766 · Multi-org 5/9: invitaciones con rol, avisos de alta al head coach, COACH sin baja ni
// modificación y superadmin que mueve personas entre orgs. Cada función nueva se prueba con dos orgs
// (GOZS y PIRULO): ninguna deja a una org ver o tocar lo de la otra.

const uid = (n: number) => `17660000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3);
const A1 = uid(4); // alumno de GOZS asignado a CO_G
const A2 = uid(5); // alumno de GOZS asignado a HC_G
const HC_P = uid(6);
const A_P = uid(7); // alumno de PIRULO
const MEM_G = uid(0x301);
const CONTR_A1 = uid(0x311);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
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

/** Mensaje y código del error, o "ok". */
async function error(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return `${err.code}:${err.message}`;
  }
}

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string | null, email = `${id.slice(-4)}@t1766.test`) {
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify(org ? { rol, organizacion_id: org } : { rol }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
       nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, `Persona ${id.slice(-3)}`, rol, profesor],
  );
}

const invitar = (sub: string, email: string, rol: string, org: string | null = null, tambienEntrena = false) =>
  como<{ id: string }>(sub, `SELECT public.invitar_miembro_org($1, $2::public.rol_organizacion, $3, $4) AS id`, [email, rol, tambienEntrena, org]);

/** Lo que hace la Edge Function invitacion-miembro al aceptar: crea la cuenta y completa la invitación. */
async function aceptar(invitacionId: string, email: string, rolApp: string, org: string) {
  const id = uid(siguiente++);
  await altaUsuario(id, rolApp, null, org, email);
  const r = await comoServicio<{ rol: string }>(`SELECT public.completar_invitacion_org($1, $2)::text AS rol`, [invitacionId, id]);
  return { id, rol: r[0]!.rol };
}

const membresias = (perfil: string) =>
  db.query<{ org: string; rol: string; estado: string }>(
    `SELECT organizacion_id AS org, rol::text, estado FROM public.organizacion_miembros WHERE perfil_id = $1`,
    [perfil],
  ).then((r) => r.rows);

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1766.test')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`))[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS);
  await altaUsuario(A2, "ALUMNO", HC_G, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(A_P, "ALUMNO", HC_P, ORG_PIRULO, "alumno.pirulo@t1766.test");
}, 180_000);

describe("GOZS-1766 · invitaciones por mail con rol", () => {
  it("head coach invita como COACH; al aceptar queda COACH solo en esa org (Gherkin 1)", async () => {
    const [{ id }] = (await invitar(HC_G, "  Nuevo.Coach@T1766.test ", "COACH")) as [{ id: string }];
    const pendientes = await como<{ email: string; rol: string }>(HC_G, `SELECT email, rol::text FROM public.listar_invitaciones_org($1)`, [ORG_GOZS]);
    expect(pendientes).toContainEqual({ email: "nuevo.coach@t1766.test", rol: "COACH" });

    // La Edge Function (GOZS-1781) crea la cuenta con la org de la invitación en app_metadata; otra org se rechaza.
    const { id: perfil, rol } = await aceptar(id, "nuevo.coach@t1766.test", "ENTRENADOR", ORG_GOZS);
    expect(rol).toBe("COACH");
    expect(await membresias(perfil)).toEqual([{ org: ORG_GOZS, rol: "COACH", estado: "ACTIVO" }]);
    const p = await db.query<{ rol: string }>(`SELECT rol::text FROM public.perfiles WHERE id = $1`, [perfil]);
    expect(p.rows[0]!.rol).toBe("ENTRENADOR");
    const inv = await db.query<{ estado: string; token_hash: string | null }>(`SELECT estado, token_hash FROM public.invitaciones WHERE id = $1`, [id]);
    expect(inv.rows[0]).toEqual({ estado: "ACEPTADA", token_hash: null });
    // Ya no figura como pendiente y una segunda aceptación se rechaza.
    expect(await como(HC_G, `SELECT 1 FROM public.listar_invitaciones_org($1) WHERE id = $2`, [ORG_GOZS, id])).toEqual([]);
    expect(await error(comoServicio(`SELECT public.completar_invitacion_org($1, $2)`, [id, perfil]))).toMatch(/^22023:/);
  });

  it("head coach invita HEAD_COACH con «también entrena»: al aceptar es head coach y entrena", async () => {
    const [{ id }] = (await invitar(HC_G, "socia@t1766.test", "HEAD_COACH", null, true)) as [{ id: string }];
    const { id: perfil } = await aceptar(id, "socia@t1766.test", "ADMIN", ORG_GOZS);
    expect(await membresias(perfil)).toEqual([{ org: ORG_GOZS, rol: "HEAD_COACH", estado: "ACTIVO" }]);
    const p = await db.query<{ rol: string; tambien_entrena: boolean }>(`SELECT rol::text, tambien_entrena FROM public.perfiles WHERE id = $1`, [perfil]);
    expect(p.rows[0]).toEqual({ rol: "ADMIN", tambien_entrena: true });
  });

  it("TRAMPA: un COACH no puede invitar coach ni head coach; lo rechaza la base", async () => {
    expect(await error(invitar(CO_G, "otro.coach@t1766.test", "COACH"))).toMatch(/^42501:Un coach solo puede invitar alumnos/);
    expect(await error(invitar(CO_G, "otro.head@t1766.test", "HEAD_COACH"))).toMatch(/^42501:/);
    expect((await db.query(`SELECT 1 FROM public.invitaciones WHERE email IN ('otro.coach@t1766.test', 'otro.head@t1766.test')`)).rows).toEqual([]);
  });

  it("COACH invita un ALUMNO: queda asignado a él y al aceptar el head coach recibe aviso y push", async () => {
    const [{ id }] = (await invitar(CO_G, "alumno.invitado@t1766.test", "ALUMNO")) as [{ id: string }];
    const inv = await db.query<{ profesor_asignado_id: string }>(`SELECT profesor_asignado_id FROM public.invitaciones WHERE id = $1`, [id]);
    expect(inv.rows[0]!.profesor_asignado_id).toBe(CO_G);
    // El coach ve su invitación; el head coach también (toda su org).
    expect(await como(CO_G, `SELECT id FROM public.listar_invitaciones_org(NULL)`)).toContainEqual({ id });
    expect(await como(HC_G, `SELECT id FROM public.listar_invitaciones_org(NULL)`)).toContainEqual({ id });

    const { id: alumno } = await aceptar(id, "alumno.invitado@t1766.test", "ALUMNO", ORG_GOZS);
    expect(await membresias(alumno)).toEqual([{ org: ORG_GOZS, rol: "ALUMNO", estado: "ACTIVO" }]);
    const p = await db.query<{ profesor_asignado_id: string }>(`SELECT profesor_asignado_id FROM public.perfiles WHERE id = $1`, [alumno]);
    expect(p.rows[0]!.profesor_asignado_id).toBe(CO_G);
    const avisos = await como<{ alumno_id: string; coach_id: string }>(HC_G, `SELECT alumno_id, coach_id FROM public.listar_avisos_alta_alumno()`);
    expect(avisos).toContainEqual({ alumno_id: alumno, coach_id: CO_G });
    const push = await db.query(`SELECT 1 FROM public.push_cola WHERE destinatario_id = $1 AND tipo = 'ALTA_ALUMNO'`, [HC_G]);
    expect(push.rows.length).toBeGreaterThanOrEqual(1);
  });

  it("un alumno no invita", async () => {
    expect(await error(invitar(A1, "amigo@t1766.test", "ALUMNO"))).toMatch(/^42501:/);
  });

  it("mail de otra org: error genérico que no dice cuál (persona existente o invitación pendiente)", async () => {
    const e1 = await error(invitar(HC_G, "alumno.pirulo@t1766.test", "ALUMNO"));
    expect(e1).toBe("23505:Esa persona ya pertenece a otra organización.");
    await invitar(HC_P, "pendiente.pirulo@t1766.test", "COACH");
    const e2 = await error(invitar(HC_G, "pendiente.pirulo@t1766.test", "COACH"));
    expect(e2).toBe(e1);
    for (const e of [e1, e2]) {
      expect(e).not.toContain("PIRULO");
      expect(e).not.toContain(ORG_PIRULO);
    }
  });

  it("mail ya invitado o miembro de la misma org: duplicado", async () => {
    await invitar(HC_G, "dos.veces@t1766.test", "COACH");
    expect(await error(invitar(HC_G, "dos.veces@t1766.test", "ALUMNO"))).toBe("23505:Ya hay una invitación o una persona con ese mail.");
    expect(await error(invitar(HC_G, `${A1.slice(-4)}@t1766.test`, "ALUMNO"))).toMatch(/^23505:Ya hay una invitación/);
  });

  it("una invitación vencida no bloquea una nueva", async () => {
    const [{ id }] = (await invitar(HC_G, "vencida@t1766.test", "COACH")) as [{ id: string }];
    await db.query(`UPDATE public.invitaciones SET expira_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    expect(await como(HC_G, `SELECT 1 FROM public.listar_invitaciones_org(NULL) WHERE id = $1`, [id])).toEqual([]);
    expect(await error(invitar(HC_G, "vencida@t1766.test", "COACH"))).toBe("ok");
    expect(await error(comoServicio(`SELECT public.completar_invitacion_org($1, $2)`, [id, A1]))).toMatch(/^22023:/);
  });

  it("mail inválido o vacío se rechaza (un campo vacío no es un mail)", async () => {
    expect(await error(invitar(HC_G, "", "COACH"))).toMatch(/^22023:/);
    expect(await error(invitar(HC_G, "sin-arroba", "COACH"))).toMatch(/^22023:/);
  });

  it("no se escribe invitaciones directo desde la API (solo por la función)", async () => {
    expect(await error(como(HC_G, `INSERT INTO public.invitaciones (organizacion_id, email, rol, invitado_por) VALUES ($1, 'directo@t1766.test', 'COACH', $2)`, [ORG_GOZS, HC_G]))).toMatch(/^42501:/);
  });

  describe("dos orgs", () => {
    it("invitar_miembro_org: el head coach de PIRULO no invita a GOZS", async () => {
      expect(await error(invitar(HC_P, "colado@t1766.test", "COACH", ORG_GOZS))).toMatch(/^42501:/);
      const [{ id }] = (await invitar(HC_P, "propio.pirulo@t1766.test", "COACH", ORG_PIRULO)) as [{ id: string }];
      const r = await db.query<{ org: string }>(`SELECT organizacion_id AS org FROM public.invitaciones WHERE id = $1`, [id]);
      expect(r.rows[0]!.org).toBe(ORG_PIRULO);
    });

    it("listar_invitaciones_org: cada head coach ve solo las de su org, aunque pida la otra", async () => {
      const deGozs = await como<{ email: string }>(HC_P, `SELECT email FROM public.listar_invitaciones_org($1)`, [ORG_GOZS]);
      expect(deGozs).toEqual([]);
      const todasP = await como<{ email: string }>(HC_P, `SELECT email FROM public.listar_invitaciones_org(NULL)`);
      expect(todasP.map((x) => x.email)).toContain("propio.pirulo@t1766.test");
      expect(todasP.map((x) => x.email)).not.toContain("dos.veces@t1766.test");
      const tabla = await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.invitaciones WHERE organizacion_id = $1`, [ORG_GOZS]);
      expect(tabla[0]!.n).toBe(0);
    });

    it("QA ronda 1: una persona de otra org nunca se mueve por invitación, aunque su perfil sea posterior", async () => {
      const email = "doble.org@t1766.test";
      const [{ id: inv }] = (await invitar(HC_P, email, "COACH")) as [{ id: string }];
      // Después de la invitación de PIRULO, GOZS da de alta a esa persona como alumna de su coach.
      const persona = uid(siguiente++);
      await altaUsuario(persona, "ALUMNO", CO_G, ORG_GOZS, email);
      expect(await membresias(persona)).toEqual([{ org: ORG_GOZS, rol: "ALUMNO", estado: "ACTIVO" }]);

      expect(await error(comoServicio(`SELECT public.completar_invitacion_org($1, $2)`, [inv, persona]))).toBe(
        "23505:Esa persona ya pertenece a otra organización.",
      );
      expect(await membresias(persona)).toEqual([{ org: ORG_GOZS, rol: "ALUMNO", estado: "ACTIVO" }]);
      const p = await db.query<{ profesor_asignado_id: string; rol: string }>(
        `SELECT profesor_asignado_id, rol::text FROM public.perfiles WHERE id = $1`, [persona],
      );
      expect(p.rows[0]).toEqual({ profesor_asignado_id: CO_G, rol: "ALUMNO" });
      const i = await db.query<{ estado: string }>(`SELECT estado FROM public.invitaciones WHERE id = $1`, [inv]);
      expect(i.rows[0]!.estado).toBe("PENDIENTE");
    });

    it("QA ronda 1: token_hash nunca sale por la API (ni al head coach ni al coach que invitó); listar sigue andando", async () => {
      const [{ id }] = (await invitar(CO_G, "con.token@t1766.test", "ALUMNO")) as [{ id: string }];
      await db.query(`UPDATE public.invitaciones SET token_hash = 'HASH-SECRETO' WHERE id = $1`, [id]);
      for (const quien of [HC_G, CO_G]) {
        expect(await error(como(quien, `SELECT token_hash FROM public.invitaciones WHERE id = $1`, [id]))).toMatch(/^42501:/);
        expect(await error(como(quien, `SELECT * FROM public.invitaciones WHERE id = $1`, [id]))).toMatch(/^42501:/);
        expect(await como(quien, `SELECT id, email FROM public.invitaciones WHERE id = $1`, [id])).toEqual([
          { id, email: "con.token@t1766.test" },
        ]);
        const lista = await como<{ id: string }>(quien, `SELECT id FROM public.listar_invitaciones_org(NULL)`);
        expect(lista).toContainEqual({ id });
        expect(JSON.stringify(lista)).not.toContain("HASH-SECRETO");
      }
    });

    it("completar_invitacion_org y registrar_aviso_alta_alumno: solo service_role", async () => {
      expect(await error(como(HC_G, `SELECT public.completar_invitacion_org($1, $2)`, [uid(9), A1]))).toMatch(/^42501:/);
      expect(await error(como(HC_P, `SELECT public.registrar_aviso_alta_alumno($1, $2)`, [A1, CO_G]))).toMatch(/^42501:/);
    });
  });
});

describe("GOZS-1766 · alta de un alumno por un COACH (Gherkin 2)", () => {
  const NUEVO = uid(0x401);
  const DEL_HC = uid(0x402);

  beforeAll(async () => {
    // Lo que hace la Edge Function alta-alumno-directa: alumno asignado a quien da el alta, en su org.
    await altaUsuario(NUEVO, "ALUMNO", CO_G, ORG_GOZS);
    await altaUsuario(DEL_HC, "ALUMNO", HC_G, ORG_GOZS);
  });

  it("queda asignado al coach, el head coach recibe aviso en Studio y push, y el cobro pendiente sin precio no es $0", async () => {
    const heads = (await db.query<{ id: string }>(
      `SELECT perfil_id AS id FROM public.organizacion_miembros WHERE organizacion_id = $1 AND rol = 'HEAD_COACH' AND estado = 'ACTIVO' ORDER BY 1`,
      [ORG_GOZS],
    )).rows.map((r) => r.id);
    expect(heads.length).toBeGreaterThanOrEqual(2); // HC_G y la socia invitada arriba
    const n = await comoServicio<{ n: number }>(`SELECT public.registrar_aviso_alta_alumno($1, $2) AS n`, [NUEVO, CO_G]);
    // Un aviso (y un push) por head coach activo de la org; ninguno para PIRULO.
    expect(n[0]!.n).toBe(heads.length);
    const dest = await db.query<{ id: string }>(`SELECT destinatario_id AS id FROM public.avisos_alta_alumno WHERE alumno_id = $1 ORDER BY 1`, [NUEVO]);
    expect(dest.rows.map((r) => r.id)).toEqual(heads);
    const p = await db.query<{ profesor_asignado_id: string }>(`SELECT profesor_asignado_id FROM public.perfiles WHERE id = $1`, [NUEVO]);
    expect(p.rows[0]!.profesor_asignado_id).toBe(CO_G);

    const avisos = await como<{ id: string; coach_nombre: string; alumno_nombre: string; monto_pendiente: string | null }>(
      HC_G, `SELECT id, coach_nombre, alumno_nombre, monto_pendiente FROM public.listar_avisos_alta_alumno() WHERE alumno_id = $1`, [NUEVO],
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.coach_nombre).toBe(`Persona ${CO_G.slice(-3)}`);
    expect(avisos[0]!.alumno_nombre).toBe(`Persona ${NUEVO.slice(-3)}`);
    expect(avisos[0]!.monto_pendiente).toBeNull();

    const push = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.push_cola WHERE destinatario_id = $1 AND tipo = 'ALTA_ALUMNO' AND enviado_at IS NULL`, [HC_G],
    );
    expect(push.rows[0]!.n).toBeGreaterThanOrEqual(1);
    // Repetir no duplica el aviso ni el push.
    expect((await comoServicio<{ n: number }>(`SELECT public.registrar_aviso_alta_alumno($1, $2) AS n`, [NUEVO, CO_G]))[0]!.n).toBe(0);
  });

  it("con un cobro pendiente, el aviso lleva su monto; con un pago registrado, el aviso se va", async () => {
    await db.exec(`
      INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id)
        VALUES ('${MEM_G}', 'Pase 1766', NULL, 2, 1, 45000, '${ORG_GOZS}');
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
        VALUES ('${CONTR_A1}', '${NUEVO}', 'PRESENCIAL', 5, CURRENT_DATE, CURRENT_DATE + 30, 'VIGENTE', '${MEM_G}', 45000);
      INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento)
        VALUES ('${CONTR_A1}', '${NUEVO}', date_trunc('month', CURRENT_DATE)::date, 45000, CURRENT_DATE + 5);
    `);
    const a = await como<{ monto_pendiente: string }>(HC_G, `SELECT monto_pendiente FROM public.listar_avisos_alta_alumno() WHERE alumno_id = $1`, [NUEVO]);
    expect(Number(a[0]!.monto_pendiente)).toBe(45000);

    await db.query(
      `INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key) VALUES ($1, $2, 45000, 'EFECTIVO', 'CONFIRMADO', 'idem-1766')`,
      [CONTR_A1, NUEVO],
    );
    expect(await como(HC_G, `SELECT 1 FROM public.listar_avisos_alta_alumno() WHERE alumno_id = $1`, [NUEVO])).toEqual([]);
  });

  it("un alta del head coach no genera aviso (solo las de un COACH)", async () => {
    expect((await comoServicio<{ n: number }>(`SELECT public.registrar_aviso_alta_alumno($1, $2) AS n`, [DEL_HC, HC_G]))[0]!.n).toBe(0);
    // Un alumno que no quedó asignado al coach tampoco.
    expect((await comoServicio<{ n: number }>(`SELECT public.registrar_aviso_alta_alumno($1, $2) AS n`, [DEL_HC, CO_G]))[0]!.n).toBe(0);
  });

  it("el coach no ve los avisos (son del head coach)", async () => {
    expect(await como(CO_G, `SELECT 1 FROM public.listar_avisos_alta_alumno()`)).toEqual([]);
  });

  describe("dos orgs", () => {
    it("listar_avisos_alta_alumno y la tabla: el head coach de PIRULO no ve avisos de GOZS", async () => {
      expect(await como(HC_P, `SELECT 1 FROM public.listar_avisos_alta_alumno()`)).toEqual([]);
      expect(await como(HC_P, `SELECT 1 FROM public.avisos_alta_alumno`)).toEqual([]);
    });

    it("descartar_aviso_alta_alumno: el de PIRULO no descarta un aviso de GOZS; el destinatario sí", async () => {
      const [{ id }] = (await db.query<{ id: string }>(`SELECT id FROM public.avisos_alta_alumno WHERE destinatario_id = $1 LIMIT 1`, [HC_G])).rows as [{ id: string }];
      expect(await error(como(HC_P, `SELECT public.descartar_aviso_alta_alumno($1)`, [id]))).toMatch(/^P0002:/);
      expect((await db.query(`SELECT 1 FROM public.avisos_alta_alumno WHERE id = $1 AND descartado_at IS NULL`, [id])).rows).toHaveLength(1);
      expect(await error(como(HC_G, `SELECT public.descartar_aviso_alta_alumno($1)`, [id]))).toBe("ok");
      expect(await como(HC_G, `SELECT 1 FROM public.listar_avisos_alta_alumno() WHERE id = $1`, [id])).toEqual([]);
    });
  });
});

describe("GOZS-1766 · un COACH no da de baja ni modifica (Gherkin 3)", () => {
  it("TRAMPA: el coach no da de baja a su alumno", async () => {
    const e = await error(como(CO_G, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [A1]));
    expect(e).toBe("42501:Un coach no da de baja ni modifica los datos de un alumno");
    const r = await db.query<{ estado_cuenta: string }>(`SELECT estado_cuenta FROM public.perfiles WHERE id = $1`, [A1]);
    expect(r.rows[0]!.estado_cuenta).toBe("ACTIVO");
  });

  it("el coach no modifica datos administrativos (nombre, membresía, asignación), tampoco por actualizar_perfil_alumno", async () => {
    expect(await error(como(CO_G, `UPDATE public.perfiles SET nombre_completo = 'Cambiado' WHERE id = $1`, [A1]))).toMatch(/^42501:/);
    expect(await error(como(CO_G, `UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = $1`, [A1]))).toMatch(/^42501:/);
    expect(await error(como(CO_G, `UPDATE public.perfiles SET profesor_asignado_id = $2 WHERE id = $1`, [A1, HC_G]))).toMatch(/^42501:/);
    expect(await error(como(CO_G, `SELECT public.actualizar_perfil_alumno($1, '{"perfil":{"nombre_completo":"Cambiado"}}'::jsonb)`, [A1]))).toMatch(/^42501:/);
    const r = await db.query<{ nombre_completo: string }>(`SELECT nombre_completo FROM public.perfiles WHERE id = $1`, [A1]);
    expect(r.rows[0]!.nombre_completo).toBe(`Persona ${A1.slice(-3)}`);
  });

  it("el coach sigue editando el entrenamiento de su alumno (nivel de vista) y su propio perfil", async () => {
    expect(await error(como(CO_G, `UPDATE public.perfiles SET nivel_vista_alumno = 'TECNICA' WHERE id = $1`, [A1]))).toBe("ok");
    expect(await error(como(CO_G, `UPDATE public.perfiles SET nombre_completo = 'Coach renombrado' WHERE id = $1`, [CO_G]))).toBe("ok");
  });

  it("el head coach sí da de baja y modifica", async () => {
    expect(await error(como(HC_G, `UPDATE public.perfiles SET nombre_completo = 'Por el head' WHERE id = $1`, [A1]))).toBe("ok");
    expect(await error(como(HC_G, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [A1]))).toBe("ok");
    await db.query(`UPDATE public.perfiles SET estado_cuenta = 'ACTIVO', fecha_baja = NULL WHERE id = $1`, [A1]);
  });
});

describe("GOZS-1766 · el superadmin mueve personas entre orgs", () => {
  it("solo el superadmin; un head coach no", async () => {
    expect(await error(como(HC_G, `SELECT public.mover_persona_org($1, $2)`, [A2, ORG_PIRULO]))).toMatch(/^42501:/);
    expect(await error(como(HC_P, `SELECT public.mover_persona_org($1, $2)`, [A2, ORG_PIRULO]))).toMatch(/^42501:/);
    expect(await membresias(A2)).toEqual([{ org: ORG_GOZS, rol: "ALUMNO", estado: "ACTIVO" }]);
  });

  it("mueve un alumno de GOZS a PIRULO: la org nueva lo ve, la vieja no, y se corta su coach", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
    expect(await error(como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [A2, ORG_PIRULO]))).toBe("ok");
    expect(await membresias(A2)).toEqual([{ org: ORG_PIRULO, rol: "ALUMNO", estado: "ACTIVO" }]);
    const p = await db.query<{ profesor_asignado_id: string | null }>(`SELECT profesor_asignado_id FROM public.perfiles WHERE id = $1`, [A2]);
    expect(p.rows[0]!.profesor_asignado_id).toBeNull();
    expect(await como(HC_P, `SELECT id FROM public.perfiles WHERE id = $1`, [A2])).toEqual([{ id: A2 }]);
    expect(await como(HC_G, `SELECT id FROM public.perfiles WHERE id = $1`, [A2])).toEqual([]);
  });

  it("con otra org activa pide elegir la de la persona; nunca deja una org sin head coach", async () => {
    expect(await error(como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [HC_P, ORG_GOZS]))).toMatch(/^42501:Elegí primero/);
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    expect(await error(como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [HC_P, ORG_GOZS]))).toBe(
      "P0001:La organización necesita al menos un head coach",
    );
    expect(await membresias(HC_P)).toEqual([{ org: ORG_PIRULO, rol: "HEAD_COACH", estado: "ACTIVO" }]);
  });
});
