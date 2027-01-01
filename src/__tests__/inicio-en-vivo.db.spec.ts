import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// Inicio · «Entrenando ahora» y «Actividad» (20261231266000): bloques `entrenando_ahora` y `actividad` de
// sync_studio, descartes por persona (public.actividad_descartes, public.descartar_actividad) y series bajo
// demanda (public.sesion_en_vivo_series). Quién ve qué: head coach, toda su organización; coach, sus
// asignados; alumno, nada; otra organización, nada. Dos orgs, datos inventados.

const MIG = "20261231266000_inicio_en_vivo.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");
// GOZS-1871: «Cobros por confirmar» suma el aviso de pago informado a «Actividad». Va después de MIG.
const MIG_PAGOS = "20261231274000_pagos_informados_por_confirmar.sql";
const SQL_MIG_PAGOS = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG_PAGOS), "utf-8");

const uid = (n: number) => `26600000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2); // head coach de GOZS; también entrena (su sesión nunca le sale a él)
const HC2_G = uid(3); // segundo head coach de GOZS
const CO_A = uid(4); // coach con finanzas: titular de A1 y A2, apoyo de A4
const CO_B = uid(5); // coach sin finanzas: titular de A3, A4, A5 y A6
const A1 = uid(11); // entrena ahora (2 de 3 series del primer ejercicio); informó un pago
const A2 = uid(12); // entrena ahora, sin día; molestia sin atender desde que empezó, con datos de salud
const A3 = uid(13); // entrena ahora; molestia alta, pero NO aceptó los datos de salud
const A4 = uid(14); // terminó hace 1 hora
const A5 = uid(15); // en curso sin datos hace 4 horas (vencida)
const A6 = uid(16); // terminó hace 30 horas (fuera de la ventana) y cierre automático hace 2 horas
const HC_P = uid(31);
const A_P = uid(32); // PIRULO: entrena ahora, terminó otra hace 1 hora e informó un pago

const EJ_1 = uid(101);
const EJ_2 = uid(102);
const EJ_LIBRE = uid(103);
const EJ_P = uid(104);
const PLAN_A1 = uid(201);
const PLAN_AP = uid(202);
const DIA_A1 = uid(301);
const DIA_AP = uid(302);
const S_A1 = uid(401);
const S_A2 = uid(402);
const S_A3 = uid(403);
const S_A4_FIN = uid(404);
const S_A5_VIEJA = uid(405);
const S_A6_ANTIGUA = uid(406);
const S_A6_AUTO = uid(407);
const S_HC = uid(408);
const S_AP = uid(409);
const S_AP_FIN = uid(410);
const S_A1_CLASE = uid(411);
const MEM_G = uid(501);
const MEM_P = uid(502);
const CONTR_A1 = uid(503);
const COBRO_A1 = uid(504);
const PAGO_A1 = uid(505);
const CONTR_AP = uid(506);
const COBRO_AP = uid(507);
const PAGO_AP = uid(508);
const CLASE_G = uid(601);

const MONTO_A1 = 31700;
// Texto libre sembrado donde NO puede viajar.
const NOTA_SERIE = "me tiro el hombro al subir";
const NOTA_DOLOR = "pinchazo al bajar la barra";
const NOTA_PAGO = "pago con la cuenta de mi hermana";
const PROHIBIDOS = [NOTA_SERIE, NOTA_DOLOR, NOTA_PAGO, "video-266", "RODILLA", "eva"];

interface SesionViva {
  sesion_id: string;
  alumno_id: string;
  alumno_nombre: string;
  dia_nombre: string | null;
  rutina_nombre: string | null;
  empezo_at: string;
  ultimo_dato_at: string;
  ejercicios_total: number | null;
  ejercicios_hechos: number;
  series_hechas: number;
  ejercicio_actual: string | null;
  dolor: "alto" | "medio" | "bajo" | null;
}
interface BloqueVivo {
  total: number;
  sesiones: SesionViva[];
}
interface Aviso {
  id: string;
  tipo: "pago_informado" | "sesion_terminada";
  ref_id: string;
  alumno_id: string;
  alumno_nombre: string;
  cuando: string;
  monto?: number | null;
  dia_nombre?: string | null;
  duracion_min?: number | null;
  cierre_automatico?: boolean;
}
interface BloqueActividad {
  avisos: Aviso[];
}
interface Respuesta {
  sin_cambios: boolean;
  versiones: Record<string, string>;
  bloques: { entrenando_ahora?: BloqueVivo; actividad?: BloqueActividad } & Record<string, unknown>;
}
interface Series {
  sesion_id: string;
  ultimo_dato_at: string;
  ejercicios: {
    ejercicio_id: string;
    nombre: string;
    series_previstas: number | null;
    series_hechas: number;
    es_actual: boolean;
    series: { numero: number; peso_kg: number; reps: number; rpe: number | null; tipo: string }[];
  }[];
}

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

type Rol = "authenticated" | "anon";

function como<T>(sub: string | null, sql: string, params: unknown[] = [], rol: Rol = "authenticated") {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

const CLAVES = { entrenando_ahora: null, actividad: null } as Record<string, unknown>;

async function sync(sub: string, versiones: Record<string, unknown> | null = CLAVES): Promise<Respuesta> {
  const r = await como<{ res: Respuesta }>(sub, `SELECT public.sync_studio($1::jsonb) AS res`, [
    versiones === null ? null : JSON.stringify(versiones),
  ]);
  return r.rows[0]!.res;
}
const vivo = async (sub: string) => (await sync(sub)).bloques.entrenando_ahora!;
const actividad = async (sub: string) => (await sync(sub)).bloques.actividad!;
const alumnosDe = (b: BloqueVivo) => b.sesiones.map((s) => s.alumno_id).sort();
const refsDe = (b: BloqueActividad) => b.avisos.map((a) => a.ref_id);

const series = async (sub: string | null, sesion: string, rol: Rol = "authenticated") =>
  (await como<{ r: Series }>(sub, `SELECT public.sesion_en_vivo_series($1) AS r`, [sesion], rol)).rows[0]!.r;
const descartar = (sub: string | null, tipo: string | null, id: string | null, rol: Rol = "authenticated") =>
  como(sub, `SELECT public.descartar_actividad($1, $2)`, [tipo, id], rol);

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string, nombre: string) {
  const email = `${id.slice(-4)}@t266`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
       nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, nombre, rol, profesor],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await aplicarMigracion(db, SQL_MIG); // idempotente: ya la aplicó el snapshot
  await aplicarMigracion(db, SQL_MIG);
  await aplicarMigracion(db, SQL_MIG_PAGOS); // reaplicar MIG vuelve atrás las funciones de Actividad

  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t266')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS, "Head Uno");
  await altaUsuario(HC2_G, "ADMIN", null, ORG_GOZS, "Head Dos");
  await altaUsuario(CO_A, "ENTRENADOR", null, ORG_GOZS, "Coach A");
  await altaUsuario(CO_B, "ENTRENADOR", null, ORG_GOZS, "Coach B");
  await altaUsuario(A1, "ALUMNO", CO_A, ORG_GOZS, "Alumno Uno");
  await altaUsuario(A2, "ALUMNO", CO_A, ORG_GOZS, "Alumno Dos");
  await altaUsuario(A3, "ALUMNO", CO_B, ORG_GOZS, "Alumno Tres");
  await altaUsuario(A4, "ALUMNO", CO_B, ORG_GOZS, "Alumno Cuatro");
  await altaUsuario(A5, "ALUMNO", CO_B, ORG_GOZS, "Alumno Cinco");
  await altaUsuario(A6, "ALUMNO", CO_B, ORG_GOZS, "Alumno Seis");
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO, "Head Pirulo");
  await altaUsuario(A_P, "ALUMNO", HC_P, ORG_PIRULO, "Alumno Pirulo");
  await db.query(`UPDATE public.perfiles SET profesor_apoyo_id = $1 WHERE id = $2`, [CO_A, A4]);
  await db.query(`UPDATE public.perfiles SET tambien_entrena = true WHERE id = $1`, [HC_G]);

  await db.exec(`
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'Pase GOZS 266', NULL, 2, 1, ${MONTO_A1}, '${ORG_GOZS}'),
      ('${MEM_P}', 'Pase PIRULO 266', NULL, 2, 1, 41300, '${ORG_PIRULO}');
    UPDATE public.organizacion_miembros SET ve_finanzas = false WHERE rol = 'COACH';
  `);
  await como(HC_G, `SELECT public.fijar_ve_finanzas_coach($1, true)`, [CO_A]);

  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES
      ('${EJ_1}', 'Sentadilla 266', '${CO_A}', '${ORG_GOZS}'),
      ('${EJ_2}', 'Remo 266', '${CO_A}', '${ORG_GOZS}'),
      ('${EJ_LIBRE}', 'Plancha 266', '${CO_A}', '${ORG_GOZS}'),
      ('${EJ_P}', 'Press Pirulo 266', '${HC_P}', '${ORG_PIRULO}');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
      ('${PLAN_A1}', '${CO_A}', '${A1}', 'Fuerza 266', 'ACTIVO', 'DE_ALUMNO'),
      ('${PLAN_AP}', '${HC_P}', '${A_P}', 'Plan Pirulo 266', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES
      ('${DIA_A1}', '${PLAN_A1}', 'Día 1', 1, '${ORG_GOZS}'),
      ('${DIA_AP}', '${PLAN_AP}', 'Día 1', 1, '${ORG_PIRULO}');
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
      ('${DIA_A1}', '${EJ_1}', 1, 3, '8', '${ORG_GOZS}'),
      ('${DIA_A1}', '${EJ_2}', 2, 2, '10', '${ORG_GOZS}'),
      ('${DIA_AP}', '${EJ_P}', 1, 3, '8', '${ORG_PIRULO}');
    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, organizacion_id) VALUES
      ('${CLASE_G}', 'FUNCIONAL', now() - interval '1 hour', 60, 10, '${ORG_GOZS}');

    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, created_at, updated_at, finalizada_at, duracion_minutos, cierre_automatico, clase_id) VALUES
      ('${S_A1}', '${A1}', '${DIA_A1}', 'EN_CURSO', now() - interval '40 minutes', now() - interval '40 minutes', NULL, NULL, false, NULL),
      ('${S_A2}', '${A2}', NULL, 'EN_CURSO', now() - interval '20 minutes', now() - interval '20 minutes', NULL, NULL, false, NULL),
      ('${S_A3}', '${A3}', NULL, 'EN_CURSO', now() - interval '10 minutes', now() - interval '10 minutes', NULL, NULL, false, NULL),
      ('${S_A4_FIN}', '${A4}', NULL, 'COMPLETADA', now() - interval '2 hours', now() - interval '1 hour', now() - interval '1 hour', 58, false, NULL),
      ('${S_A5_VIEJA}', '${A5}', NULL, 'EN_CURSO', now() - interval '5 hours', now() - interval '4 hours', NULL, NULL, false, NULL),
      ('${S_A6_ANTIGUA}', '${A6}', NULL, 'COMPLETADA', now() - interval '31 hours', now() - interval '30 hours', now() - interval '30 hours', 45, false, NULL),
      ('${S_A6_AUTO}', '${A6}', NULL, 'COMPLETADA', now() - interval '6 hours', now() - interval '2 hours', now() - interval '2 hours', NULL, true, NULL),
      ('${S_HC}', '${HC_G}', NULL, 'EN_CURSO', now() - interval '15 minutes', now() - interval '15 minutes', NULL, NULL, false, NULL),
      ('${S_AP}', '${A_P}', '${DIA_AP}', 'EN_CURSO', now() - interval '25 minutes', now() - interval '25 minutes', NULL, NULL, false, NULL),
      ('${S_AP_FIN}', '${A_P}', NULL, 'COMPLETADA', now() - interval '3 hours', now() - interval '1 hour', now() - interval '1 hour', 50, false, NULL),
      -- Marca presencial de una clase (la carga el coach): no es una sesión del alumno.
      ('${S_A1_CLASE}', '${A1}', NULL, 'COMPLETADA', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour', NULL, false, '${CLASE_G}');

    -- A1: dos de tres series del primer ejercicio y una serie de un ejercicio que el día no pedía.
    INSERT INTO public.registro_series (sesion_id, alumno_id, organizacion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, notas, pain_notes, video_url, updated_at) VALUES
      ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_1}', 1, 80, 8, 7, true, '${NOTA_SERIE}', NULL, 'video-266', now() - interval '30 minutes'),
      ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_1}', 2, 82.5, 8, 8, true, NULL, '${NOTA_DOLOR}', NULL, now() - interval '25 minutes'),
      ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_1}', 3, 0, 0, NULL, false, NULL, NULL, NULL, now() - interval '25 minutes'),
      ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_LIBRE}', 1, 0, 30, NULL, true, NULL, NULL, NULL, now() - interval '5 minutes'),
      ('${S_AP}', '${A_P}', '${ORG_PIRULO}', '${EJ_P}', 1, 40, 8, 7, true, NULL, NULL, NULL, now() - interval '5 minutes');

    INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at, revocado_at) VALUES
      ('${A2}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A3}', 'v1', true, false, now() - interval '30 days', NULL),
      ('${A_P}', 'v1', true, true, now() - interval '30 days', NULL);
    INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, eva, estado, es_sintoma_alarma, sintomas_alarma, notas_alumno) VALUES
      ('${A2}', '${EJ_1}', 'RODILLA', 5, 'PENDIENTE', false, '{}', '${NOTA_DOLOR}'),
      ('${A3}', '${EJ_1}', 'RODILLA', 9, 'PENDIENTE', false, '{}', NULL);

    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado) VALUES
      ('${CONTR_A1}', '${A1}', 'PRESENCIAL', 5, CURRENT_DATE - 25, CURRENT_DATE + 5, 'VIGENTE', '${MEM_G}', ${MONTO_A1}),
      ('${CONTR_AP}', '${A_P}', 'PRESENCIAL', 5, CURRENT_DATE - 25, CURRENT_DATE + 5, 'VIGENTE', '${MEM_P}', 41300);
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${COBRO_A1}', '${CONTR_A1}', '${A1}', date_trunc('month', CURRENT_DATE)::date, ${MONTO_A1}, CURRENT_DATE + 5),
      ('${COBRO_AP}', '${CONTR_AP}', '${A_P}', date_trunc('month', CURRENT_DATE)::date, 41300, CURRENT_DATE + 5);
    INSERT INTO public.pagos (id, contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, comprobante_path, informado_por, informado_at, nota) VALUES
      ('${PAGO_A1}', '${CONTR_A1}', '${A1}', '${COBRO_A1}', ${MONTO_A1}, 'TRANSFERENCIA', 'PENDIENTE', 'inf-266-a1', '${A1}/comp-266.jpg', '${A1}', now() - interval '5 minutes', '${NOTA_PAGO}'),
      ('${PAGO_AP}', '${CONTR_AP}', '${A_P}', '${COBRO_AP}', 41300, 'TRANSFERENCIA', 'PENDIENTE', 'inf-266-ap', '${A_P}/comp-266.jpg', '${A_P}', now() - interval '5 minutes', NULL);
  `);
}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe("Inicio en vivo · forma de lo nuevo", () => {
  it("las funciones son INVOKER, con search_path vacío y sin permiso para anon ni PUBLIC", async () => {
    const r = await db.query<{ n: string; definer: boolean; config: string[] | null; anon: boolean; aut: boolean }>(`
      SELECT n.nspname || '.' || p.proname AS n, p.prosecdef AS definer, p.proconfig AS config,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS aut
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE (n.nspname = 'public' AND p.proname IN ('sesion_en_vivo_series', 'descartar_actividad', 'sync_studio'))
         OR (n.nspname = 'private' AND p.proname IN ('en_vivo_ejercicios', 'studio_bloque_entrenando_ahora', 'studio_bloque_actividad'))
      ORDER BY 1`);
    expect(r.rows.map((f) => f.n)).toEqual([
      "private.en_vivo_ejercicios", "private.studio_bloque_actividad", "private.studio_bloque_entrenando_ahora",
      "public.descartar_actividad", "public.sesion_en_vivo_series", "public.sync_studio",
    ]);
    for (const f of r.rows) {
      expect(f.definer, f.n).toBe(false);
      expect(f.config, f.n).toContain('search_path=""');
      expect(f.anon, f.n).toBe(false);
      expect(f.aut, f.n).toBe(true);
    }
  });

  it("ninguna función nueva nombra el schema auth (GOZS-1826)", async () => {
    const r = await db.query<{ proname: string }>(`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname IN ('sesion_en_vivo_series', 'descartar_actividad', 'sync_studio', 'en_vivo_ejercicios',
                          'studio_bloque_entrenando_ahora', 'studio_bloque_actividad')
        AND n.nspname IN ('public', 'private') AND p.prosrc ~ '\\mauth\\.'`);
    expect(r.rows).toEqual([]);
  });

  it("actividad_descartes: RLS activa, fila propia, aislamiento por organización y sin UPDATE ni DELETE para la app", async () => {
    const t = await db.query<{ rls: boolean }>(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.actividad_descartes'::regclass`);
    expect(t.rows[0]!.rls).toBe(true);
    const p = await db.query<{ policyname: string; permissive: string; cmd: string }>(
      `SELECT policyname, permissive, cmd FROM pg_policies WHERE tablename = 'actividad_descartes' AND 'authenticated' = ANY (roles) ORDER BY 1`);
    expect(p.rows).toEqual([
      { policyname: "actividad_descartes_aislamiento_org", permissive: "RESTRICTIVE", cmd: "ALL" },
      { policyname: "actividad_descartes_insert", permissive: "PERMISSIVE", cmd: "INSERT" },
      { policyname: "actividad_descartes_select", permissive: "PERMISSIVE", cmd: "SELECT" },
    ]);
    const g = await db.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.role_table_grants
       WHERE table_name = 'actividad_descartes' AND grantee IN ('authenticated', 'anon', 'PUBLIC') ORDER BY 1`);
    expect(g.rows.map((x) => x.privilege_type)).toEqual(["INSERT", "SELECT"]);
  });
});

describe("Inicio en vivo · bloques dentro de sync_studio", () => {
  it("quien no pide las claves no recibe ni versiones ni bloques nuevos (contrato de siempre)", async () => {
    const r = await sync(HC_G, null);
    expect(r.versiones).not.toHaveProperty("entrenando_ahora");
    expect(r.versiones).not.toHaveProperty("actividad");
    expect(r.bloques).not.toHaveProperty("entrenando_ahora");
    expect(r.bloques).not.toHaveProperty("actividad");
  });

  it("con las claves, los dos bloques llegan en el mismo viaje con su versión; repetir responde sin cambios", async () => {
    const primera = await sync(HC_G);
    expect(primera.versiones.entrenando_ahora).toMatch(/^[0-9a-f]{32}$/);
    expect(primera.versiones.actividad).toMatch(/^[0-9a-f]{32}$/);
    expect(primera.bloques.entrenando_ahora).toBeDefined();
    expect(primera.bloques.actividad).toBeDefined();
    const repetida = await sync(HC_G, primera.versiones);
    expect(repetida.sin_cambios).toBe(true);
    expect(repetida.bloques).toEqual({});
  });

  it("un alumno no recibe nada: ni clave, ni bloque, ni versión", async () => {
    const r = await sync(A1);
    expect(r.versiones).not.toHaveProperty("entrenando_ahora");
    expect(r.versiones).not.toHaveProperty("actividad");
    expect(r.bloques).not.toHaveProperty("entrenando_ahora");
    expect(r.bloques).not.toHaveProperty("actividad");
  });

  it("llega una serie nueva: cambia solo la versión de entrenando_ahora y viaja solo ese bloque", async () => {
    const antes = await sync(HC_G);
    await db.query(
      `INSERT INTO public.registro_series (sesion_id, alumno_id, organizacion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
       VALUES ($1, $2, $3, $4, 1, 30, 10, true)`,
      [S_A3, A3, ORG_GOZS, EJ_2],
    );
    const despues = await sync(HC_G, antes.versiones);
    expect(despues.versiones.entrenando_ahora).not.toBe(antes.versiones.entrenando_ahora);
    expect(despues.versiones.actividad).toBe(antes.versiones.actividad);
    expect(Object.keys(despues.bloques)).toEqual(["entrenando_ahora"]);
    await db.query(`DELETE FROM public.registro_series WHERE sesion_id = $1`, [S_A3]);
  });
});

describe("Inicio en vivo · «Entrenando ahora» por rol", () => {
  it("head coach: toda su organización, una sesión por alumno, sin la propia, sin la vencida (3 h) y sin PIRULO", async () => {
    const b = await vivo(HC_G);
    expect(alumnosDe(b)).toEqual([A1, A2, A3]);
    expect(b.total).toBe(3);
    // Orden por nombre: la lista no salta cuando llega un dato.
    expect(b.sesiones.map((s) => s.alumno_nombre)).toEqual(["Alumno Dos", "Alumno Tres", "Alumno Uno"]);
  });

  it("el otro head coach de la organización ve lo mismo, y además la sesión del head coach que entrena", async () => {
    expect(alumnosDe(await vivo(HC2_G))).toEqual([HC_G, A1, A2, A3].sort());
  });

  it("coach: solo sus asignados (titular o apoyo)", async () => {
    expect(alumnosDe(await vivo(CO_A))).toEqual([A1, A2]);
    expect(alumnosDe(await vivo(CO_B))).toEqual([A3]);
  });

  it("otra organización: el head coach de PIRULO ve solo lo suyo", async () => {
    expect(alumnosDe(await vivo(HC_P))).toEqual([A_P]);
  });

  it("resumen por sesión: ejercicios hechos, ejercicio en curso y último dato; el día libre va sin total", async () => {
    const b = await vivo(HC_G);
    const a1 = b.sesiones.find((s) => s.alumno_id === A1)!;
    expect(a1).toMatchObject({
      sesion_id: S_A1,
      dia_nombre: "Día 1",
      rutina_nombre: "Fuerza 266",
      ejercicios_total: 2,
      ejercicios_hechos: 0,
      series_hechas: 3,
      // El último dato fue del ejercicio fuera del día (30 reps de plancha): ese es el que está en curso.
      ejercicio_actual: "Plancha 266",
    });
    expect(Date.parse(a1.ultimo_dato_at)).toBeGreaterThan(Date.parse(a1.empezo_at));
    const a2 = b.sesiones.find((s) => s.alumno_id === A2)!;
    expect(a2).toMatchObject({ dia_nombre: null, ejercicios_total: null, ejercicios_hechos: 0, series_hechas: 0, ejercicio_actual: null });
  });

  it("el ejercicio en curso pasa al siguiente del día cuando el anterior se completa", async () => {
    await db.exec(`
      DELETE FROM public.registro_series WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_LIBRE}';
      UPDATE public.registro_series SET completada = true, peso_kg = 85, reps_hechas = 6 WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_1}' AND numero_serie = 3;
    `);
    const a1 = (await vivo(HC_G)).sesiones.find((s) => s.alumno_id === A1)!;
    expect(a1).toMatchObject({ ejercicios_total: 2, ejercicios_hechos: 1, series_hechas: 3, ejercicio_actual: "Remo 266" });
    await db.exec(`
      UPDATE public.registro_series SET completada = false, peso_kg = 0, reps_hechas = 0 WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_1}' AND numero_serie = 3;
      INSERT INTO public.registro_series (sesion_id, alumno_id, organizacion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
      VALUES ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_LIBRE}', 1, 0, 30, true);
    `);
  });

  it("dolor: solo el nivel, solo de una molestia sin atender desde que empezó la sesión y solo con datos de salud aceptados", async () => {
    const b = await vivo(HC_G);
    expect(b.sesiones.find((s) => s.alumno_id === A2)!.dolor).toBe("medio");
    expect(b.sesiones.find((s) => s.alumno_id === A3)!.dolor).toBeNull(); // EVA 9, pero no aceptó datos de salud
    expect(b.sesiones.find((s) => s.alumno_id === A1)!.dolor).toBeNull();
  });

  it("el bloque no lleva series, EVA, zona ni texto libre", async () => {
    for (const quien of [HC_G, CO_A, CO_B]) {
      const texto = JSON.stringify(await vivo(quien));
      for (const p of PROHIBIDOS) expect(texto, `${quien}: ${p}`).not.toContain(p);
      expect(texto).not.toContain("peso_kg");
      expect(texto).not.toContain("82.5");
    }
  });
});

describe("Inicio en vivo · «Actividad» por rol", () => {
  it("head coach: primero el pago que espera, después las sesiones terminadas de las últimas 24 h, la más nueva arriba", async () => {
    const b = await actividad(HC_G);
    expect(b.avisos.map((a) => a.id)).toEqual([`pago:${PAGO_A1}`, `sesion:${S_A4_FIN}`, `sesion:${S_A6_AUTO}`]);
    expect(b.avisos[0]).toMatchObject({ tipo: "pago_informado", ref_id: PAGO_A1, alumno_id: A1, alumno_nombre: "Alumno Uno", monto: MONTO_A1 });
    expect(b.avisos[1]).toMatchObject({ tipo: "sesion_terminada", alumno_id: A4, duracion_min: 58, cierre_automatico: false });
    expect(b.avisos[2]).toMatchObject({ tipo: "sesion_terminada", alumno_id: A6, duracion_min: null, cierre_automatico: true });
    // Fuera: la terminada hace 30 h, la marca presencial de la clase y todo PIRULO.
    expect(refsDe(b)).not.toContain(S_A6_ANTIGUA);
    expect(refsDe(b)).not.toContain(S_A1_CLASE);
    expect(refsDe(b)).not.toContain(S_AP_FIN);
    expect(refsDe(b)).not.toContain(PAGO_AP);
  });

  it("coach con finanzas: solo sesiones de sus asignados; el pago informado no viaja (lo lee solo el head coach) ni su monto", async () => {
    const b = await actividad(CO_A);
    expect(b.avisos.map((a) => a.id)).toEqual([`sesion:${S_A4_FIN}`]); // A4: es su apoyo
    const texto = JSON.stringify(b);
    expect(texto).not.toContain("pago_informado");
    expect(texto).not.toContain("monto");
    expect(texto).not.toContain(String(MONTO_A1));
  });

  it("coach sin finanzas: no recibe montos ni avisos de pago", async () => {
    const b = await actividad(CO_B);
    expect(b.avisos.map((a) => a.id)).toEqual([`sesion:${S_A4_FIN}`, `sesion:${S_A6_AUTO}`]);
    const texto = JSON.stringify(b);
    expect(texto).not.toContain("monto");
    expect(texto).not.toContain(String(MONTO_A1));
  });

  it("otra organización: PIRULO ve su pago y su sesión, nada de GOZS", async () => {
    const b = await actividad(HC_P);
    expect(b.avisos.map((a) => a.id)).toEqual([`pago:${PAGO_AP}`, `sesion:${S_AP_FIN}`]);
  });

  it("el bloque no lleva la nota del pago, el comprobante ni otro texto libre", async () => {
    const texto = JSON.stringify(await actividad(HC_G));
    for (const p of [...PROHIBIDOS, "comp-266", "comprobante"]) expect(texto, p).not.toContain(p);
  });
});

describe("Inicio en vivo · descartar un aviso", () => {
  it("descartar oculta el aviso solo para quien descarta y no toca el pago", async () => {
    await descartar(HC_G, "PAGO_INFORMADO", PAGO_A1);
    expect(refsDe(await actividad(HC_G))).not.toContain(PAGO_A1);
    expect(refsDe(await actividad(HC2_G))).toContain(PAGO_A1);
    const pago = await db.query<{ estado: string; informado_at: string | null }>(`SELECT estado, informado_at FROM public.pagos WHERE id = $1`, [PAGO_A1]);
    expect(pago.rows[0]!.estado).toBe("PENDIENTE");
    expect(pago.rows[0]!.informado_at).not.toBeNull();
  });

  it("es idempotente: repetirlo no falla ni duplica, y la fila queda con la persona y la organización de quien llama", async () => {
    await descartar(HC_G, "PAGO_INFORMADO", PAGO_A1);
    await descartar(HC_G, "PAGO_INFORMADO", PAGO_A1);
    const r = await db.query<{ usuario_id: string; organizacion_id: string; tipo: string }>(
      `SELECT usuario_id, organizacion_id, tipo FROM public.actividad_descartes WHERE pago_id = $1`, [PAGO_A1]);
    expect(r.rows).toEqual([{ usuario_id: HC_G, organizacion_id: ORG_GOZS, tipo: "PAGO_INFORMADO" }]);
  });

  it("un coach descarta una sesión terminada de un asignado: se le va a él, el head coach la sigue viendo y la sesión queda igual", async () => {
    await descartar(CO_B, "SESION_TERMINADA", S_A4_FIN);
    expect(refsDe(await actividad(CO_B))).toEqual([S_A6_AUTO]);
    expect(refsDe(await actividad(CO_A))).toEqual([S_A4_FIN]);
    expect(refsDe(await actividad(HC_G))).toContain(S_A4_FIN);
    const s = await db.query<{ estado: string }>(`SELECT estado FROM public.registro_sesiones WHERE id = $1`, [S_A4_FIN]);
    expect(s.rows[0]!.estado).toBe("COMPLETADA");
  });

  it("no se descarta lo que no se puede leer: sesión de un alumno ajeno, pago para un coach, otra organización", async () => {
    expect(await codigo(descartar(CO_A, "SESION_TERMINADA", S_A6_AUTO))).toBe("P0002"); // A6 no es suyo
    expect(await codigo(descartar(CO_A, "PAGO_INFORMADO", PAGO_A1))).toBe("P0002"); // con finanzas, igual no lee el pedido
    expect(await codigo(descartar(CO_B, "PAGO_INFORMADO", PAGO_A1))).toBe("P0002");
    expect(await codigo(descartar(HC_G, "SESION_TERMINADA", S_AP_FIN))).toBe("P0002");
    expect(await codigo(descartar(HC_G, "PAGO_INFORMADO", PAGO_AP))).toBe("P0002");
    expect(await codigo(descartar(HC_P, "PAGO_INFORMADO", PAGO_A1))).toBe("P0002");
  });

  it("valida la entrada: tipo fuera de la lista, id vacío, sesión en curso; el alumno y anon no entran", async () => {
    expect(await codigo(descartar(HC_G, "OTRA_COSA", S_A4_FIN))).toBe("22023");
    expect(await codigo(descartar(HC_G, null, S_A4_FIN))).toBe("22023");
    expect(await codigo(descartar(HC_G, "SESION_TERMINADA", null))).toBe("22023");
    expect(await codigo(descartar(HC_G, "SESION_TERMINADA", S_A1))).toBe("P0002"); // en curso: no es un aviso
    expect(await codigo(descartar(HC_G, "PAGO_INFORMADO", S_A4_FIN))).toBe("P0002"); // un id de sesión no es un pago
    expect(await codigo(descartar(A4, "SESION_TERMINADA", S_A4_FIN))).toBe("42501");
    expect(await codigo(descartar(null, "SESION_TERMINADA", S_A4_FIN, "anon"))).toBe("42501");
  });

  it("la tabla: cada persona lee solo sus descartes; nadie inserta a nombre de otro, ni edita ni borra", async () => {
    const mias = await como<{ usuario_id: string }>(HC_G, `SELECT usuario_id FROM public.actividad_descartes`);
    expect(new Set(mias.rows.map((r) => r.usuario_id))).toEqual(new Set([HC_G]));
    expect((await como(HC2_G, `SELECT 1 FROM public.actividad_descartes`)).rows).toEqual([]);
    expect((await como(A4, `SELECT 1 FROM public.actividad_descartes`)).rows).toEqual([]);
    expect((await como(HC_P, `SELECT 1 FROM public.actividad_descartes`)).rows).toEqual([]);

    const insertar = (quien: string, usuario: string, org: string, sesion: string) =>
      como(quien, `INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, sesion_id) VALUES ($1, $2, 'SESION_TERMINADA', $3)`, [org, usuario, sesion]);
    expect(await codigo(insertar(HC2_G, HC_G, ORG_GOZS, S_A6_AUTO))).toBe("42501"); // a nombre de otro
    expect(await codigo(insertar(CO_A, CO_A, ORG_GOZS, S_A6_AUTO))).toBe("42501"); // sesión que no puede leer
    expect(await codigo(insertar(HC_G, HC_G, ORG_PIRULO, S_A6_AUTO))).toBe("42501"); // otra organización
    expect(await codigo(insertar(HC_P, HC_P, ORG_PIRULO, S_A6_AUTO))).toBe("42501"); // sesión de otra org
    expect(await codigo(insertar(A6, A6, ORG_GOZS, S_A6_AUTO))).toBe("42501"); // el alumno, ni la suya
    expect(await codigo(como(HC_G, `UPDATE public.actividad_descartes SET created_at = now()`))).toBe("42501");
    expect(await codigo(como(HC_G, `DELETE FROM public.actividad_descartes`))).toBe("42501");
    expect(await codigo(como(null, `SELECT 1 FROM public.actividad_descartes`, [], "anon"))).toBe("42501");
  });

  it("la fila exige un solo objeto y del tipo que dice; la organización no se cambia", async () => {
    expect(await codigo(db.query(
      `INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, sesion_id, pago_id) VALUES ($1, $2, 'SESION_TERMINADA', $3, $4)`,
      [ORG_GOZS, HC2_G, S_A4_FIN, PAGO_A1]))).toBe("23514");
    expect(await codigo(db.query(
      `INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, sesion_id) VALUES ($1, $2, 'PAGO_INFORMADO', $3)`,
      [ORG_GOZS, HC2_G, S_A4_FIN]))).toBe("23514");
    const tg = await db.query<{ tgname: string }>(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.actividad_descartes'::regclass AND NOT tgisinternal`);
    expect(tg.rows.map((t) => t.tgname)).toEqual(["organizacion_id_inmutable"]);
  });

  it("un lote que llega con la misma hora (cola sin señal): está en curso el ejercicio que va más tarde en el día", async () => {
    await db.exec(`
      UPDATE public.registro_series SET completada = true, peso_kg = 85, reps_hechas = 6 WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_1}' AND numero_serie = 3;
      DELETE FROM public.registro_series WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_LIBRE}';
      INSERT INTO public.registro_series (sesion_id, alumno_id, organizacion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, updated_at)
      VALUES ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_2}', 1, 60, 10, true, (SELECT max(updated_at) FROM public.registro_series WHERE sesion_id = '${S_A1}'));
    `);
    const a1 = (await vivo(HC_G)).sesiones.find((s) => s.alumno_id === A1)!;
    expect(a1).toMatchObject({ ejercicios_hechos: 1, series_hechas: 4, ejercicio_actual: "Remo 266" });
    await db.exec(`
      DELETE FROM public.registro_series WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_2}';
      UPDATE public.registro_series SET completada = false, peso_kg = 0, reps_hechas = 0 WHERE sesion_id = '${S_A1}' AND ejercicio_id = '${EJ_1}' AND numero_serie = 3;
      INSERT INTO public.registro_series (sesion_id, alumno_id, organizacion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
      VALUES ('${S_A1}', '${A1}', '${ORG_GOZS}', '${EJ_LIBRE}', 1, 0, 30, true);
    `);
  });

  it("si el pago se resuelve, el aviso se va para todos; el descarte se borra con su pago o su sesión", async () => {
    await db.query(`UPDATE public.pagos SET estado = 'RECHAZADO', motivo_rechazo = 'monto distinto', resuelto_por = $2, resuelto_at = now() WHERE id = $1`, [PAGO_AP, HC_P]);
    expect(refsDe(await actividad(HC_P))).toEqual([S_AP_FIN]);
    await descartar(HC_P, "SESION_TERMINADA", S_AP_FIN);
    expect(refsDe(await actividad(HC_P))).toEqual([]);
    await db.query(`DELETE FROM public.registro_sesiones WHERE id = $1`, [S_AP_FIN]);
    expect((await db.query(`SELECT 1 FROM public.actividad_descartes WHERE sesion_id = $1`, [S_AP_FIN])).rows).toEqual([]);
  });
});

