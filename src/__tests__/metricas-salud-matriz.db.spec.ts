import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// Métricas · «Lesiones y molestias»: public.metricas_salud_matriz y public.metricas_salud_rutina.
// Quién ve qué (head coach: su organización; coach: sus asignados; nunca otra organización; el alumno,
// nada), consentimiento de datos de salud y ausencia de texto libre. Dos orgs, datos inventados.

const MIG = "20261231269000_metricas_salud_matriz.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const uid = (n: number) => `26700000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3); // titular de A1, A3 y A6; apoyo de A7
const CO2_G = uid(4); // titular de A2, A4 y A7; además entrena (alumno de HC_G)
const A1 = uid(11); // declaró rodilla y tobillo; dolor de rodilla sin atender (EVA 6) y uno atendido (EVA 9)
const A2 = uid(12); // sin cuestionario; dolor «OTRO» EVA 2 con síntoma de alarma, sin atender
const A3 = uid(13); // aceptó el tratamiento pero NO los datos de salud
const A4 = uid(14); // aceptó y después revocó
const A5 = uid(15); // con datos de salud y nada para mirar (dijo que no tiene lesiones)
const A6 = uid(16); // aceptó salud en v1 y la rechazó en una fila posterior (v2)
const A7 = uid(17); // cuestionario viejo (solo texto libre) y dolor lumbar atendido
const A8 = uid(18); // de baja administrativa
const A9 = uid(19); // membresía de la org en BAJA
const A10 = uid(20); // aceptó salud solo en la versión nueva del texto (v2)
const HC_P = uid(31);
const CO_P = uid(32);
const A_P = uid(33);

const EJ_RODILLA = uid(101); // el catálogo dice que cuida «Rodilla»
const EJ_LIBRE = uid(102); // sin molestias a cuidar
const EJ_HOMBRO = uid(103); // cuida «Hombro» y «Codo»
const EJ_P = uid(104);
const PLAN_A1 = uid(201);
const PLAN_A1_VIEJO = uid(202);
const PLAN_A3 = uid(203);
const PLAN_AP = uid(204);
const DIA_1 = uid(301);
const DIA_2 = uid(302);
const DIA_VIEJO = uid(303);
const DIA_A3 = uid(304);
const DIA_AP = uid(305);

// Texto libre sembrado en cada columna que NO puede viajar.
const TEXTO_CUESTIONARIO = "operada de meniscos en un sanatorio";
const TEXTO_VIEJO = "hernia de disco con alta";
const NOTA_ALUMNO = "me pincha al bajar la escalera";
const NOTA_PROFESOR = "derivar al kinesiologo";
const SINTOMA = "Irradiación/adormecimiento";
const NOTA_RUTINA = "cuidar la tecnica del gesto";
const COMENTARIO_PLAN = "plan armado tras la consulta";
const PROHIBIDOS = [TEXTO_CUESTIONARIO, TEXTO_VIEJO, NOTA_ALUMNO, NOTA_PROFESOR, SINTOMA, NOTA_RUTINA, COMENTARIO_PLAN, "meniscos", "hernia"];

interface Dolor {
  zona: string;
  eva: number;
  alarma: boolean;
  estado: string;
  fecha: string;
  reportes: number;
}
interface Fila {
  alumno_id: string;
  nombre: string;
  declaradas: string[];
  declarado_sin_zona: boolean;
  cuestionario_at: string | null;
  dolores: Dolor[];
}
interface Matriz {
  alcance: string;
  resumen: { alumnos: number; con_datos_salud: number; con_algo: number; con_dolor_activo: number; con_dolor_pendiente: number };
  filas: Fila[];
  siguiente: number | null;
}
interface Rutina {
  con_datos_salud: boolean;
  con_rutina: boolean;
  ejercicios: { plan: string; dia: string; dia_orden: number; ejercicio: string; cuidar: string[] }[];
}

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

const matriz = async (sub: string, desde: number | null = null, limite: number | null = null, version: string | null = null) =>
  (await como<{ r: Matriz }>(sub, `SELECT public.metricas_salud_matriz($1, $2, $3) AS r`, [desde, limite, version])).rows[0]!.r;

