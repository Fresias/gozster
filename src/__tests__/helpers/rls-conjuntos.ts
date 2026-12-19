import * as fs from "node:fs";
import * as path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, listarMigraciones, MIGRATIONS_DIR, STUBS } from "./pglite-migrada";

/**
 * GOZS-1451 (T-30b, ADR-006): banco de aislamiento compartido por los specs de RLS por conjuntos.
 *
 * Arma la base con las migraciones previas a la del grupo, siembra un gimnasio chico con todos los
 * vínculos que importan (titular, apoyo, auxiliar del admin con y sin permiso financiero, alumno del
 * admin, plantilla compartida, profesor de clase) y toma una "foto" de lo que cada rol puede leer,
 * actualizar, borrar e insertar en cada tabla. La foto se toma con las policies viejas y con las nuevas:
 * si son iguales, la migración cambió cómo se calcula, no qué ve cada rol.
 */

const id = (n: number) => `00000000-0000-4000-8000-${(0x1451000 + n).toString(16).padStart(12, "0")}`;
const fila = (n: number) => `14510000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

export const U = {
  ADMIN: id(0xa1),
  COACH_A: id(0xc1), // titular de A y D, con permiso financiero
  COACH_B: id(0xc2), // titular de B, sin permiso financiero; dueño de la plantilla y profesor de la clase 1
  APOYO: id(0xc3), // apoyo de A, con permiso financiero; profesor de la clase 2
  AUX: id(0xc4), // auxiliar del ADMIN, con permiso financiero
  AUX_SIN: id(0xc5), // auxiliar del ADMIN, sin permiso financiero
  ALUMNO_A: id(0xe1),
  ALUMNO_B: id(0xe2),
  ALUMNO_C: id(0xe3), // alumno del ADMIN (titular)
  ALUMNO_D: id(0xe4),
} as const;

export const USUARIOS = Object.values(U);
export const ALUMNOS = [U.ALUMNO_A, U.ALUMNO_B, U.ALUMNO_C, U.ALUMNO_D];
const TITULAR: Record<string, string> = {
  [U.ALUMNO_A]: U.COACH_A,
  [U.ALUMNO_B]: U.COACH_B,
  [U.ALUMNO_C]: U.ADMIN,
  [U.ALUMNO_D]: U.COACH_A,
};

/** Ids de las filas sembradas por alumno (índice 0..3 = A..D). */
export const F = {
  contr: (i: number) => fila(0x100 + i),
  plan: (i: number) => fila(0x200 + i),
  dia: (i: number) => fila(0x300 + i),
  er: (i: number) => fila(0x400 + i),
  conv: (i: number) => fila(0x500 + i),
  reservaC1: (i: number) => fila(0x600 + i),
  reservaC2: (i: number) => fila(0x700 + i),
  PLANTILLA: fila(0x2ff),
  DIA_PLANTILLA: fila(0x3ff),
  ER_PLANTILLA: fila(0x4ff),
  CLASE_1: fila(0x801),
  CLASE_2: fila(0x802),
  EJ_1: fila(0x901),
  EJ_2: fila(0x902),
};

function seed(): string {
  const v = (xs: string[]) => xs.join(",\n    ");
  const porAlumno = (fn: (a: string, i: number) => string) => v(ALUMNOS.map(fn));
  return `
  SET session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES
    ${v(USUARIOS.map((u, i) => `('${u}', 'u${i}@t1451')`))};
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id, acceso_financiero) VALUES
    ('${U.ADMIN}', 'u0@t1451', 'Admin', 'ADMIN', NULL, NULL, false),
    ('${U.COACH_A}', 'u1@t1451', 'Coach A', 'ENTRENADOR', NULL, NULL, true),
    ('${U.COACH_B}', 'u2@t1451', 'Coach B', 'ENTRENADOR', NULL, NULL, false),
    ('${U.APOYO}', 'u3@t1451', 'Apoyo', 'ENTRENADOR', NULL, NULL, true),
    ('${U.AUX}', 'u4@t1451', 'Aux', 'ENTRENADOR', '${U.ADMIN}', NULL, true),
    ('${U.AUX_SIN}', 'u5@t1451', 'Aux sin', 'ENTRENADOR', '${U.ADMIN}', NULL, false),
    ('${U.ALUMNO_A}', 'u6@t1451', 'Alumno A', 'ALUMNO', '${U.COACH_A}', '${U.APOYO}', false),
    ('${U.ALUMNO_B}', 'u7@t1451', 'Alumno B', 'ALUMNO', '${U.COACH_B}', NULL, false),
    ('${U.ALUMNO_C}', 'u8@t1451', 'Alumno C', 'ALUMNO', '${U.ADMIN}', NULL, false),
    ('${U.ALUMNO_D}', 'u9@t1451', 'Alumno D', 'ALUMNO', '${U.COACH_A}', NULL, false);
  INSERT INTO public.ejercicios (id, nombre) VALUES ('${F.EJ_1}', 'Sentadilla 1451'), ('${F.EJ_2}', 'Press 1451');

  -- Finanzas
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado) VALUES
    ${porAlumno((a, i) => `('${F.contr(i)}', '${a}', 'PRESENCIAL', 5, CURRENT_DATE - 60, CURRENT_DATE + 300, 'VIGENTE', 30000)`)};
  INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
    ${porAlumno((a, i) => `('${F.contr(i)}', '${a}', date_trunc('month', CURRENT_DATE)::date, 30000, CURRENT_DATE + 5, 'PENDIENTE')`)};
  INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key) VALUES
    ${porAlumno((a, i) => `('${F.contr(i)}', '${a}', 30000, 'EFECTIVO', 'CONFIRMADO', 'k1451-${i}')`)};

  -- Planes: uno por alumno (de su titular) y una plantilla de COACH_B compartida con COACH_A.
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
    ${porAlumno((a, i) => `('${F.plan(i)}', '${TITULAR[a]}', '${a}', 'Plan ${i}', 'ACTIVO', 'DE_ALUMNO')`)},
    ('${F.PLANTILLA}', '${U.COACH_B}', NULL, 'Plantilla', 'BORRADOR', 'PLANTILLA');
  INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ('${F.PLANTILLA}', '${U.COACH_A}', '${U.COACH_B}');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ${porAlumno((_a, i) => `('${F.dia(i)}', '${F.plan(i)}', 'Día', 1)`)},
    ('${F.DIA_PLANTILLA}', '${F.PLANTILLA}', 'Día', 1);
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ${porAlumno((_a, i) => `('${F.er(i)}', '${F.dia(i)}', '${F.EJ_1}', 1, 3, '8-10')`)},
    ('${F.ER_PLANTILLA}', '${F.DIA_PLANTILLA}', '${F.EJ_1}', 1, 3, '8-10');
  INSERT INTO public.sustituciones_ejercicios (plan_id, ejercicio_en_rutina_id, ejercicio_original_id, ejercicio_sustituto_id, responsable_id) VALUES
    ${porAlumno((a, i) => `('${F.plan(i)}', '${F.er(i)}', '${F.EJ_1}', '${F.EJ_2}', '${TITULAR[a]}')`)},
    ('${F.plan(1)}', '${F.er(1)}', '${F.EJ_1}', '${F.EJ_2}', '${U.APOYO}');

  -- Comunicación
  INSERT INTO public.conversaciones (id, alumno_id, responsable_id) VALUES
    ${porAlumno((a, i) => `('${F.conv(i)}', '${a}', ${i === 1 ? `'${U.APOYO}'` : `'${TITULAR[a]}'`})`)};
  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES
    ${porAlumno((a, i) => `('${F.conv(i)}', '${a}', 'Hola ${i}'), ('${F.conv(i)}', '${TITULAR[a]}', 'Respuesta ${i}')`)};
  INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, titulo, severidad, estado) VALUES
    ${porAlumno((a) => `('${a}', '${TITULAR[a]}', 'DOLOR_ARTICULAR', 'Dolor', 'ALTA', 'PENDIENTE')`)},
    ('${U.ALUMNO_B}', '${U.APOYO}', 'INACTIVIDAD', 'Asignada al apoyo', 'MEDIA', 'PENDIENTE');

  -- Datos del alumno
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ${porAlumno((a) => `('${a}', 'FUNCIONAL', 2, false)`)};
  INSERT INTO public.alumno_cuestionario_inicial (alumno_id, objetivo_principal) VALUES
    ${porAlumno((a) => `('${a}', 'Fuerza')`)};
  INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad) VALUES
    ${porAlumno((a) => `('${a}', '${F.EJ_1}', 'RODILLA', 'LEVE')`)};
  INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud) VALUES
    ${porAlumno((a) => `('${a}', 'v1', true, true)`)}, ('${U.COACH_B}', 'v1', true, false);
  INSERT INTO public.errores_app (usuario_id, contexto, mensaje_humano) VALUES
    ${porAlumno((a) => `('${a}', 'sync', 'Falló')`)}, ('${U.COACH_B}', 'studio', 'Falló'), ('${U.APOYO}', 'studio', 'Falló');
  INSERT INTO public.logros_racha (alumno_id, numero_ciclo, tipo) VALUES
    ${porAlumno((a) => `('${a}', 1, 'diamante')`)};

  -- Clases: la 1 la da COACH_B, la 2 el APOYO. Todos los alumnos reservan en las dos.
  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES
    ('${F.CLASE_1}', 'FUNCIONAL', now() + interval '1 day', 60, 20),
    ('${F.CLASE_2}', 'BOXEO', now() + interval '2 day', 60, 20);
  INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ('${F.CLASE_1}', '${U.COACH_B}'), ('${F.CLASE_2}', '${U.APOYO}');
  INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
    ${porAlumno((a, i) => `('${F.reservaC1(i)}', '${F.CLASE_1}', '${a}', 'ANOTADO'), ('${F.reservaC2(i)}', '${F.CLASE_2}', '${a}', 'ANOTADO')`)};
  INSERT INTO public.feedback_clase (reserva_id, sensacion) VALUES
    ${porAlumno((_a, i) => `('${F.reservaC1(i)}', 3), ('${F.reservaC2(i)}', 2)`)};

  -- Auditoría: una fila por entidad auditada y alumno, más filas propias de usuario y de autorizante.
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, usuario_id, autorizado_por) VALUES
    ${porAlumno((_a, i) =>
      [
        `('contrataciones', '${F.contr(i)}', 'UPDATE', '${U.ADMIN}', NULL)`,
        `('conversaciones', '${F.conv(i)}', 'UPDATE', '${U.ADMIN}', NULL)`,
        `('planes_entrenamiento', '${F.plan(i)}', 'UPDATE', '${U.ADMIN}', NULL)`,
        `('dias_rutina', '${F.dia(i)}', 'UPDATE', '${U.ADMIN}', NULL)`,
        `('ejercicios_en_rutina', '${F.er(i)}', 'UPDATE', '${U.ADMIN}', NULL)`,
      ].join(", "),
    )},
    ('planes_entrenamiento', '${F.PLANTILLA}', 'UPDATE', '${U.ADMIN}', NULL),
    ('perfiles', '${U.ALUMNO_B}', 'UPDATE', '${U.COACH_B}', NULL),
    ('perfiles', '${U.ALUMNO_B}', 'UPDATE', '${U.ADMIN}', '${U.APOYO}');
  SET session_replication_role = origin;