describe("Inicio en vivo · series bajo demanda (sesion_en_vivo_series)", () => {
  it("head coach: los ejercicios del día en orden, con sus series completadas y cuál está en curso", async () => {
    const r = await series(HC_G, S_A1);
    expect(r.sesion_id).toBe(S_A1);
    expect(r.ejercicios.map((e) => [e.nombre, e.series_previstas, e.series_hechas, e.es_actual])).toEqual([
      ["Sentadilla 266", 3, 2, false],
      ["Remo 266", 2, 0, false],
      ["Plancha 266", null, 1, true],
    ]);
    expect(r.ejercicios[0]!.series).toEqual([
      { numero: 1, peso_kg: 80, reps: 8, rpe: 7, tipo: "NORMAL" },
      { numero: 2, peso_kg: 82.5, reps: 8, rpe: 8, tipo: "NORMAL" },
    ]);
    expect(r.ejercicios[1]!.series).toEqual([]);
  });

  it("no lleva texto libre: ni notas de la serie, ni la nota de dolor, ni el video", async () => {
    const texto = JSON.stringify(await series(HC_G, S_A1));
    for (const p of PROHIBIDOS) expect(texto, p).not.toContain(p);
  });

  it("coach: entra a la sesión de un asignado y no a la de un ajeno", async () => {
    expect((await series(CO_A, S_A1)).ejercicios).toHaveLength(3);
    expect(await codigo(series(CO_B, S_A1))).toBe("P0002");
    expect(await codigo(series(CO_A, S_A3))).toBe("P0002");
  });

  it("lo que no pasa la puerta responde como lo que no existe: otra org, vencida, terminada, la propia, un id cualquiera", async () => {
    expect(await codigo(series(HC_G, S_AP))).toBe("P0002");
    expect(await codigo(series(HC_P, S_A1))).toBe("P0002");
    expect(await codigo(series(HC_G, S_A5_VIEJA))).toBe("P0002");
    expect(await codigo(series(HC_G, S_A4_FIN))).toBe("P0002");
    expect(await codigo(series(HC_G, S_HC))).toBe("P0002");
    expect(await codigo(series(HC_G, uid(999)))).toBe("P0002");
  });

  it("el alumno (ni con su propia sesión) y anon no entran", async () => {
    expect(await codigo(series(A1, S_A1))).toBe("42501");
    expect(await codigo(series(null, S_A1, "anon"))).toBe("42501");
  });
});

