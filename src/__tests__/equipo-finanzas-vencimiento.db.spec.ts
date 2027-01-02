import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { DIAS_VE_FINANZAS, MOTIVO_MAYORIA, MOTIVO_PISO, MOTIVO_SOLO_COACH } from "@/lib/acceso-equipo";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// Equipo · acceso por persona: finanzas en solo lectura con fecha de fin (ADR-008 §2.5 fila 17, §2.7).
// Dos orgs: GOZS (dos head coaches, coach A y coach B con sus alumnos) y PIRULO (head coach, coach y alumno).
// El vencimiento se prueba contra lecturas reales de finanzas: RLS de cobros, pagos y contrataciones, KPIs y
// el bloque perfil de sync_studio.

const MIGRACION = "20261231270000_equipo_finanzas_con_vencimiento.sql";
const SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");

const uid = (n: number) => `26100000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const HC_G2 = uid(3);
const CO_A = uid(4);
const CO_B = uid(5);
const AL_A1 = uid(6); // titular CO_A
const AL_A2 = uid(7); // titular CO_B, apoyo CO_A
const AL_B = uid(8); // titular CO_B
const AL_BAJA = uid(9); // titular CO_A, dado de baja: no cuenta
const HC_P = uid(10);
const CO_P = uid(11);
const AL_P = uid(12);

const MEM_G = uid(0x100);
const MEM_P = uid(0x101);
const CONTR_A = uid(0x110);
const CONTR_B = uid(0x111);
const CONTR_P = uid(0x112);
const COBRO_A = uid(0x120);
const COBRO_B = uid(0x121);
const COBRO_P = uid(0x122);

const TZ = "America/Argentina/Buenos_Aires";
const HOY = `(now() AT TIME ZONE '${TZ}')::date`;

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

/** pg_cron: sin claims de JWT y con el rol que migra. */
function sinJwt<T>(sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', '', true)`);
    return tx.query<T>(sql);
  });
}

/** Código SQLSTATE y mensaje del error, o "ok". */
async function resultado(p: Promise<unknown>): Promise<{ codigo: string; mensaje: string }> {
  try {
    await p;
    return { codigo: "ok", mensaje: "" };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { codigo: err.code ?? String(e), mensaje: err.message ?? "" };
  }
}
const codigo = async (p: Promise<unknown>) => (await resultado(p)).codigo;

const ids = async (sub: string, sql: string) => (await como<{ id: string }>(sub, sql)).rows.map((r) => r.id).sort();

const fijar = (sub: string, coach: string, habilitado: boolean, dias?: number | null) =>
  dias === undefined
    ? como(sub, `SELECT public.fijar_ve_finanzas_coach($1, $2)`, [coach, habilitado])
    : como(sub, `SELECT public.fijar_ve_finanzas_coach($1, $2, $3)`, [coach, habilitado, dias]);

interface Estado {
  ve: boolean;
  hasta: string | null;
  espejo: boolean;
}
async function estado(perfil: string): Promise<Estado> {
  const r = await db.query<Estado>(
    `SELECT m.ve_finanzas AS ve, m.ve_finanzas_hasta::text AS hasta, p.acceso_financiero AS espejo
     FROM public.organizacion_miembros m JOIN public.perfiles p ON p.id = m.perfil_id WHERE m.perfil_id = $1`,
    [perfil],
  );
  return r.rows[0]!;
}

/** El vencimiento que debe calcular la base para `dias`: 00:00 de Buenos Aires del día siguiente al último. */
async function hastaEsperado(dias: number): Promise<string> {
  const r = await db.query<{ v: string }>(
    `SELECT (((${HOY} + $1::int + 1)::timestamp AT TIME ZONE '${TZ}'))::text AS v`,
    [dias],
  );
  return r.rows[0]!.v;
}
async function ultimoDia(dias: number): Promise<{ iso: string; ddmmaaaa: string }> {
  const r = await db.query<{ iso: string; ddmmaaaa: string }>(
    `SELECT to_char(${HOY} + $1::int, 'YYYY-MM-DD') AS iso, to_char(${HOY} + $1::int, 'DD/MM/YYYY') AS ddmmaaaa`,
    [dias],
  );
  return r.rows[0]!;
}