`;
}

/**
 * OPT-16 (GOZS-1647): dos alumnos extra, sembrados solo por los specs que los piden (`semillaExtra`),
 * para no mover las anclas de los demás. `ALUMNO_PROF` es un ALUMNO listado en `clases_profesores`
 * de la clase 2 (ve sus reservas, no sus feedbacks ajenos); `ALUMNO_VENCIDA` tiene la contratación vencida.
 */
export const U_EXTRA = {
  ALUMNO_PROF: id(0xe5),
  ALUMNO_VENCIDA: id(0xe6),
} as const;

export const SEMILLA_CLASES_PROFESOR = `
  SET session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES ('${U_EXTRA.ALUMNO_PROF}', 'prof@t1647'), ('${U_EXTRA.ALUMNO_VENCIDA}', 'venc@t1647');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id, acceso_financiero) VALUES
    ('${U_EXTRA.ALUMNO_PROF}', 'prof@t1647', 'Alumno profesor', 'ALUMNO', '${U.COACH_B}', NULL, false),
    ('${U_EXTRA.ALUMNO_VENCIDA}', 'venc@t1647', 'Alumno vencida', 'ALUMNO', '${U.COACH_A}', NULL, false);
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado) VALUES
    ('${fila(0x1f0)}', '${U_EXTRA.ALUMNO_VENCIDA}', 'PRESENCIAL', 5, CURRENT_DATE - 90, CURRENT_DATE - 10, 'VENCIDA', 30000);
  INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ('${F.CLASE_2}', '${U_EXTRA.ALUMNO_PROF}');
  INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
    ('${fila(0x6f0)}', '${F.CLASE_1}', '${U_EXTRA.ALUMNO_PROF}', 'ANOTADO'),
    ('${fila(0x6f1)}', '${F.CLASE_1}', '${U_EXTRA.ALUMNO_VENCIDA}', 'ANOTADO'),
    ('${fila(0x7f1)}', '${F.CLASE_2}', '${U_EXTRA.ALUMNO_VENCIDA}', 'ANOTADO');
  INSERT INTO public.feedback_clase (reserva_id, sensacion) VALUES ('${fila(0x6f0)}', 4), ('${fila(0x7f1)}', 1);
  SET session_replication_role = origin;