const rutina = async (sub: string, alumno: string, version: string | null = null) =>
  (await como<{ r: Rutina }>(sub, `SELECT public.metricas_salud_rutina($1, $2) AS r`, [alumno, version])).rows[0]!.r;

const idsDe = (m: Matriz) => m.filas.map((f) => f.alumno_id);

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string, nombre: string) {
  const email = `${id.slice(-4)}@t267`;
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

  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t267')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS, "Head Uno");
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS, "Coach Uno");
  await altaUsuario(CO2_G, "ENTRENADOR", null, ORG_GOZS, "Coach Dos");
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS, "Alumno Uno");
  await altaUsuario(A2, "ALUMNO", CO2_G, ORG_GOZS, "Alumno Dos");
  await altaUsuario(A3, "ALUMNO", CO_G, ORG_GOZS, "Alumno Tres");
  await altaUsuario(A4, "ALUMNO", CO2_G, ORG_GOZS, "Alumno Cuatro");
  await altaUsuario(A5, "ALUMNO", HC_G, ORG_GOZS, "Alumno Cinco");
  await altaUsuario(A6, "ALUMNO", CO_G, ORG_GOZS, "Alumno Seis");
  await altaUsuario(A7, "ALUMNO", CO2_G, ORG_GOZS, "Alumno Siete");
  await altaUsuario(A8, "ALUMNO", CO_G, ORG_GOZS, "Alumno Ocho");
  await altaUsuario(A9, "ALUMNO", CO_G, ORG_GOZS, "Alumno Nueve");
  await altaUsuario(A10, "ALUMNO", HC_G, ORG_GOZS, "Alumno Diez");
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO, "Head Pirulo");
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO, "Coach Pirulo");
  await altaUsuario(A_P, "ALUMNO", CO_P, ORG_PIRULO, "Alumno Pirulo");

  await db.query(`UPDATE public.perfiles SET profesor_apoyo_id = $1 WHERE id = $2`, [CO_G, A7]);
  // Coach Dos también entrena: para el head coach es un alumno más.
  await db.query(`UPDATE public.perfiles SET tambien_entrena = true, profesor_asignado_id = $1 WHERE id = $2`, [HC_G, CO2_G]);
  await db.query(`UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [A8]);
  await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [A9]);

  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id, cuidar_molestia) VALUES
      ('${EJ_RODILLA}', 'Sentadilla 267', '${CO_G}', '${ORG_GOZS}', ARRAY['Rodilla','Espalda baja']),
      ('${EJ_LIBRE}', 'Plancha 267', '${CO_G}', '${ORG_GOZS}', '{}'),
      ('${EJ_HOMBRO}', 'Press 267', '${CO_G}', '${ORG_GOZS}', ARRAY['Hombro','Codo']),
      ('${EJ_P}', 'Remo Pirulo 267', '${CO_P}', '${ORG_PIRULO}', ARRAY['Codo']);

    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo, comentarios) VALUES
      ('${PLAN_A1}', '${CO_G}', '${A1}', 'Fuerza 267', 'ACTIVO', 'DE_ALUMNO', '${COMENTARIO_PLAN}'),
      ('${PLAN_A1_VIEJO}', '${CO_G}', '${A1}', 'Base 267', 'INACTIVO', 'DE_ALUMNO', NULL),
      ('${PLAN_A3}', '${CO_G}', '${A3}', 'Plan Tres 267', 'ACTIVO', 'DE_ALUMNO', NULL),
      ('${PLAN_AP}', '${CO_P}', '${A_P}', 'Plan Pirulo 267', 'ACTIVO', 'DE_ALUMNO', NULL);
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES
      ('${DIA_1}', '${PLAN_A1}', 'Día 1', 1, '${ORG_GOZS}'),
      ('${DIA_2}', '${PLAN_A1}', 'Día 2', 2, '${ORG_GOZS}'),
      ('${DIA_VIEJO}', '${PLAN_A1_VIEJO}', 'Día viejo', 1, '${ORG_GOZS}'),
      ('${DIA_A3}', '${PLAN_A3}', 'Día 1', 1, '${ORG_GOZS}'),
      ('${DIA_AP}', '${PLAN_AP}', 'Día 1', 1, '${ORG_PIRULO}');
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, notas, organizacion_id) VALUES
      ('${DIA_1}', '${EJ_LIBRE}', 1, 3, '10', NULL, '${ORG_GOZS}'),
      ('${DIA_1}', '${EJ_HOMBRO}', 2, 3, '10', NULL, '${ORG_GOZS}'),
      ('${DIA_2}', '${EJ_RODILLA}', 1, 3, '10', '${NOTA_RUTINA}', '${ORG_GOZS}'),
      ('${DIA_VIEJO}', '${EJ_RODILLA}', 1, 3, '10', NULL, '${ORG_GOZS}'),
      ('${DIA_A3}', '${EJ_RODILLA}', 1, 3, '10', NULL, '${ORG_GOZS}'),
      ('${DIA_AP}', '${EJ_P}', 1, 3, '10', NULL, '${ORG_PIRULO}');

    -- Consentimientos. A3: sin salud. A4: revocado. A6: salud en v1 y después no (v2). A10: solo v2.
    INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at, revocado_at) VALUES
      ('${A1}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A2}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A3}', 'v1', true, false, now() - interval '30 days', NULL),
      ('${A4}', 'v1', true, true, now() - interval '30 days', now() - interval '2 days'),
      ('${A5}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A6}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A6}', 'v2', true, false, now() - interval '1 day', NULL),
      ('${A7}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A8}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A9}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A10}', 'v1', true, false, now() - interval '30 days', NULL),
      ('${A10}', 'v2', true, true, now() - interval '1 day', NULL),
      ('${CO2_G}', 'v1', true, true, now() - interval '30 days', NULL),
      ('${A_P}', 'v1', true, true, now() - interval '30 days', NULL);

    INSERT INTO public.alumno_cuestionario_inicial (alumno_id, tiene_lesiones, zonas_lesion, molestias_o_lesiones_previas, completado_at) VALUES
      ('${A1}', true, ARRAY['RODILLA','TOBILLO_PIE'], '${TEXTO_CUESTIONARIO}', '2026-08-12T14:00:00Z'),
      ('${A3}', true, ARRAY['HOMBRO'], 'texto de A3', now()),
      ('${A4}', true, ARRAY['CADERA'], 'texto de A4', now()),
      ('${A5}', false, '{}', NULL, now()),
      ('${A6}', true, ARRAY['CUELLO'], 'texto de A6', now()),
      ('${A7}', NULL, '{}', '${TEXTO_VIEJO}', now()),
      ('${A8}', true, ARRAY['CODO'], 'texto de A8', now()),
      ('${A9}', true, ARRAY['CODO'], 'texto de A9', now()),
      ('${A10}', true, ARRAY['MUNECA_MANO'], 'texto de A10', now()),
      ('${CO2_G}', true, ARRAY['CUELLO'], 'texto del coach', now()),
      ('${A_P}', true, ARRAY['CODO'], 'texto de Pirulo', now());

    INSERT INTO public.alumno_historial_dolor
      (alumno_id, ejercicio_id, zona_articular, eva, estado, es_sintoma_alarma, sintomas_alarma, notas_alumno, notas_profesor, fecha_reporte) VALUES
      ('${A1}', '${EJ_RODILLA}', 'RODILLA', 6, 'PENDIENTE', false, '{}', '${NOTA_ALUMNO}', NULL, '2026-12-28'),
      ('${A1}', '${EJ_RODILLA}', 'RODILLA', 9, 'ATENDIDO', false, '{}', NULL, '${NOTA_PROFESOR}', '2026-12-20'),
      ('${A1}', '${EJ_RODILLA}', 'RODILLA', 10, 'RESUELTO', false, '{}', NULL, NULL, '2026-11-01'),
      ('${A2}', '${EJ_LIBRE}', 'OTRO', 2, 'PENDIENTE', true, ARRAY['${SINTOMA}'], NULL, NULL, '2026-12-29'),
      ('${A3}', '${EJ_HOMBRO}', 'HOMBRO', 7, 'PENDIENTE', false, '{}', NULL, NULL, '2026-12-29'),
      ('${A4}', '${EJ_LIBRE}', 'CADERA', 5, 'PENDIENTE', false, '{}', NULL, NULL, '2026-12-29'),
      ('${A6}', '${EJ_LIBRE}', 'CUELLO', 5, 'PENDIENTE', false, '{}', NULL, NULL, '2026-12-29'),
      ('${A7}', '${EJ_LIBRE}', 'LUMBAR', 5, 'ATENDIDO', false, '{}', NULL, NULL, '2026-12-27'),
      ('${A7}', '${EJ_LIBRE}', 'LUMBAR', 4, 'ATENDIDO', false, '{}', NULL, NULL, '2026-12-26'),
      ('${A8}', '${EJ_LIBRE}', 'CODO', 8, 'PENDIENTE', false, '{}', NULL, NULL, '2026-12-29'),
      ('${A9}', '${EJ_LIBRE}', 'CODO', 8, 'PENDIENTE', false, '{}', NULL, NULL, '2026-12-29'),
      ('${A_P}', '${EJ_P}', 'CODO', 9, 'PENDIENTE', false, '{}', 'nota de Pirulo', NULL, '2026-12-29');
  `);
}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe("metricas_salud_matriz · quién ve qué", () => {
  it("fixture: membresías, roles y org de cada persona", async () => {
    const r = await db.query<{ perfil_id: string; organizacion_id: string; rol: string; estado: string }>(
      `SELECT perfil_id, organizacion_id, rol::text, estado FROM public.organizacion_miembros WHERE perfil_id = ANY($1::uuid[])`,
      [[HC_G, CO_G, CO2_G, A1, A9, HC_P, CO_P, A_P]],
    );
    const de = Object.fromEntries(r.rows.map((m) => [m.perfil_id, m]));
    expect(de[HC_G]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "HEAD_COACH", estado: "ACTIVO" });
    expect(de[CO_G]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "COACH", estado: "ACTIVO" });
    expect(de[CO2_G]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "COACH", estado: "ACTIVO" });
    expect(de[A1]).toMatchObject({ organizacion_id: ORG_GOZS, rol: "ALUMNO", estado: "ACTIVO" });
    expect(de[A9]).toMatchObject({ organizacion_id: ORG_GOZS, estado: "BAJA" });
    expect(de[HC_P]).toMatchObject({ organizacion_id: ORG_PIRULO, rol: "HEAD_COACH" });
    expect(de[CO_P]).toMatchObject({ organizacion_id: ORG_PIRULO, rol: "COACH" });
    expect(de[A_P]).toMatchObject({ organizacion_id: ORG_PIRULO, rol: "ALUMNO" });
  });

  it("head coach: toda su organización, ordenada por lo más urgente, con el resumen", async () => {
    const m = await matriz(HC_G);
    // Sin atender primero, de más a menos grave: A2 tiene EVA 2 pero con síntoma de alarma (siempre «alto») y
    // va antes que A1 (EVA 6, moderado). Después el dolor atendido (A7) y al final lo solo declarado, por
    // nombre (Alumno Diez, Coach Dos).
    expect(idsDe(m)).toEqual([A2, A1, A7, A10, CO2_G]);
    // Alcance: A1 a A7 y A10 (8) + Coach Dos, que también entrena. A8 (baja) y A9 (membresía en baja) no cuentan.
    expect(m.resumen).toEqual({ alumnos: 9, con_datos_salud: 6, con_algo: 5, con_dolor_activo: 3, con_dolor_pendiente: 2 });
    expect(m.alcance).toBe("ORGANIZACION");
    expect(m.siguiente).toBeNull();
  });

  it("head coach: lo declarado y el dolor de cada fila, zona por zona", async () => {
    const m = await matriz(HC_G);
    const fila = (id: string) => m.filas.find((f) => f.alumno_id === id)!;

    expect(fila(A1)).toMatchObject({ nombre: "Alumno Uno", declaradas: ["RODILLA", "TOBILLO_PIE"], declarado_sin_zona: false });
    expect(new Date(fila(A1).cuestionario_at!).toISOString()).toBe("2026-08-12T14:00:00.000Z");
    // Con un reporte sin atender en la zona, la celda es la de los sin atender: no mezcla la EVA 9 atendida
    // ni la 10 resuelta.
    expect(fila(A1).dolores).toEqual([
      { zona: "RODILLA", eva: 6, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1 },
    ]);

    // «OTRO» viaja tal cual: la columna «Otra» la resuelve la app con su tabla de equivalencias.
    expect(fila(A2)).toMatchObject({ declaradas: [], declarado_sin_zona: false, cuestionario_at: null });
    expect(fila(A2).dolores).toEqual([
      { zona: "OTRO", eva: 2, alarma: true, estado: "PENDIENTE", fecha: "2026-12-29", reportes: 1 },
    ]);

    // Cuestionario viejo: hay algo declarado sin zona. Dos reportes atendidos: la EVA más alta y la fecha más nueva.
    expect(fila(A7)).toMatchObject({ declaradas: [], declarado_sin_zona: true });
    expect(fila(A7).dolores).toEqual([
      { zona: "LUMBAR", eva: 5, alarma: false, estado: "ATENDIDO", fecha: "2026-12-27", reportes: 2 },
    ]);

    expect(fila(A10)).toMatchObject({ declaradas: ["MUNECA_MANO"], dolores: [] });
    expect(fila(CO2_G)).toMatchObject({ nombre: "Coach Dos", declaradas: ["CUELLO"], dolores: [] });
  });

  it("coach: solo sus asignados (titular o apoyo), y el resumen se calcula sobre ellos", async () => {
    const uno = await matriz(CO_G);
    // Asignados activos de Coach Uno: A1, A3, A6 (titular) y A7 (apoyo). A8 y A9 están de baja.
    expect(idsDe(uno)).toEqual([A1, A7]);
    expect(uno.alcance).toBe("ASIGNADOS");
    expect(uno.resumen).toEqual({ alumnos: 4, con_datos_salud: 2, con_algo: 2, con_dolor_activo: 2, con_dolor_pendiente: 1 });

    const dos = await matriz(CO2_G);
    // Asignados de Coach Dos: A2, A4 y A7. No se ve a sí mismo aunque también entrene.
    expect(idsDe(dos)).toEqual([A2, A7]);
    expect(dos.resumen).toEqual({ alumnos: 3, con_datos_salud: 2, con_algo: 2, con_dolor_activo: 2, con_dolor_pendiente: 1 });
    expect(JSON.stringify(dos)).not.toContain(A1);
    expect(JSON.stringify(dos)).not.toContain(CO2_G);
  });

  it("otra organización: nada de GOZS para PIRULO y nada de PIRULO para GOZS", async () => {
    const hcP = await matriz(HC_P);
    expect(idsDe(hcP)).toEqual([A_P]);
    expect(hcP.resumen).toEqual({ alumnos: 1, con_datos_salud: 1, con_algo: 1, con_dolor_activo: 1, con_dolor_pendiente: 1 });
    expect(idsDe(await matriz(CO_P))).toEqual([A_P]);

    const gozs = [A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, CO2_G];
    for (const id of gozs) expect(JSON.stringify(hcP)).not.toContain(id);
    expect(JSON.stringify(await matriz(HC_G))).not.toContain(A_P);
    expect(JSON.stringify(await matriz(CO_G))).not.toContain(A_P);
  });

  it("superadmin: ve la organización que tiene activa, nunca las dos juntas", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_PIRULO]);
    expect(idsDe(await matriz(SUPER))).toEqual([A_P]);
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
    const enGozs = await matriz(SUPER);
    expect(idsDe(enGozs)).toEqual([A2, A1, A7, A10, CO2_G]);
    expect(JSON.stringify(enGozs)).not.toContain(A_P);
  });

  it("alumno y sin sesión: 42501, ni siquiera su propia fila", async () => {
    expect(await codigoDe(matriz(A1))).toBe("42501");
    expect(await codigoDe(matriz(A_P))).toBe("42501");
    // Sin `sub` (token sin usuario).
    expect(
      await codigoDe(
        db.transaction(async (tx: Transaction) => {
          await tx.query(`SELECT set_config('request.jwt.claims', '{"role":"authenticated"}', true)`);
          await tx.query(`SET LOCAL ROLE authenticated`);
          return tx.query(`SELECT public.metricas_salud_matriz()`);
        }),
      ),
    ).toBe("42501");
    // `anon` no tiene EXECUTE.
    expect(
      await codigoDe(
        db.transaction(async (tx: Transaction) => {
          await tx.query(`SET LOCAL ROLE anon`);
          return tx.query(`SELECT public.metricas_salud_matriz()`);
        }),
      ),
    ).toBe("42501");
  });

  it("un miembro del equipo dado de baja no entra", async () => {
    await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [CO_P]);
    try {
      expect(await codigoDe(matriz(CO_P))).toBe("42501");
    } finally {
      await db.query(`UPDATE public.organizacion_miembros SET estado = 'ACTIVO', fecha_baja = NULL WHERE perfil_id = $1`, [CO_P]);
    }
    expect(idsDe(await matriz(CO_P))).toEqual([A_P]);
  });
});