/** Deja pasar la fecha sin tocar nada más: es lo que hace el reloj. */
const vencer = (perfil: string) =>
  db.query(`UPDATE public.organizacion_miembros SET ve_finanzas_hasta = now() - interval '1 second' WHERE perfil_id = $1`, [perfil]);

interface FilaAuditoria {
  entidad_id: string;
  accion: string;
  motivo: string;
  autorizado_por: string | null;
  valores_anteriores: Record<string, unknown>;
  valores_nuevos: Record<string, unknown>;
  organizacion_id: string;
}
async function auditoria(perfil: string): Promise<FilaAuditoria[]> {
  const r = await db.query<FilaAuditoria>(
    `SELECT a.entidad_id, a.accion, a.motivo, a.autorizado_por, a.valores_anteriores, a.valores_nuevos, a.organizacion_id
     FROM public.auditoria_cambios a
     WHERE a.entidad = 'organizacion_miembros' AND a.valores_nuevos ->> 'perfil_id' = $1
     ORDER BY a.created_at, a.id`,
    [perfil],
  );
  return r.rows;
}

type Kpis = { ingresos: string | null; cobranza_pendiente_monto: string | null; activos_fin: string | number };
const kpis = async (sub: string) =>
  (await como<Kpis>(sub, `SELECT * FROM public.obtener_kpis_negocio(${HOY} - 30, ${HOY})`)).rows[0]!;

interface Equipo {
  total_alumnos: number;
  miembros: Array<{
    perfil_id: string;
    rol: string;
    ve_finanzas: boolean;
    ve_finanzas_hasta: string | null;
    alumnos: number;
    alumnos_asignados: number;
    alumnos_visibles: number;
  }>;
}
const equipo = async (sub: string, org?: string) =>
  (await como<{ v: Equipo }>(sub, org ? `SELECT public.listar_equipo_org($1) AS v` : `SELECT public.listar_equipo_org() AS v`, org ? [org] : []))
    .rows[0]!.v;
const miembro = (e: Equipo, perfil: string) => e.miembros.find((m) => m.perfil_id === perfil)!;

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string | null) {
  const email = `${id.slice(-4)}@t2610`;
  const meta = org ? { rol, organizacion_id: org } : { rol };
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [id, email, JSON.stringify(meta)]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
       nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, `Persona ${id.slice(-2)}`, rol, profesor],
  );
}

/** Estado de partida de cada caso: nadie con finanzas, roles como al principio y sin rastro previo. */
async function reiniciar() {
  await db.exec(`
    DELETE FROM private.superadmin_org_activa;
    UPDATE public.organizacion_miembros SET rol = 'COACH', ve_finanzas = false WHERE perfil_id IN ('${CO_A}', '${CO_B}', '${CO_P}');
    UPDATE public.organizacion_miembros SET rol = 'HEAD_COACH' WHERE perfil_id IN ('${HC_G}', '${HC_G2}', '${HC_P}');
    DELETE FROM public.auditoria_cambios WHERE entidad = 'organizacion_miembros';
  `);
}