`;

/** Inserciones de prueba por tabla: una por alumno (`{X}` = alumno, `{I}` = índice, `{UID}` = quien inserta). */
export const INSERCIONES: Record<string, string[]> = {
  cobros: [
    `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
     VALUES ('{CONTR}', '{X}', (date_trunc('month', CURRENT_DATE) + interval '1 month')::date, 30000, CURRENT_DATE + 35, 'PENDIENTE')`,
  ],
  contrataciones: [
    `INSERT INTO public.contrataciones (alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado)
     VALUES ('{X}', 'ASESORIA_ONLINE', 10, CURRENT_DATE, CURRENT_DATE + 30, 'VIGENTE', 1000)`,
  ],
  planes_entrenamiento: [
    `INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado, tipo) VALUES ('{UID}', '{X}', 'Nuevo', 'BORRADOR', 'DE_ALUMNO')`,
    `INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado, tipo) VALUES ('{TITULAR}', '{X}', 'Nuevo', 'BORRADOR', 'DE_ALUMNO')`,
  ],
  dias_rutina: [`INSERT INTO public.dias_rutina (plan_id, nombre, orden) VALUES ('{PLAN}', 'Día 2', 2)`],
  ejercicios_en_rutina: [
    `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES ('{DIA}', '${F.EJ_2}', 2, 3, '10')`,
  ],
  sustituciones_ejercicios: [
    `INSERT INTO public.sustituciones_ejercicios (plan_id, ejercicio_en_rutina_id, ejercicio_original_id, ejercicio_sustituto_id, responsable_id)
     VALUES ('{PLAN}', '{ER}', '${F.EJ_1}', '${F.EJ_2}', '{UID}')`,
  ],
  conversaciones: [
    // Cada alumno ya tiene su conversación (único por alumno): la policy decide antes que el índice único.
    `INSERT INTO public.conversaciones (alumno_id, responsable_id) VALUES ('{X}', '{UID}')`,
  ],
  mensajes: [`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ('{CONV}', '{UID}', 'Nuevo')`],
  alertas_entrenador: [
    `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, titulo, severidad, estado) VALUES ('{X}', '{TITULAR}', 'INACTIVIDAD', 'Nueva', 'MEDIA', 'PENDIENTE')`,
    `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, titulo, severidad, estado) VALUES ('{X}', '{TITULAR}', 'INACTIVIDAD', 'Nueva', 'ALTA', 'PENDIENTE')`,
  ],
  alumno_actividades: [
    `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES ('{X}', 'BOXEO', 1, false)`,
  ],
  alumno_historial_dolor: [
    `INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad) VALUES ('{X}', '${F.EJ_2}', 'HOMBRO', 'LEVE')`,
  ],
};

export type Foto = Record<string, Record<string, number | string>>;

export async function crearDbPrevia(migracion: string): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(STUBS);
  for (const archivo of listarMigraciones().filter((f) => f < migracion)) {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
  }
  await db.exec(seed());
  return db;
}

export function sqlMigracion(migracion: string): string | null {
  const ruta = path.join(MIGRATIONS_DIR, migracion);
  return fs.existsSync(ruta) ? fs.readFileSync(ruta, "utf-8") : null;
}

/** Corre `fn` como `authenticated` con los claims de `uid`, dentro de una transacción que se revierte. */
export async function como<T>(db: PGlite, uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec("BEGIN");
  try {
    await db.exec(
      `SELECT set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true); SET LOCAL ROLE authenticated;`,
    );
    return await fn();
  } finally {
    await db.exec("ROLLBACK");
  }
}

/** Corre `sql` en un savepoint y devuelve filas afectadas, o el código de error de Postgres. */
async function intentar(db: PGlite, sql: string): Promise<number | string> {
  await db.exec("SAVEPOINT intento");
  try {
    const r = await db.query(sql);
    return /^\s*SELECT/i.test(sql) ? r.rows.length : (r.affectedRows ?? 0);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (!code) throw e;
    return code;
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT intento");
  }
}

function completar(plantilla: string, uid: string, i: number): string {
  const a = ALUMNOS[i]!;
  return plantilla
    .replaceAll("{X}", a)
    .replaceAll("{UID}", uid)
    .replaceAll("{TITULAR}", TITULAR[a]!)
    .replaceAll("{CONTR}", F.contr(i))
    .replaceAll("{PLAN}", F.plan(i))
    .replaceAll("{DIA}", F.dia(i))
    .replaceAll("{ER}", F.er(i))
    .replaceAll("{CONV}", F.conv(i));
}

/**
 * Para cada usuario y tabla: cuántas filas lee (`select`), cuántas puede actualizar sin cambiarlas
 * (`update`, pasa USING y WITH CHECK) y borrar (`delete`), y el resultado de cada inserción de prueba
 * (`insert:<n>:<alumno>`: 1 o el código de error). Todo se revierte.
 */
export async function foto(db: PGlite, tablas: string[], usuarios: readonly string[] = USUARIOS): Promise<Foto> {
  const res: Foto = {};
  for (const uid of usuarios) {
    res[uid] = await como(db, uid, async () => {
      const r: Record<string, number | string> = {};
      for (const t of tablas) {
        r[`${t}:select`] = await intentar(db, `SELECT * FROM public.${t}`);
        r[`${t}:update`] = await intentar(db, `UPDATE public.${t} SET id = id`);
        r[`${t}:delete`] = await intentar(db, `DELETE FROM public.${t}`);
        for (const [n, plantilla] of (INSERCIONES[t] ?? []).entries()) {
          for (let i = 0; i < ALUMNOS.length; i++) {
            r[`${t}:insert:${n}:${"ABCD"[i]}`] = await intentar(db, completar(plantilla, uid, i));
          }
        }
      }
      return r;
    });
  }
  return res;
}

export interface Politica {
  tablename: string;
  policyname: string;
  cmd: string;
  roles: string;
  qual: string | null;
  with_check: string | null;
}

export async function leerPoliticas(db: PGlite): Promise<Politica[]> {
  await db.exec("SET search_path = ''");
  const res = await db.query<Politica>(`
    SELECT tablename, policyname, cmd, roles::text AS roles, qual, with_check FROM pg_policies
    WHERE schemaname = 'public' ORDER BY tablename, policyname`);
  await db.exec("RESET search_path");
  return res.rows;
}

/** Policies cuyo predicado cambió entre dos lecturas (mismo orden y mismos nombres). */
export function politicasCambiadas(antes: Politica[], despues: Politica[]): string[] {
  return despues
    .filter((d, i) => d.qual !== antes[i]!.qual || d.with_check !== antes[i]!.with_check)
    .map((p) => `${p.tablename}.${p.policyname}`)
    .sort();
}

/** Helpers que dependen de la fila: los que T-30 reemplaza por conjuntos. */
export const HELPER_POR_FILA = /\bes_entrenador_de\(|\bes_entrenador_financiero_de\(/;

export async function plan(db: PGlite, uid: string, sql: string): Promise<string> {
  return como(db, uid, async () =>
    (await db.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${sql}`)).rows.map((r) => r["QUERY PLAN"]).join("\n"),
  );
}