describe("metricas_salud_matriz · consentimiento de datos de salud", () => {
  it("quien no aceptó, revocó o cambió de opinión no trae datos, ni para su coach ni para el head coach", async () => {
    for (const quien of [HC_G, CO_G, CO2_G]) {
      const texto = JSON.stringify(await matriz(quien));
      for (const id of [A3, A4, A6]) expect(texto).not.toContain(id);
      expect(texto).not.toMatch(/Alumno (Tres|Cuatro|Seis)/);
    }
    // Sus datos existen y la RLS los deja leer: el corte es de esta lectura, no un dato faltante.
    const directo = await como<{ n: number }>(CO_G, `SELECT count(*)::int AS n FROM public.alumno_historial_dolor WHERE alumno_id = $1`, [A3]);
    expect(directo.rows[0]!.n).toBe(1);
  });

  it("no distingue el motivo: quien no consintió solo cuenta en el total de alumnos", async () => {
    const m = await matriz(CO_G);
    expect(m.resumen.alumnos - m.resumen.con_datos_salud).toBe(2); // A3 (sin salud) y A6 (cambió de opinión)
    expect(Object.keys(m.resumen).sort()).toEqual(["alumnos", "con_algo", "con_datos_salud", "con_dolor_activo", "con_dolor_pendiente"]);
  });

  it("con datos de salud y nada para mirar: no es una fila, pero cuenta como «con datos»", async () => {
    const m = await matriz(HC_G);
    expect(idsDe(m)).not.toContain(A5);
    expect(m.resumen.con_datos_salud).toBe(6); // A1, A2, A5, A7, A10 y Coach Dos
  });

  it("revocar saca al alumno en la lectura siguiente; volver a aceptar lo devuelve", async () => {
    expect(idsDe(await matriz(CO2_G))).toContain(A2);
    await como(A2, `SELECT public.revocar_consentimiento_datos()`);
    try {
      const sin = await matriz(CO2_G);
      expect(idsDe(sin)).toEqual([A7]);
      expect(sin.resumen).toMatchObject({ alumnos: 3, con_datos_salud: 1, con_dolor_pendiente: 0 });
      expect(JSON.stringify(await matriz(HC_G))).not.toContain(A2);
    } finally {
      await como(A2, `INSERT INTO public.consentimientos_datos (version, acepta_tratamiento, acepta_datos_salud) VALUES ('v1', true, true)`);
    }
    expect(idsDe(await matriz(CO2_G))).toEqual([A2, A7]);
  });

  it("la versión del texto solo achica: cuenta la última fila no revocada y tiene que ser de esa versión", async () => {
    // Sin versión: la última fila no revocada de cada uno (A10 aceptó salud recién en v2; A6 la rechazó en v2).
    expect(idsDe(await matriz(HC_G))).toEqual([A2, A1, A7, A10, CO2_G]);
    // Texto vigente v2: solo quien lo aceptó con datos de salud.
    const v2 = await matriz(HC_G, null, null, "v2");
    expect(idsDe(v2)).toEqual([A10]);
    expect(v2.resumen).toMatchObject({ alumnos: 9, con_datos_salud: 1, con_algo: 1 });
    // Texto v1 (app vieja): A10 no entra aunque tenga datos (su última fila es v2) y A6 tampoco (rechazó después).
    const v1 = await matriz(HC_G, null, null, "v1");
    expect(idsDe(v1)).toEqual([A2, A1, A7, CO2_G]);
    // Una versión que nadie aceptó: nadie.
    const nadie = await matriz(HC_G, null, null, "v9");
    expect(nadie.filas).toEqual([]);
    expect(nadie.resumen).toMatchObject({ alumnos: 9, con_datos_salud: 0, con_algo: 0 });
  });
});