beforeAll(async () => {
  db = await crearDbMigrada();
  // Idempotencia: la migración se puede volver a aplicar sobre sí misma.
  await aplicarMigracion(db, SQL);
  // GOZS-1905 redefine listar_equipo_org después: se vuelve a aplicar para no probar la versión vieja.
  await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, "20261231275000_superadmin_invita_primer_head_coach.sql"), "utf-8"));

  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t2610')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo-2610') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(HC_G2, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_A, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(CO_B, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(AL_A1, "ALUMNO", CO_A, ORG_GOZS);
  await altaUsuario(AL_A2, "ALUMNO", CO_B, ORG_GOZS);
  await altaUsuario(AL_B, "ALUMNO", CO_B, ORG_GOZS);
  await altaUsuario(AL_BAJA, "ALUMNO", CO_A, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO);
  await altaUsuario(AL_P, "ALUMNO", CO_P, ORG_PIRULO);

  await db.exec(`
    UPDATE public.perfiles SET profesor_apoyo_id = '${CO_A}' WHERE id = '${AL_A2}';
    UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = '${AL_BAJA}';

    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'Pase GOZS 2610', NULL, 2, 1, 35000, '${ORG_GOZS}'),
      ('${MEM_P}', 'Pase PIRULO 2610', NULL, 2, 1, 50000, '${ORG_PIRULO}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES
      ('${CONTR_A}', '${AL_A1}', 'PRESENCIAL', 5, ${HOY} - 10, ${HOY} + 20, 'VIGENTE', '${MEM_G}', 35000),
      ('${CONTR_B}', '${AL_B}', 'PRESENCIAL', 5, ${HOY} - 10, ${HOY} + 20, 'VIGENTE', '${MEM_G}', 20000),
      ('${CONTR_P}', '${AL_P}', 'PRESENCIAL', 5, ${HOY} - 10, ${HOY} + 20, 'VIGENTE', '${MEM_P}', 50000);
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${COBRO_A}', '${CONTR_A}', '${AL_A1}', date_trunc('month', ${HOY})::date, 35000, ${HOY} + 5),
      ('${COBRO_B}', '${CONTR_B}', '${AL_B}', date_trunc('month', ${HOY})::date, 20000, ${HOY} + 5),
      ('${COBRO_P}', '${CONTR_P}', '${AL_P}', date_trunc('month', ${HOY})::date, 50000, ${HOY} + 5);
    INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, confirmado_at) VALUES
      ('${CONTR_A}', '${AL_A1}', '${COBRO_A}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-2610-a', now() - interval '1 day'),
      ('${CONTR_B}', '${AL_B}', '${COBRO_B}', 20000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-2610-b', now() - interval '1 day'),
      ('${CONTR_P}', '${AL_P}', '${COBRO_P}', 50000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-2610-p', now() - interval '1 day');
  `);
}, 120_000);

beforeEach(reiniciar);

describe("Equipo · firma y permisos de las funciones", () => {
  it("la firma de dos parámetros ya no existe; la nueva es de org_definer y anon no la ejecuta", async () => {
    const r = await db.query<{ vieja: string | null; owner: string; definer: boolean; anon: boolean; autenticado: boolean }>(`
      SELECT to_regprocedure('public.fijar_ve_finanzas_coach(uuid, boolean)')::text AS vieja,
             pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS definer,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS autenticado
      FROM pg_proc p WHERE p.oid = 'public.fijar_ve_finanzas_coach(uuid, boolean, integer)'::regprocedure`);
    expect(r.rows[0]).toEqual({ vieja: null, owner: "org_definer", definer: true, anon: false, autenticado: true });
  });

  it("una llamada con dos argumentos (cliente anterior) sigue llegando: habilita sin fecha de fin", async () => {
    expect(await codigo(fijar(HC_G, CO_A, true))).toBe("ok");
    expect(await estado(CO_A)).toEqual({ ve: true, hasta: null, espejo: true });
  });

  it("el apagado de vencidos no lo ejecuta un usuario, ni siquiera el head coach", async () => {
    expect(await codigo(como(HC_G, `SELECT public.apagar_ve_finanzas_vencidas()`))).toBe("42501");
    expect(await codigo(como(CO_A, `SELECT public.apagar_ve_finanzas_vencidas()`))).toBe("42501");
  });

  it("nadie escribe la fecha de fin directo en la tabla: va por la RPC", async () => {
    await fijar(HC_G, CO_A, true, 30);
    const antes = await estado(CO_A);
    for (const quien of [CO_A, HC_G]) {
      expect(
        await codigo(como(quien, `UPDATE public.organizacion_miembros SET ve_finanzas_hasta = NULL WHERE perfil_id = $1`, [CO_A])),
      ).toBe("42501");
    }
    expect(await estado(CO_A)).toEqual(antes);
  });
});