export interface SuiteConjuntos {
  migracion: string;
  /** Tablas cuya foto de aislamiento tiene que quedar idéntica. */
  tablas: string[];
  /** `tabla.policy` que la migración reescribe (y solo esas). */
  politicas: string[];
  /** Consultas del entrenador cuyo plan tiene que resolver el conjunto una vez (hashed SubPlan). */
  consultasPlan: string[];
  /** Valores de la foto previa que anclan la comparación (para que "igual que antes" no pase con todo en 0). */
  anclas: Array<[usuario: string, clave: string, valor: number | string]>;
  /** SQL que se siembra antes de la foto previa (p. ej. `SEMILLA_CLASES_PROFESOR`). */
  semillaExtra?: string;
  /** Usuarios que se suman a la foto, sembrados por `semillaExtra`. */
  usuariosExtra?: string[];
}

/**
 * Define los tests comunes a cada migración de T-30b: existe y es idempotente, la foto de aislamiento
 * es idéntica, solo cambian las policies del grupo y ninguna conserva un helper por fila, y el plan
 * del entrenador usa el conjunto (hashed SubPlan) en lugar del helper.
 */
export function definirSuiteConjuntos(
  s: SuiteConjuntos,
  api: { describe: typeof import("vitest").describe; it: typeof import("vitest").it; expect: typeof import("vitest").expect; beforeAll: typeof import("vitest").beforeAll; afterAll: typeof import("vitest").afterAll },
  extra?: (ctx: { db: () => PGlite }) => void,
): void {
  const { describe, it, expect, beforeAll, afterAll } = api;
  let db: PGlite;
  let fotoAntes: Foto;
  let politicasAntes: Politica[];
  const usuarios = [...USUARIOS, ...(s.usuariosExtra ?? [])];

  describe(s.migracion, () => {
    beforeAll(async () => {
      db = await crearDbPrevia(s.migracion);
      if (s.semillaExtra) await db.exec(s.semillaExtra);
      fotoAntes = await foto(db, s.tablas, usuarios);
      politicasAntes = await leerPoliticas(db);
      const sql = sqlMigracion(s.migracion);
      if (sql) {
        await aplicarMigracion(db, sql);
        // Idempotente: reaplicarla no falla.
        await aplicarMigracion(db, sql);
      }
    }, 240_000);

    afterAll(async () => {
      await db?.close();
    });

    it("GIVEN la migración WHEN se busca THEN existe", () => {
      expect(sqlMigracion(s.migracion)).not.toBeNull();
    });

    it("GIVEN cada rol WHEN lee, actualiza, borra e inserta THEN el resultado es idéntico al de las policies viejas", async () => {
      for (const [u, clave, valor] of s.anclas) expect({ u, clave, v: fotoAntes[u]![clave] }).toEqual({ u, clave, v: valor });
      const despues = await foto(db, s.tablas, usuarios);
      for (const u of usuarios) expect({ u, f: despues[u] }).toEqual({ u, f: fotoAntes[u] });
    });

    it("GIVEN la migración WHEN se comparan las policies THEN solo cambian las del grupo y ninguna usa un helper por fila", async () => {
      const despues = await leerPoliticas(db);
      expect(despues.map((p) => `${p.tablename}.${p.policyname}.${p.cmd}.${p.roles}`)).toEqual(
        politicasAntes.map((p) => `${p.tablename}.${p.policyname}.${p.cmd}.${p.roles}`),
      );
      expect(politicasCambiadas(politicasAntes, despues)).toEqual([...s.politicas].sort());
      const conHelper = despues
        .filter((p) => s.tablas.includes(p.tablename))
        .filter((p) => HELPER_POR_FILA.test(`${p.qual ?? ""} ${p.with_check ?? ""}`))
        .map((p) => `${p.tablename}.${p.policyname}`);
      expect(conHelper).toEqual([]);
    });

    it("GIVEN un entrenador WHEN consulta THEN el plan resuelve el conjunto con hashed SubPlan, sin helper por fila", async () => {
      for (const sql of s.consultasPlan) {
        const p = await plan(db, U.COACH_A, sql);
        expect(p, sql).toMatch(/hashed SubPlan/);
        expect(p, sql).not.toMatch(HELPER_POR_FILA);
      }
    });

    extra?.({ db: () => db });
  });
}
