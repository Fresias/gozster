import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1765 · Multi-org 4/9, lote 1 (ADR-008 §2.4): aislamiento por org en la RLS.
// Datos sintéticos de dos orgs: GOZS (head coach, coach con un alumno asignado, alumno del head
// coach) y PIRULO (head coach y su alumno). El superadmin es miembro de GOZS y elige la org activa.

const uid = (n: number) => `17650000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3);
const A1 = uid(4); // alumno de GOZS asignado a CO_G
const A2 = uid(5); // alumno de GOZS asignado a HC_G
const HC_P = uid(6);
const A_P = uid(7); // alumno de PIRULO asignado a HC_P
const A_M = uid(8); // GOZS-1821: alumno de PIRULO que el superadmin mueve a GOZS

const EJ_GOZS = "17650000-0000-4000-8000-0000000e0001";
const EJ_PIRULO = "17650000-0000-4000-8000-0000000e0002";
const EJ_GLOBAL = "17650000-0000-4000-8000-0000000e0003";
const SES_A1 = "17650000-0000-4000-8000-0000000d0001";
const SES_A2 = "17650000-0000-4000-8000-0000000d0002";
const SES_AP = "17650000-0000-4000-8000-0000000d0003";
const MEM_G = "17650000-0000-4000-8000-0000000c0001";
const MEM_P = "17650000-0000-4000-8000-0000000c0002";
const CONTR_A1 = "17650000-0000-4000-8000-0000000b0001";
const CONTR_AP = "17650000-0000-4000-8000-0000000b0002";
const COBRO_A1 = "17650000-0000-4000-8000-0000000a0001";
const COBRO_AP = "17650000-0000-4000-8000-0000000a0002";
const PLAN_A1 = "17650000-0000-4000-8000-000000090001";
const PLAN_AP = "17650000-0000-4000-8000-000000090002";
const DIA_A1 = "17650000-0000-4000-8000-000000080001";
const DIA_AP = "17650000-0000-4000-8000-000000080002";
const CONV_A1 = "17650000-0000-4000-8000-000000070001";
const CONV_AP = "17650000-0000-4000-8000-000000070002";
const CLASE_G = "17650000-0000-4000-8000-000000060001";
const CLASE_P = "17650000-0000-4000-8000-000000060002";
const RES_A1 = "17650000-0000-4000-8000-000000050001";
const RES_AP = "17650000-0000-4000-8000-000000050002";
const SES_AM = "17650000-0000-4000-8000-0000000d0004";
const CONV_AM = "17650000-0000-4000-8000-000000070003";

// Desde el catálogo, no a mano: una tabla nueva con organizacion_id entra sola al barrido
// (organizacion_miembros/organizacion_features tienen su RLS propia por org, GOZS-1763).
let TABLAS_NEGOCIO: string[] = [];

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

async function errorDe(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("se esperaba un error y la sentencia pasó");
}

const ids = async (sub: string, sql: string, params: unknown[] = []) =>
  (await como<{ id: string }>(sub, sql, params)).rows.map((r) => r.id).sort();

const escalar = async <T>(sub: string, expr: string, params: unknown[] = []) =>
  (await como<{ v: T }>(sub, `SELECT ${expr} AS v`, params)).rows[0]!.v;

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string | null) {
  const email = `${id.slice(-4)}@t1765`;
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
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  TABLAS_NEGOCIO = (await db.query<{ t: string }>(
    `SELECT c.table_name AS t FROM information_schema.columns c
     JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name AND x.table_type = 'BASE TABLE'
     WHERE c.table_schema = 'public' AND c.column_name = 'organizacion_id'
       AND c.table_name NOT IN ('organizacion_miembros', 'organizacion_features')
     ORDER BY 1`,
  )).rows.map((r) => r.t);

  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1765')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  // GOZS-1788: con dos orgs, un alta sin sesión ya no cae en GOZS por defecto; va con su org, como
  // la hacen las Edge Functions (alta-alumno-directa, invitacion-miembro).
  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS);
  await altaUsuario(A2, "ALUMNO", HC_G, ORG_GOZS);
  // PIRULO entra por raw_app_meta_data.organizacion_id, como lo hace la Edge Function de alta.
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(A_P, "ALUMNO", HC_P, ORG_PIRULO);

  // Datos de negocio de las dos orgs. Las tablas con alumno toman la org del alumno (trigger);
  // las demás se cargan con la org explícita (las siembra el dueño de la base, sin sesión).
  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES
      ('${EJ_GOZS}', 'Propio GOZS', '${HC_G}', '${ORG_GOZS}'),
      ('${EJ_PIRULO}', 'Propio PIRULO', '${HC_P}', '${ORG_PIRULO}');
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_GLOBAL}', 'Global 1765');

    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
      ('${PLAN_A1}', '${CO_G}', '${A1}', 'Plan A1', 'ACTIVO', 'DE_ALUMNO'),
      ('${PLAN_AP}', '${HC_P}', '${A_P}', 'Plan AP', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES
      ('${DIA_A1}', '${PLAN_A1}', 'Día 1', 1, '${ORG_GOZS}'),
      ('${DIA_AP}', '${PLAN_AP}', 'Día 1', 1, '${ORG_PIRULO}');
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
      ('${DIA_A1}', '${EJ_GOZS}', 1, 3, '10', '${ORG_GOZS}'),
      ('${DIA_AP}', '${EJ_PIRULO}', 1, 3, '10', '${ORG_PIRULO}');

    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'Pase GOZS', NULL, 2, 1, 35000, '${ORG_GOZS}'),
      ('${MEM_P}', 'Pase PIRULO', NULL, 2, 1, 20000, '${ORG_PIRULO}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES
      ('${CONTR_A1}', '${A1}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEM_G}', 35000),
      ('${CONTR_AP}', '${A_P}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEM_P}', 20000);
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${COBRO_A1}', '${CONTR_A1}', '${A1}', date_trunc('month', CURRENT_DATE)::date, 35000, CURRENT_DATE + 5),
      ('${COBRO_AP}', '${CONTR_AP}', '${A_P}', date_trunc('month', CURRENT_DATE)::date, 20000, CURRENT_DATE + 5);
    INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key) VALUES
      ('${CONTR_A1}', '${A1}', '${COBRO_A1}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1765-a1'),
      ('${CONTR_AP}', '${A_P}', '${COBRO_AP}', 20000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1765-ap');

    INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, volumen_total_kg) VALUES
      ('${SES_A1}', '${A1}', 50, 1200),
      ('${SES_A2}', '${A2}', 45, 900),
      ('${SES_AP}', '${A_P}', 40, 800);
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, organizacion_id) VALUES
      ('${SES_A1}', '${EJ_GOZS}', 1, 80, 10, true, '${ORG_GOZS}'),
      ('${SES_AP}', '${EJ_PIRULO}', 1, 60, 10, true, '${ORG_PIRULO}');
    INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad) VALUES
      ('${A1}', '${EJ_GOZS}', 'RODILLA', 'LEVE'),
      ('${A_P}', '${EJ_PIRULO}', 'HOMBRO', 'LEVE');

    INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${CONV_A1}', '${A1}'), ('${CONV_AP}', '${A_P}');
    INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, organizacion_id) VALUES
      ('${CONV_A1}', '${A1}', 'Hola coach', '${ORG_GOZS}'),
      ('${CONV_AP}', '${A_P}', 'Hola PIRULO', '${ORG_PIRULO}');

    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, estado, organizacion_id) VALUES
      ('${CLASE_G}', 'FUNCIONAL', now() - interval '2 hours', 60, 12, 'PROGRAMADA', '${ORG_GOZS}'),
      ('${CLASE_P}', 'FUNCIONAL', now() - interval '2 hours', 60, 12, 'PROGRAMADA', '${ORG_PIRULO}');
    INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
      ('${RES_A1}', '${CLASE_G}', '${A1}', 'ANOTADO'),
      ('${RES_AP}', '${CLASE_P}', '${A_P}', 'ANOTADO');
    INSERT INTO public.feedback_clase (reserva_id, sensacion, organizacion_id) VALUES
      ('${RES_A1}', 3, '${ORG_GOZS}'),
      ('${RES_AP}', 4, '${ORG_PIRULO}');

    INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud) VALUES
      ('${A1}', 'v1', true, true), ('${A_P}', 'v1', true, true);
    INSERT INTO public.errores_app (usuario_id, contexto, mensaje_humano) VALUES
      ('${A1}', 't1765', 'Error A1'), ('${A_P}', 't1765', 'Error AP');
    INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, autorizado_por, organizacion_id) VALUES
      ('contrataciones', '${CONTR_A1}', 'CREACION', '${HC_G}', '${ORG_GOZS}'),
      ('contrataciones', '${CONTR_AP}', 'CREACION', '${HC_P}', '${ORG_PIRULO}');
  `);
}, 120_000);