describe("Equipo · el head coach habilita finanzas con y sin fecha", () => {
  it("sin fecha de fin: queda habilitado, el espejo alineado y el coach lee los cobros de su alumno", async () => {
    expect(await codigo(fijar(HC_G, CO_A, true, null))).toBe("ok");
    expect(await estado(CO_A)).toEqual({ ve: true, hasta: null, espejo: true });
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([COBRO_A]);
    const m = miembro(await equipo(HC_G), CO_A);
    expect(m).toMatchObject({ ve_finanzas: true, ve_finanzas_hasta: null });
  });

  it.each(DIAS_VE_FINANZAS)("por %i días: la base calcula la fecha (00:00 de Buenos Aires del día siguiente al último)", async (dias) => {
    expect(await codigo(fijar(HC_G, CO_A, true, dias))).toBe("ok");
    const e = await estado(CO_A);
    expect(e.ve).toBe(true);
    expect(e.espejo).toBe(true);
    expect(e.hasta).toBe(await hastaEsperado(dias));
    // La lectura de Equipo devuelve el último día con acceso, no el instante.
    expect(miembro(await equipo(HC_G), CO_A).ve_finanzas_hasta).toBe((await ultimoDia(dias)).iso);
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([COBRO_A]);
  });

  it("pasar de «con fecha» a «sin fecha de fin» borra el vencimiento, y al revés lo pone", async () => {
    await fijar(HC_G, CO_A, true, 30);
    await fijar(HC_G, CO_A, true, null);
    expect(await estado(CO_A)).toEqual({ ve: true, hasta: null, espejo: true });
    await fijar(HC_G, CO_A, true, 30);
    expect((await estado(CO_A)).hasta).toBe(await hastaEsperado(30));
  });

  it("una opción fuera de la lista cerrada se rechaza (22023) y no cambia nada", async () => {
    for (const dias of [0, -1, 1, 7, 29, 31, 365]) {
      expect(DIAS_VE_FINANZAS as readonly number[]).not.toContain(dias);
      const r = await resultado(fijar(HC_G, CO_A, true, dias));
      expect(r.codigo, `p_dias = ${dias}`).toBe("22023");
      expect(r.mensaje).toContain("Elegí una de las opciones de vencimiento");
    }
    expect(await estado(CO_A)).toEqual({ ve: false, hasta: null, espejo: false });
    expect(await auditoria(CO_A)).toEqual([]);
  });

  it("una fecha de fin solo va al habilitar: con p_habilitado = false se rechaza (22023)", async () => {
    await fijar(HC_G, CO_A, true, 30);
    expect(await codigo(fijar(HC_G, CO_A, false, 30))).toBe("22023");
    expect((await estado(CO_A)).ve).toBe(true);
  });

  it("quitar finanzas borra también la fecha (CHECK: no hay fecha sin permiso)", async () => {
    await fijar(HC_G, CO_A, true, 30);
    expect(await codigo(fijar(HC_G, CO_A, false))).toBe("ok");
    expect(await estado(CO_A)).toEqual({ ve: false, hasta: null, espejo: false });
    expect(
      await codigo(db.query(`UPDATE public.organizacion_miembros SET ve_finanzas_hasta = now() + interval '1 day' WHERE perfil_id = $1`, [CO_A])),
    ).toBe("ok"); // el trigger la normaliza antes del CHECK
    expect((await estado(CO_A)).hasta).toBeNull();
  });

  it("solo a un coach activo: head coach y alumno se rechazan con el texto que muestra la pantalla", async () => {
    const hc = await resultado(fijar(HC_G, HC_G2, true, 30));
    expect(hc.codigo).toBe("22023");
    expect(hc.mensaje).toContain(MOTIVO_SOLO_COACH);
    expect(await codigo(fijar(HC_G, AL_A1, true))).toBe("22023");
  });
});