describe("metricas_salud_matriz · nunca viaja texto libre", () => {
  it("la respuesta trae solo zonas, EVA, alarma, estado y fechas", async () => {
    for (const quien of [HC_G, CO_G, CO2_G, HC_P]) {
      const m = await matriz(quien);
      const texto = JSON.stringify(m);
      for (const p of [...PROHIBIDOS, "texto de", "nota de Pirulo"]) expect(texto).not.toContain(p);
      expect(Object.keys(m).sort()).toEqual(["alcance", "filas", "resumen", "siguiente"]);
      expect(["ORGANIZACION", "ASIGNADOS"]).toContain(m.alcance);
      for (const f of m.filas) {
        expect(Object.keys(f).sort()).toEqual(["alumno_id", "cuestionario_at", "declaradas", "declarado_sin_zona", "dolores", "nombre"]);
        for (const d of f.dolores) {
          expect(Object.keys(d).sort()).toEqual(["alarma", "estado", "eva", "fecha", "reportes", "zona"]);
          expect(typeof d.alarma).toBe("boolean");
          expect(["PENDIENTE", "ATENDIDO"]).toContain(d.estado);
        }
      }
    }
  });

  it("el texto existe en la base (el spec no está leyendo vacío)", async () => {
    const q = await db.query<{ t: string }>(`SELECT molestias_o_lesiones_previas AS t FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`, [A1]);
    expect(q.rows[0]!.t).toBe(TEXTO_CUESTIONARIO);
    const d = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.alumno_historial_dolor WHERE notas_alumno = $1 OR notas_profesor = $2 OR $3 = ANY (sintomas_alarma)`,
      [NOTA_ALUMNO, NOTA_PROFESOR, SINTOMA],
    );
    expect(d.rows[0]!.n).toBe(3);
  });
});

describe("metricas_salud_matriz · páginas", () => {
  it("corta por límite, dice desde dónde seguir y las páginas no se pisan", async () => {
    const p1 = await matriz(HC_G, 0, 2);
    expect(idsDe(p1)).toEqual([A2, A1]);
    expect(p1.siguiente).toBe(2);
    expect(p1.resumen.con_algo).toBe(5);
    const p2 = await matriz(HC_G, 2, 2);
    expect(idsDe(p2)).toEqual([A7, A10]);
    expect(p2.siguiente).toBe(4);
    const p3 = await matriz(HC_G, 4, 2);
    expect(idsDe(p3)).toEqual([CO2_G]);
    expect(p3.siguiente).toBeNull();
    expect(p3.resumen).toEqual(p1.resumen);
  });

  it("acota el límite (1 a 100) y un desde negativo o pasado no rompe", async () => {
    expect((await matriz(HC_G, 0, 0)).filas).toHaveLength(1);
    expect((await matriz(HC_G, 0, -5)).filas).toHaveLength(1);
    expect((await matriz(HC_G, 0, 100000)).filas).toHaveLength(5);
    expect((await matriz(HC_G, -3, 2)).filas).toHaveLength(2);
    const pasado = await matriz(HC_G, 50, 10);
    expect(pasado.filas).toEqual([]);
    expect(pasado.siguiente).toBeNull();
  });
});

describe("metricas_salud_rutina · la fila elegida", () => {
  it("head coach y coach asignado: los ejercicios de la rutina activa que el catálogo marca para cuidar", async () => {
    for (const quien of [HC_G, CO_G]) {
      const r = await rutina(quien, A1);
      expect(r.con_datos_salud).toBe(true);
      expect(r.con_rutina).toBe(true);
      // En orden de día y de ejercicio; «Plancha» no cuida nada y la rutina inactiva no cuenta.
      expect(r.ejercicios).toEqual([
        { plan: "Fuerza 267", dia: "Día 1", dia_orden: 1, ejercicio: "Press 267", cuidar: ["Hombro", "Codo"] },
        { plan: "Fuerza 267", dia: "Día 2", dia_orden: 2, ejercicio: "Sentadilla 267", cuidar: ["Rodilla", "Espalda baja"] },
      ]);
    }
  });

  it("sin rutina activa: lo dice, sin ejercicios", async () => {
    expect(await rutina(HC_G, A2)).toEqual({ con_datos_salud: true, con_rutina: false, ejercicios: [] });
  });

  it("coach no asignado, otra organización, alumno y sin sesión: 42501", async () => {
    expect(await codigoDe(rutina(CO2_G, A1))).toBe("42501"); // coach de la misma org, no asignado
    expect(await codigoDe(rutina(HC_P, A1))).toBe("42501"); // head coach de otra org
    expect(await codigoDe(rutina(CO_P, A1))).toBe("42501");
    expect(await codigoDe(rutina(HC_G, A_P))).toBe("42501");
    expect(await codigoDe(rutina(A1, A1))).toBe("42501"); // el propio alumno
    expect(await codigoDe(rutina(A2, A1))).toBe("42501");
    expect(await codigoDe(rutina(CO_G, CO_G))).toBe("42501"); // uno mismo
    expect(await codigoDe(rutina(HC_G, uid(999)))).toBe("42501"); // un id que no existe: mismo error
    expect(
      await codigoDe(
        db.transaction(async (tx: Transaction) => {
          await tx.query(`SET LOCAL ROLE anon`);
          return tx.query(`SELECT public.metricas_salud_rutina($1)`, [A1]);
        }),
      ),
    ).toBe("42501");
  });

  it("sin consentimiento de datos de salud no arma el cruce, aunque tenga rutina", async () => {
    expect(await rutina(CO_G, A3)).toEqual({ con_datos_salud: false, con_rutina: false, ejercicios: [] });
    expect(await rutina(HC_G, A3)).toEqual({ con_datos_salud: false, con_rutina: false, ejercicios: [] });
    // Con la versión del texto: A1 aceptó v1, no v2.
    expect((await rutina(CO_G, A1, "v1")).ejercicios).toHaveLength(2);
    expect(await rutina(CO_G, A1, "v2")).toEqual({ con_datos_salud: false, con_rutina: false, ejercicios: [] });
  });

  it("tampoco trae texto libre (notas del ejercicio ni comentarios de la rutina)", async () => {
    const r = await rutina(CO_G, A1);
    const texto = JSON.stringify(r);
    for (const p of PROHIBIDOS) expect(texto).not.toContain(p);
    expect(Object.keys(r).sort()).toEqual(["con_datos_salud", "con_rutina", "ejercicios"]);
    for (const e of r.ejercicios) expect(Object.keys(e).sort()).toEqual(["cuidar", "dia", "dia_orden", "ejercicio", "plan"]);
  });
});

describe("metricas_salud_* · contrato de las funciones", () => {
  it("son SECURITY INVOKER, con search_path fijo, y solo las ejecuta quien tiene sesión", async () => {
    const r = await db.query<{ f: string; definer: boolean; config: string[] | null; anon: boolean; auth: boolean }>(`
      SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, p.proconfig AS config,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE (n.nspname = 'public' AND p.proname IN ('metricas_salud_matriz', 'metricas_salud_rutina'))
         OR (n.nspname = 'private' AND p.proname = 'con_consentimiento_salud')
      ORDER BY 1`);
    expect(r.rows.map((x) => x.f).sort()).toEqual([
      "metricas_salud_matriz(integer,integer,text)",
      "metricas_salud_rutina(uuid,text)",
      "private.con_consentimiento_salud(uuid[],text)",
    ]);
    for (const f of r.rows) {
      expect(f.definer).toBe(false);
      expect(f.config).toEqual(['search_path=""']);
      expect(f.anon).toBe(false);
      expect(f.auth).toBe(true);
    }
  });

  it("no crea tablas: la migración solo suma funciones", () => {
    expect(SQL_MIG).not.toMatch(/CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+POLICY|DROP\s+/i);
    expect(SQL_MIG).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(SQL_MIG).not.toMatch(/\bLATERAL\b/i);
  });

  it("los parámetros son opcionales (DEFAULT NULL): la app llama sin argumentos", async () => {
    const r = await como<{ r: Matriz }>(HC_G, `SELECT public.metricas_salud_matriz() AS r`);
    expect(r.rows[0]!.r.filas).toHaveLength(5);
    const s = await como<{ r: Rutina }>(HC_G, `SELECT public.metricas_salud_rutina($1) AS r`, [A1]);
    expect(s.rows[0]!.r.ejercicios).toHaveLength(2);
  });
});