describe("GOZS-1765 · aislamiento por org en la RLS (GOZS vs PIRULO)", () => {
  it("cada tabla de negocio tiene una política RESTRICTIVE por mi_organizacion() que cubre lectura y escritura", async () => {
    const r = await db.query<{ tabla: string; cmds: string[] }>(
      `SELECT tablename AS tabla, array_agg(DISTINCT cmd ORDER BY cmd) AS cmds
       FROM pg_policies
       WHERE schemaname = 'public' AND permissive = 'RESTRICTIVE'
         AND (qual LIKE '%mi_organizacion()%' OR with_check LIKE '%mi_organizacion()%')
       GROUP BY tablename`,
    );
    const porTabla = new Map(r.rows.map((x) => [x.tabla, x.cmds]));
    for (const t of TABLAS_NEGOCIO) {
      const cmds = porTabla.get(t);
      expect(cmds, t).toBeDefined();
      expect(cmds!.includes("ALL") || ["DELETE", "INSERT", "SELECT", "UPDATE"].every((c) => cmds!.includes(c)), t).toBe(true);
    }
    expect(TABLAS_NEGOCIO.length).toBeGreaterThanOrEqual(30);
    expect(porTabla.get("perfiles")).toEqual(["DELETE", "INSERT", "SELECT", "UPDATE"]);
    expect(porTabla.get("errores_app")).toEqual(["SELECT"]);
    expect(porTabla.get("consentimientos_datos")).toEqual(["SELECT"]);
  });

  // QA ronda 1: consentimientos_datos quedó afuera de una lista fija. Regla general desde el catálogo:
  // toda tabla cuya RLS permisiva abre filas por rol (es_admin, es_entrenador_*, mis_alumnos*,
  // tiene_acceso_financiero) necesita su RESTRICTIVE por org, o un head coach vería otra org.
  it("toda tabla con una política permisiva por rol tiene su RESTRICTIVE por mi_organizacion()", async () => {
    const r = await db.query<{ t: string }>(
      `SELECT DISTINCT p.tablename AS t FROM pg_policies p
       WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
         AND coalesce(p.qual, '') || coalesce(p.with_check, '') ~ '(es_admin|es_entrenador|mis_alumnos|tiene_acceso_financiero)'
         AND NOT EXISTS (
           SELECT 1 FROM pg_policies x
           WHERE x.schemaname = 'public' AND x.tablename = p.tablename AND x.permissive = 'RESTRICTIVE'
             AND coalesce(x.qual, '') || coalesce(x.with_check, '') LIKE '%mi_organizacion()%'
             AND (x.cmd = 'ALL' OR x.cmd = p.cmd)
         )
       ORDER BY 1`,
    );
    expect(r.rows).toEqual([]);
  });

  // GOZS-1788 (#1): private.marcas_alumno_ejercicio tenía grant a authenticated sin RESTRICTIVE por org
  // y vista_ranking (INVOKER) la leía. Toda tabla de private que authenticated puede tocar entra al barrido.
  it("toda tabla de private con grant a authenticated tiene RLS y una RESTRICTIVE por mi_organizacion() por cada permiso", async () => {
    const r = await db.query<{ t: string; priv: string }>(
      `SELECT g.table_name AS t, g.privilege_type AS priv
       FROM information_schema.role_table_grants g
       JOIN pg_class c ON c.relname = g.table_name AND c.relnamespace = 'private'::regnamespace AND c.relkind = 'r'
       WHERE g.table_schema = 'private' AND g.grantee IN ('authenticated', 'PUBLIC')
         AND g.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
         AND (NOT c.relrowsecurity OR NOT EXISTS (
           SELECT 1 FROM pg_policies x
           WHERE x.schemaname = 'private' AND x.tablename = g.table_name AND x.permissive = 'RESTRICTIVE'
             AND x.roles && ARRAY['authenticated', 'public']::name[]
             AND coalesce(x.qual, '') || coalesce(x.with_check, '') LIKE '%mi_organizacion()%'
             AND (x.cmd = 'ALL' OR x.cmd = g.privilege_type)
         ))
       ORDER BY 1, 2`,
    );
    expect(r.rows).toEqual([]);
    // El barrido no está vacío: hoy marcas_alumno_ejercicio es la tabla de private expuesta.
    const expuestas = await db.query<{ t: string }>(
      `SELECT DISTINCT table_name AS t FROM information_schema.role_table_grants
       WHERE table_schema = 'private' AND grantee = 'authenticated' AND privilege_type = 'SELECT'`,
    );
    expect(expuestas.rows.map((x) => x.t)).toContain("marcas_alumno_ejercicio");
  });

  it("ninguna tabla pública queda sin RLS", async () => {
    const r = await db.query<{ t: string }>(
      `SELECT c.relname AS t FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity`,
    );
    expect(r.rows).toEqual([]);
  });

  it("el alta con raw_app_meta_data.organizacion_id entra a esa org y el espejo deja perfiles.rol alineado", async () => {
    const m = await db.query<{ perfil_id: string; org: string; rol: string; rol_perfil: string }>(
      `SELECT m.perfil_id, m.organizacion_id AS org, m.rol::text, p.rol::text AS rol_perfil
       FROM public.organizacion_miembros m JOIN public.perfiles p ON p.id = m.perfil_id
       WHERE m.perfil_id = ANY($1) ORDER BY m.perfil_id`,
      [[HC_G, CO_G, A1, HC_P, A_P]],
    );
    expect(m.rows).toEqual([
      { perfil_id: HC_G, org: ORG_GOZS, rol: "HEAD_COACH", rol_perfil: "ADMIN" },
      { perfil_id: CO_G, org: ORG_GOZS, rol: "COACH", rol_perfil: "ENTRENADOR" },
      { perfil_id: A1, org: ORG_GOZS, rol: "ALUMNO", rol_perfil: "ALUMNO" },
      { perfil_id: HC_P, org: ORG_PIRULO, rol: "HEAD_COACH", rol_perfil: "ADMIN" },
      { perfil_id: A_P, org: ORG_PIRULO, rol: "ALUMNO", rol_perfil: "ALUMNO" },
    ]);
  });

  describe("head coach de PIRULO", () => {
    it("no ve ninguna fila de GOZS en ninguna tabla de negocio (y las tablas sembradas tienen filas de GOZS)", async () => {
      let sembradas = 0;
      for (const t of TABLAS_NEGOCIO) {
        const gozs = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${t} WHERE organizacion_id = $1`, [ORG_GOZS])).rows[0]!.n;
        if (gozs > 0) sembradas += 1;
        const visto = (await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.${t} WHERE organizacion_id IS DISTINCT FROM $1`, [ORG_PIRULO])).rows[0]!.n;
        // ejercicios: el catálogo global (organizacion_id NULL) es de plataforma, no de GOZS. GOZS-1768: PIRULO no
        // tiene la feature CATALOGO_EJERCICIOS, así que del catálogo solo ve los que ya usan sus rutinas o registros.
        const esperado = t === "ejercicios"
          ? (await db.query<{ n: number }>(
              `SELECT count(*)::int AS n FROM public.ejercicios e WHERE e.organizacion_id IS NULL AND (
                 EXISTS (SELECT 1 FROM public.ejercicios_en_rutina er WHERE er.ejercicio_id = e.id AND er.organizacion_id = $1)
                 OR EXISTS (SELECT 1 FROM public.registro_series rs WHERE rs.ejercicio_id = e.id AND rs.organizacion_id = $1))`,
              [ORG_PIRULO],
            )).rows[0]!.n
          : 0;
        expect(visto, t).toBe(esperado);
      }
      expect(sembradas).toBeGreaterThanOrEqual(18);
    });

    it("ve lo de su org: su alumno, su sesión, su cobro y su plan de membresía", async () => {
      expect(await ids(HC_P, `SELECT id FROM public.perfiles`)).toEqual([HC_P, A_P].sort());
      expect(await ids(HC_P, `SELECT id FROM public.registro_sesiones`)).toEqual([SES_AP]);
      expect(await ids(HC_P, `SELECT id FROM public.cobros`)).toEqual([COBRO_AP]);
      expect(await ids(HC_P, `SELECT id FROM public.planes_membresia`)).toEqual([MEM_P]);
    });

    it("no lee los consentimientos de GOZS (datos de salud); el de su alumno sí", async () => {
      expect((await como<{ u: string }>(HC_P, `SELECT user_id::text AS u FROM public.consentimientos_datos`)).rows).toEqual([{ u: A_P }]);
      expect((await como<{ u: string }>(HC_G, `SELECT user_id::text AS u FROM public.consentimientos_datos`)).rows).toEqual([{ u: A1 }]);
    });

    it("no ve perfiles, errores ni membresías de GOZS", async () => {
      expect(await ids(HC_P, `SELECT id FROM public.perfiles WHERE id = ANY($1)`, [[HC_G, CO_G, A1, A2, SUPER]])).toEqual([]);
      expect((await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.errores_app WHERE usuario_id <> $1`, [A_P])).rows[0]!.n).toBe(0);
      expect((await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.organizacion_miembros WHERE organizacion_id <> $1`, [ORG_PIRULO])).rows[0]!.n).toBe(0);
    });
  });

  describe("head coach de GOZS", () => {
    it("ve toda su org y nada de PIRULO", async () => {
      expect(await ids(HC_G, `SELECT id FROM public.registro_sesiones`)).toEqual([SES_A1, SES_A2].sort());
      expect(await ids(HC_G, `SELECT id FROM public.cobros`)).toEqual([COBRO_A1]);
      expect(await ids(HC_G, `SELECT id FROM public.perfiles WHERE id = ANY($1)`, [[A1, A2, A_P, HC_P]])).toEqual([A1, A2].sort());
    });
  });

  describe("coach de GOZS", () => {
    it("ve solo a su alumno asignado: perfil, sesiones, plan y molestias", async () => {
      expect(await ids(CO_G, `SELECT id FROM public.perfiles`)).toEqual([CO_G, A1].sort());
      expect(await ids(CO_G, `SELECT id FROM public.registro_sesiones`)).toEqual([SES_A1]);
      expect(await ids(CO_G, `SELECT id FROM public.planes_entrenamiento WHERE alumno_id IS NOT NULL`)).toEqual([PLAN_A1]);
      expect((await como<{ a: string }>(CO_G, `SELECT alumno_id::text AS a FROM public.alumno_historial_dolor`)).rows).toEqual([{ a: A1 }]);
    });

    it("sin permiso financiero no ve cobros", async () => {
      expect(await ids(CO_G, `SELECT id FROM public.cobros`)).toEqual([]);
    });
  });

  describe("alumno", () => {
    it("ve solo lo suyo, como antes", async () => {
      expect(await ids(A1, `SELECT id FROM public.perfiles`)).toEqual([A1]);
      expect(await ids(A1, `SELECT id FROM public.registro_sesiones`)).toEqual([SES_A1]);
      expect(await ids(A1, `SELECT id FROM public.cobros`)).toEqual([COBRO_A1]);
    });

    it("registra su sesión y la fila queda en su org", async () => {
      const r = await como<{ org: string }>(
        A_P,
        `INSERT INTO public.registro_sesiones (alumno_id, duracion_minutos, volumen_total_kg) VALUES ($1, 30, 500) RETURNING organizacion_id::text AS org`,
        [A_P],
      );
      expect(r.rows).toEqual([{ org: ORG_PIRULO }]);
    });
  });

  describe("superadmin", () => {
    it("elige la org activa y ve esa org como head coach (sin ver la otra)", async () => {
      await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
      expect(await escalar<string>(SUPER, `public.mi_organizacion()::text`)).toBe(ORG_PIRULO);
      expect(await escalar<string>(SUPER, `public.mi_rol_org()::text`)).toBe("HEAD_COACH");
      const alumnos = (await como<{ a: string }>(SUPER, `SELECT DISTINCT alumno_id::text AS a FROM public.registro_sesiones WHERE alumno_id <> $1`, [SUPER])).rows;
      expect(alumnos).toEqual([{ a: A_P }]);

      await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
      expect(await ids(SUPER, `SELECT id FROM public.registro_sesiones WHERE alumno_id <> $1`, [SUPER])).toEqual([SES_A1, SES_A2].sort());
      expect(await escalar<boolean>(SUPER, `public.es_admin()`)).toBe(true);
    });

    it("sigue como ADMIN en perfiles aunque su rol en la org no sea HEAD_COACH", async () => {
      expect((await db.query<{ rol: string }>(`SELECT rol::text FROM public.perfiles WHERE id = $1`, [SUPER])).rows).toEqual([{ rol: "ADMIN" }]);
    });

    it("una org inexistente se rechaza", async () => {
      const e = await errorDe(como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, ["00000000-0000-4000-8000-00000000dead"]));
      expect(e.code).toBe("22023");
    });
  });

  describe("espejo de rol", () => {
    it("un cambio de perfiles.rol mueve el rol en la org y un cambio en la org mueve perfiles.rol", async () => {
      await db.query(`UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = $1`, [A2]);
      expect((await db.query<{ rol: string }>(`SELECT rol::text FROM public.organizacion_miembros WHERE perfil_id = $1`, [A2])).rows).toEqual([{ rol: "COACH" }]);
      await db.query(`UPDATE public.organizacion_miembros SET rol = 'ALUMNO' WHERE perfil_id = $1`, [A2]);
      expect((await db.query<{ rol: string }>(`SELECT rol::text FROM public.perfiles WHERE id = $1`, [A2])).rows).toEqual([{ rol: "ALUMNO" }]);
    });
  });

  // GOZS-1821 (auditoría GOZS-1819, H1): la RESTRICTIVE deja pasar «alumno_id = auth.uid()» también en el
  // WITH CHECK, así que el alumno podía reescribir organizacion_id de sus filas y mandar su historial
  // (sesiones, series, chat, molestias: datos de salud) a otra org, en los dos sentidos.
  describe("GOZS-1821 · el alumno no cambia la org de sus filas", () => {
    const FILAS_DE = (sesion: string, conversacion: string, alumno: string) => [
      { tabla: "registro_sesiones", where: "id = $2", param: sesion },
      { tabla: "registro_series", where: "sesion_id = $2", param: sesion },
      { tabla: "conversaciones", where: "id = $2", param: conversacion },
      { tabla: "alumno_historial_dolor", where: "alumno_id = $2", param: alumno },
    ];

    // 42501 o 0 filas: cualquiera de los dos deja la fila donde estaba.
    async function intentoMoverOrg(sub: string, tabla: string, where: string, param: string, destino: string) {
      try {
        const r = await como(sub, `UPDATE public.${tabla} SET organizacion_id = $1 WHERE ${where} RETURNING 1`, [destino, param]);
        return `${r.rows.length} filas`;
      } catch (e) {
        return (e as { code?: string }).code ?? String(e);
      }
    }

    const orgsDe = async (tabla: string, where: string, param: string) =>
      (await db.query<{ o: string }>(
        `SELECT DISTINCT organizacion_id::text AS o FROM public.${tabla} WHERE ${where.replace("$2", "$1")}`,
        [param],
      )).rows.map((r) => r.o);

    it("toda tabla de negocio tiene el trigger que deja organizacion_id inmutable", async () => {
      const r = await db.query<{ t: string }>(
        `SELECT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND g.tgname = 'organizacion_id_inmutable' AND NOT g.tgisinternal`,
      );
      const con = new Set(r.rows.map((x) => x.t));
      expect(TABLAS_NEGOCIO.filter((t) => !con.has(t))).toEqual([]);
    });

    it("el alumno de PIRULO no pasa su sesión, serie, conversación ni molestia a GOZS", async () => {
      for (const { tabla, where, param } of FILAS_DE(SES_AP, CONV_AP, A_P)) {
        expect(await orgsDe(tabla, where, param), `${tabla} sembrada`).toEqual([ORG_PIRULO]);
        expect(await intentoMoverOrg(A_P, tabla, where, param, ORG_GOZS), tabla).toMatch(/^(42501|0 filas)$/);
        expect(await orgsDe(tabla, where, param), tabla).toEqual([ORG_PIRULO]);
      }
      // Sigue pudiendo editar su sesión: lo que se corta es la org, no la escritura.
      const r = await como(A_P, `UPDATE public.registro_sesiones SET duracion_minutos = 41 WHERE id = $1 RETURNING 1`, [SES_AP]);
      expect(r.rows.length).toBe(1);
    });

    it("tampoco en el otro sentido: el alumno de GOZS no pasa su historial a PIRULO", async () => {
      for (const { tabla, where, param } of FILAS_DE(SES_A1, CONV_A1, A1)) {
        expect(await intentoMoverOrg(A1, tabla, where, param, ORG_PIRULO), tabla).toMatch(/^(42501|0 filas)$/);
        expect(await orgsDe(tabla, where, param), tabla).toEqual([ORG_GOZS]);
      }
    });

    it("movido con mover_persona_org, no se lleva su historial: el head coach de origen lo ve completo y la org nueva no ve nada", async () => {
      await altaUsuario(A_M, "ALUMNO", HC_P, ORG_PIRULO);
      await db.exec(`
        INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, volumen_total_kg) VALUES ('${SES_AM}', '${A_M}', 35, 700);
        INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, organizacion_id)
          VALUES ('${SES_AM}', '${EJ_PIRULO}', 1, 50, 8, true, '${ORG_PIRULO}');
        INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad) VALUES ('${A_M}', '${EJ_PIRULO}', 'CODO', 'LEVE');
        INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${CONV_AM}', '${A_M}');
      `);
      const filas = FILAS_DE(SES_AM, CONV_AM, A_M);
      for (const { tabla, where, param } of filas) expect(await orgsDe(tabla, where, param), `${tabla} sembrada`).toEqual([ORG_PIRULO]);

      await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
      await como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [A_M, ORG_GOZS]);
      expect(await escalar<string>(A_M, `public.mi_organizacion()::text`)).toBe(ORG_GOZS);

      // Ya en GOZS, mi_organizacion() le daría GOZS: el WITH CHECK solo no alcanza, la org es inmutable.
      for (const { tabla, where, param } of filas) {
        expect(await intentoMoverOrg(A_M, tabla, where, param, ORG_GOZS), tabla).toMatch(/^(42501|0 filas)$/);
        expect(await orgsDe(tabla, where, param), tabla).toEqual([ORG_PIRULO]);
      }

      expect(await ids(HC_P, `SELECT id FROM public.registro_sesiones WHERE alumno_id = $1`, [A_M])).toEqual([SES_AM]);
      expect((await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`, [SES_AM])).rows[0]!.n).toBe(1);
      expect((await como<{ n: number }>(HC_P, `SELECT count(*)::int AS n FROM public.alumno_historial_dolor WHERE alumno_id = $1`, [A_M])).rows[0]!.n).toBe(1);
      expect(await ids(HC_P, `SELECT id FROM public.conversaciones WHERE alumno_id = $1`, [A_M])).toEqual([CONV_AM]);

      expect(await ids(HC_G, `SELECT id FROM public.registro_sesiones WHERE alumno_id = $1`, [A_M])).toEqual([]);
      expect((await como<{ n: number }>(HC_G, `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`, [SES_AM])).rows[0]!.n).toBe(0);
      expect((await como<{ n: number }>(HC_G, `SELECT count(*)::int AS n FROM public.alumno_historial_dolor WHERE alumno_id = $1`, [A_M])).rows[0]!.n).toBe(0);
      expect(await ids(HC_G, `SELECT id FROM public.conversaciones WHERE alumno_id = $1`, [A_M])).toEqual([]);
    });

    it("sin usuario en sesión (service_role, mantenimiento) la org se puede corregir", async () => {
      await db.query(`UPDATE public.registro_sesiones SET organizacion_id = $1 WHERE id = $2`, [ORG_GOZS, SES_AM]);
      expect(await orgsDe("registro_sesiones", "id = $2", SES_AM)).toEqual([ORG_GOZS]);
      await db.query(`UPDATE public.registro_sesiones SET organizacion_id = $1 WHERE id = $2`, [ORG_PIRULO, SES_AM]);
    });
  });
});