describe("Equipo · el permiso vence en la base", () => {
  it("GIVEN un coach con finanzas por 30 días WHEN pasa la fecha THEN deja de leer cobros, pagos, contrataciones y montos de KPIs sin que nadie toque nada", async () => {
    await fijar(HC_G, CO_A, true, 30);
    // Mientras está vigente lee lo de su alumno, y nada más.
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([COBRO_A]);
    expect(await ids(CO_A, `SELECT id FROM public.contrataciones`)).toEqual([CONTR_A]);
    expect(await ids(CO_A, `SELECT cobro_id AS id FROM public.pagos`)).toEqual([COBRO_A]);
    expect(Number((await kpis(CO_A)).ingresos)).toBe(35000);
    expect((await como<{ v: boolean }>(CO_A, `SELECT public.tiene_acceso_financiero() AS v`)).rows[0]!.v).toBe(true);

    await vencer(CO_A);

    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([]);
    expect(await ids(CO_A, `SELECT id FROM public.contrataciones`)).toEqual([]);
    expect(await ids(CO_A, `SELECT cobro_id AS id FROM public.pagos`)).toEqual([]);
    const k = await kpis(CO_A);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    expect((await como<{ v: boolean }>(CO_A, `SELECT public.tiene_acceso_financiero() AS v`)).rows[0]!.v).toBe(false);
    // La fila sigue diciendo true (nadie la tocó): el que corta es el helper.
    expect((await estado(CO_A)).ve).toBe(true);
    // El head coach no pierde nada.
    expect(await ids(HC_G, `SELECT id FROM public.cobros`)).toEqual([COBRO_A, COBRO_B].sort());
  });

  it("el arranque de Studio (sync_studio) le informa al coach que ya no tiene finanzas y le manda los precios ocultos", async () => {
    type Sync = { versiones: { perfil: string }; bloques: { perfil?: { acceso_financiero: boolean }; planes_membresia?: Array<{ precio: number | null }> } };
    const sync = async () => (await como<{ v: Sync }>(CO_A, `SELECT public.sync_studio(NULL) AS v`)).rows[0]!.v;
    await fijar(HC_G, CO_A, true, 30);
    const vigente = await sync();
    expect(vigente.bloques.perfil!.acceso_financiero).toBe(true);
    expect(vigente.bloques.planes_membresia!.some((p) => Number(p.precio) === 35000)).toBe(true);

    await vencer(CO_A);

    const vencido = await sync();
    expect(vencido.bloques.perfil!.acceso_financiero).toBe(false);
    expect(vencido.bloques.planes_membresia!.every((p) => p.precio === null)).toBe(true);
    // La versión del bloque cambia: un cliente con la copia vieja recibe el bloque nuevo.
    expect(vencido.versiones.perfil).not.toBe(vigente.versiones.perfil);
  });

  it("el borde: un minuto antes todavía lee; cumplida la fecha, no", async () => {
    await fijar(HC_G, CO_A, true, 30);
    await db.query(`UPDATE public.organizacion_miembros SET ve_finanzas_hasta = now() + interval '1 minute' WHERE perfil_id = $1`, [CO_A]);
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([COBRO_A]);
    await vencer(CO_A);
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([]);
  });

  it("la lectura de Equipo muestra vencido como «sin finanzas» aunque todavía no se haya apagado", async () => {
    await fijar(HC_G, CO_A, true, 30);
    await vencer(CO_A);
    expect(miembro(await equipo(HC_G), CO_A)).toMatchObject({ ve_finanzas: false, ve_finanzas_hasta: null });
  });

  it("el apagado (pg_cron) deja la fila y el espejo coherentes, y no toca lo vigente ni lo que no tiene fecha", async () => {
    await fijar(HC_G, CO_A, true, 30);
    await fijar(HC_G, CO_B, true, null);
    await fijar(HC_P, CO_P, true, 30);
    await vencer(CO_A);
    // Hasta que corre, el espejo de perfiles sigue en true: nada lo lee para decidir un monto.
    expect(await estado(CO_A)).toMatchObject({ ve: true, espejo: true });

    const r = await sinJwt<{ n: number }>(`SELECT public.apagar_ve_finanzas_vencidas() AS n`);
    expect(r.rows[0]!.n).toBe(1);
    expect(await estado(CO_A)).toEqual({ ve: false, hasta: null, espejo: false });
    expect(await estado(CO_B)).toEqual({ ve: true, hasta: null, espejo: true });
    expect((await estado(CO_P)).ve).toBe(true);
    // Idempotente: la segunda corrida no encuentra nada.
    expect((await sinJwt<{ n: number }>(`SELECT public.apagar_ve_finanzas_vencidas() AS n`)).rows[0]!.n).toBe(0);

    const rastro = (await auditoria(CO_A)).at(-1)!;
    expect(rastro.motivo).toBe("Vencieron las finanzas en solo lectura de Persona 04");
    expect(rastro.autorizado_por).toBeNull();
    expect(rastro.valores_nuevos).toMatchObject({ ve_finanzas: false, ve_finanzas_hasta: null });
  });

  it("volver a habilitar después de vencido funciona, con la fecha nueva", async () => {
    await fijar(HC_G, CO_A, true, 30);
    await vencer(CO_A);
    expect(await codigo(fijar(HC_G, CO_A, true, 30))).toBe("ok");
    expect((await estado(CO_A)).hasta).toBe(await hastaEsperado(30));
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([COBRO_A]);
  });
});