// Integración con la revisión de seguridad de Cobros (20261231274000, GOZS-1871): el pedido queda en la organización donde
// nació. El aviso de «Actividad» tiene que seguir al pedido, no al alumno: si el alumno pasa a otra organización
// con un pago informado sin resolver, le llega solo al head coach de la organización que lo puede confirmar.
describe("Inicio en vivo · «Actividad» y un alumno que cambia de organización con un pago informado", () => {
  const A7 = uid(17);
  const CONTR_A7 = uid(509);
  const COBRO_A7 = uid(510);
  const PAGO_A7 = uid(511);
  const MONTO_A7 = 28900;
  const avisoDe = async (quien: string) => (await actividad(quien)).avisos.find((a) => a.ref_id === PAGO_A7);

  beforeAll(async () => {
    await altaUsuario(A7, "ALUMNO", CO_B, ORG_GOZS, "Alumno Siete");
    await db.exec(`
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado) VALUES
        ('${CONTR_A7}', '${A7}', 'PRESENCIAL', 5, CURRENT_DATE - 25, CURRENT_DATE + 5, 'VIGENTE', '${MEM_G}', ${MONTO_A7});
      INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
        ('${COBRO_A7}', '${CONTR_A7}', '${A7}', date_trunc('month', CURRENT_DATE)::date, ${MONTO_A7}, CURRENT_DATE + 5);
      INSERT INTO public.pagos (id, contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, comprobante_path, informado_por, informado_at) VALUES
        ('${PAGO_A7}', '${CONTR_A7}', '${A7}', '${COBRO_A7}', ${MONTO_A7}, 'TRANSFERENCIA', 'PENDIENTE', 'inf-266-a7', '${A7}/comp-266.jpg', '${A7}', now() - interval '3 minutes');
    `);
  });

  it("antes de la mudanza: lo ve el head coach de GOZS y no el de PIRULO", async () => {
    expect(await avisoDe(HC_G)).toMatchObject({ tipo: "pago_informado", alumno_id: A7, monto: MONTO_A7 });
    expect(await avisoDe(HC_P)).toBeUndefined();
  });

  it("después de la mudanza: el pedido sigue en GOZS y el aviso le llega solo al head coach de GOZS", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
    await como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [A7, ORG_PIRULO]);
    const miembro = await db.query<{ organizacion_id: string }>(`SELECT organizacion_id FROM public.organizacion_miembros WHERE perfil_id = $1`, [A7]);
    expect(miembro.rows).toEqual([{ organizacion_id: ORG_PIRULO }]);
    const pago = await db.query<{ organizacion_id: string; estado: string }>(`SELECT organizacion_id, estado FROM public.pagos WHERE id = $1`, [PAGO_A7]);
    expect(pago.rows).toEqual([{ organizacion_id: ORG_GOZS, estado: "PENDIENTE" }]);

    // GOZS: el aviso sigue (es quien lo puede confirmar), con su monto. PIRULO: ni el aviso ni el monto.
    expect(await avisoDe(HC_G)).toMatchObject({ tipo: "pago_informado", ref_id: PAGO_A7, alumno_id: A7, monto: MONTO_A7 });
    expect(await avisoDe(HC2_G)).toMatchObject({ tipo: "pago_informado", ref_id: PAGO_A7 });
    const pirulo = JSON.stringify(await actividad(HC_P));
    expect(pirulo).not.toContain(PAGO_A7);
    expect(pirulo).not.toContain(String(MONTO_A7));
    // Los coaches de GOZS siguen sin recibir avisos de pago, y el alumno mudado tampoco recibe nada.
    for (const quien of [CO_A, CO_B]) expect(JSON.stringify(await actividad(quien))).not.toContain(PAGO_A7);
    expect((await sync(A7)).bloques.actividad).toBeUndefined();
  });

  it("descartarlo también sigue al pedido: el head coach de PIRULO no puede, el de GOZS sí y solo para él", async () => {
    expect(await codigo(descartar(HC_P, "PAGO_INFORMADO", PAGO_A7))).toBe("P0002");
    await descartar(HC_G, "PAGO_INFORMADO", PAGO_A7);
    expect(await avisoDe(HC_G)).toBeUndefined();
    expect(await avisoDe(HC2_G)).toBeDefined();
    const fila = await db.query<{ usuario_id: string; organizacion_id: string }>(`SELECT usuario_id, organizacion_id FROM public.actividad_descartes WHERE pago_id = $1`, [PAGO_A7]);
    expect(fila.rows).toEqual([{ usuario_id: HC_G, organizacion_id: ORG_GOZS }]);
  });
});