describe("Equipo · quién no puede", () => {
  it("un coach (con o sin finanzas vigentes) y un alumno no habilitan ni extienden finanzas (42501)", async () => {
    await fijar(HC_G, CO_B, true, 30);
    for (const quien of [CO_A, CO_B, AL_A1]) {
      for (const dias of [undefined, 30]) {
        expect(await codigo(fijar(quien, CO_A, true, dias)), `${quien} → CO_A`).toBe("42501");
        expect(await codigo(fijar(quien, CO_B, true, dias)), `${quien} → CO_B`).toBe("42501");
      }
    }
    expect(await estado(CO_A)).toEqual({ ve: false, hasta: null, espejo: false });
    // El coach con finanzas no se saca su propia fecha de fin.
    expect((await estado(CO_B)).hasta).toBe(await hastaEsperado(30));
  });

  it("el head coach de otra organización no alcanza a un coach de GOZS (P0002) ni lo cambia", async () => {
    expect(await codigo(fijar(HC_P, CO_A, true, 30))).toBe("P0002");
    expect(await estado(CO_A)).toEqual({ ve: false, hasta: null, espejo: false });
  });

  it("la lectura de Equipo es del head coach de esa organización: coach, alumno y otra org reciben 42501", async () => {
    for (const quien of [CO_A, AL_A1]) {
      expect(await codigo(equipo(quien))).toBe("42501");
      expect(await codigo(equipo(quien, ORG_GOZS))).toBe("42501");
    }
    expect(await codigo(equipo(HC_P, ORG_GOZS))).toBe("42501");
    // Sin argumento ve la suya, y solo la suya.
    const pirulo = await equipo(HC_P);
    expect(pirulo.miembros.map((m) => m.perfil_id).sort()).toEqual([HC_P, CO_P].sort());
    expect(pirulo.total_alumnos).toBe(1);
  });
});

describe("Equipo · lectura en un viaje (listar_equipo_org)", () => {
  it("trae el total de alumnos de la organización y cuántos ve cada persona", async () => {
    await fijar(HC_G, CO_B, true, null);
    const e = await equipo(HC_G, ORG_GOZS);
    // AL_BAJA no cuenta (está dado de baja) y el superadmin tampoco: tiene membresía en GOZS pero no entrena.
    expect(e.total_alumnos).toBe(3);
    // La base migrada ya trae un head coach en GOZS: se mira solo a los de este spec.
    const propios = new Set([HC_G, HC_G2, CO_A, CO_B, AL_A1, SUPER]);
    expect(e.miembros.map((m) => m.perfil_id).filter((id) => propios.has(id)).sort()).toEqual([HC_G, HC_G2, CO_A, CO_B].sort());
    expect(e.miembros.every((m) => m.rol === "HEAD_COACH" || m.rol === "COACH")).toBe(true);
    expect(miembro(e, HC_G)).toMatchObject({ rol: "HEAD_COACH", ve_finanzas: false, alumnos: 0, alumnos_asignados: 0, alumnos_visibles: 3 });
    // CO_A: titular de AL_A1 y apoyo de AL_A2.
    expect(miembro(e, CO_A)).toMatchObject({ rol: "COACH", ve_finanzas: false, alumnos: 1, alumnos_asignados: 2, alumnos_visibles: 2 });
    // CO_B: titular de AL_A2 y AL_B.
    expect(miembro(e, CO_B)).toMatchObject({ rol: "COACH", ve_finanzas: true, alumnos: 2, alumnos_asignados: 2, alumnos_visibles: 2 });
  });

  it("el superadmin la lee en la organización que eligió", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    const e = await equipo(SUPER, ORG_PIRULO);
    expect(e.miembros.map((m) => m.perfil_id).sort()).toEqual([HC_P, CO_P].sort());
    // GOZS-1905: con otra org en el argumento lee esa (nunca la activa), sin 403.
    const otra = await equipo(SUPER, ORG_GOZS);
    expect(otra.miembros.map((m) => m.perfil_id)).toEqual(expect.arrayContaining([HC_G, CO_A]));
    expect(otra.miembros.map((m) => m.perfil_id)).not.toContain(HC_P);
  });

  // GOZS-1886: el panel de plataforma, ante ese 42501, lee la tabla con la RLS de quien llama (misma consulta
  // que `leerEquipoSinRpc`). El superadmin ve el equipo de una org que no es la activa; nadie más lo ve.
  it("la lectura por tabla del panel: el superadmin ve el equipo de otra org; head coach y coach ajenos, nada", async () => {
    const SQL_PANEL = `SELECT perfil_id AS id FROM public.organizacion_miembros
      WHERE organizacion_id = '__ORG__' AND estado = 'ACTIVO' AND rol IN ('HEAD_COACH', 'COACH')`;
    const panel = (sub: string, org: string) => ids(sub, SQL_PANEL.replace("__ORG__", org));
    const propiosGozs = new Set([HC_G, HC_G2, CO_A, CO_B]);

    // Sin org elegida y con PIRULO activa: igual ve el equipo de GOZS.
    expect((await panel(SUPER, ORG_GOZS)).filter((id) => propiosGozs.has(id))).toEqual([...propiosGozs].sort());
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    expect((await panel(SUPER, ORG_GOZS)).filter((id) => propiosGozs.has(id))).toEqual([...propiosGozs].sort());

    // El RPC sigue cerrado y la tabla no abre nada a los demás roles.
    expect(await codigo(equipo(HC_P, ORG_GOZS))).toBe("42501");
    expect(await panel(HC_P, ORG_GOZS)).toEqual([]);
    expect(await panel(CO_P, ORG_GOZS)).toEqual([]);
    expect(await panel(CO_A, ORG_PIRULO)).toEqual([]);
  });
});

describe("Equipo · rastro en auditoria_cambios", () => {
  it("habilitar con fecha registra quién, a quién, qué y hasta cuándo; repetir la llamada no suma filas", async () => {
    const dia = await ultimoDia(30);
    const membresia = (await db.query<{ id: string }>(`SELECT id FROM public.organizacion_miembros WHERE perfil_id = $1`, [CO_A])).rows[0]!.id;
    await fijar(HC_G, CO_A, true, 30);
    await fijar(HC_G, CO_A, true, 30);
    const filas = await auditoria(CO_A);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      entidad_id: membresia,
      accion: "UPDATE",
      autorizado_por: HC_G,
      organizacion_id: ORG_GOZS,
      motivo: `Persona 04 ve finanzas en solo lectura hasta el ${dia.ddmmaaaa}`,
    });
    expect(filas[0]!.valores_anteriores).toMatchObject({ perfil_id: CO_A, rol: "COACH", ve_finanzas: false, ve_finanzas_hasta: null });
    expect(filas[0]!.valores_nuevos).toMatchObject({ perfil_id: CO_A, rol: "COACH", ve_finanzas: true, ve_finanzas_hasta: dia.iso });
  });

  it("sin fecha de fin, cambio de fecha y quitar: cada cambio deja su fila", async () => {
    await fijar(HC_G, CO_A, true, null);
    await fijar(HC_G2, CO_A, true, 30);
    await fijar(HC_G, CO_A, false);
    const filas = await auditoria(CO_A);
    expect(filas.map((f) => f.motivo)).toEqual([
      "Persona 04 ve finanzas en solo lectura, sin fecha de fin",
      `Persona 04 ve finanzas en solo lectura hasta el ${(await ultimoDia(30)).ddmmaaaa}`,
      "Persona 04 ya no ve finanzas",
    ]);
    expect(filas.map((f) => f.autorizado_por)).toEqual([HC_G, HC_G2, HC_G]);
  });

  it("nombrar head coach a un coach con finanzas: queda el cambio de rol y se apagan finanzas y fecha", async () => {
    await fijar(HC_G, CO_A, true, 30);
    expect(await codigo(como(HC_G, `SELECT public.cambiar_rol_miembro($1, 'HEAD_COACH')`, [CO_A]))).toBe("ok");
    expect(await estado(CO_A)).toEqual({ ve: false, hasta: null, espejo: false });
    const fila = (await auditoria(CO_A)).at(-1)!;
    expect(fila.motivo).toBe("Rol de Persona 04: de coach a head coach");
    expect(fila.autorizado_por).toBe(HC_G);
    expect(fila.valores_anteriores).toMatchObject({ rol: "COACH", ve_finanzas: true });
    expect(fila.valores_nuevos).toMatchObject({ rol: "HEAD_COACH", ve_finanzas: false, ve_finanzas_hasta: null });
  });

  it("el interruptor viejo de la ficha (perfiles.acceso_financiero) también deja rastro y habilita sin fecha", async () => {
    expect(await codigo(como(HC_G, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [CO_A]))).toBe("ok");
    expect(await estado(CO_A)).toEqual({ ve: true, hasta: null, espejo: true });
    const fila = (await auditoria(CO_A)).at(-1)!;
    expect(fila).toMatchObject({ autorizado_por: HC_G, motivo: "Persona 04 ve finanzas en solo lectura, sin fecha de fin" });
  });

  it("lo lee el head coach de la organización; ni el coach afectado ni otra organización", async () => {
    await fijar(HC_G, CO_A, true, 30);
    const contar = async (sub: string) =>
      Number((await como<{ n: string }>(sub, `SELECT count(*) AS n FROM public.auditoria_cambios WHERE entidad = 'organizacion_miembros'`)).rows[0]!.n);
    expect(await contar(HC_G)).toBe(1);
    expect(await contar(HC_G2)).toBe(1);
    expect(await contar(CO_A)).toBe(0);
    expect(await contar(HC_P)).toBe(0);
  });
});

describe("Equipo · los rechazos de la base son los motivos que muestra el panel", () => {
  it("un head coach no le saca el rol a otro: necesita la mayoría (42501)", async () => {
    const r = await resultado(como(HC_G, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [HC_G2]));
    expect(r.codigo).toBe("42501");
    expect(r.mensaje).toContain(MOTIVO_MAYORIA);
    // Tampoco a sí mismo.
    expect((await resultado(como(HC_G, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [HC_G]))).mensaje).toContain(MOTIVO_MAYORIA);
  });

  it("el superadmin lo degrada sin votación (queda el rastro), pero no deja la organización sin head coach", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
    expect(await codigo(como(SUPER, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [HC_G2]))).toBe("ok");
    expect((await auditoria(HC_G2)).at(-1)!.motivo).toBe("Rol de Persona 03: de head coach a coach");
    // PIRULO tiene un solo head coach.
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    const ultimo = await resultado(como(SUPER, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [HC_P]));
    expect(ultimo.codigo).toBe("22023");
    expect(ultimo.mensaje).toContain(MOTIVO_PISO);
  });
});
