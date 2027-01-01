import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1829 (H1b de GOZS-1828): un INSERT con organizacion_id de otra org no puede dejar la fila
// en esa org. En registro_series el trigger de org por defecto corría antes de fijar_alumno: con
// alumno_id todavía NULL conservaba la org del cliente, y la RESTRICTIVE dejaba pasar por
// alumno_id = auth.uid(). El barrido copia una fila de GOZS de cada tabla de negocio y la reinserta
// con la org PIRULO como ALUMNO, COACH y HEAD_COACH de GOZS, con y sin alumno_id (sin alumno_id es
// el caso en que un trigger posterior lo completa).

const uid = (n: number) => `18290000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3);
const A1 = uid(4); // alumno de GOZS asignado a CO_G
const HC_P = uid(6);
const A_P = uid(7);

const k = (n: number) => `18290000-0000-4000-8000-0000000f${n.toString(16).padStart(4, "0")}`;
const EJ_G = k(1);
const SES_A1 = k(2);
const MEM_G = k(3);
const CONTR_A1 = k(4);
const COBRO_A1 = k(5);
const PLAN_A1 = k(6);
const DIA_A1 = k(7);
const CONV_A1 = k(8);
const CLASE_G = k(9);
const RES_A1 = k(10);
const RES_A1_B = k(11);
const CLASE_G2 = k(12);
const EJ_G2 = k(13);
const HOR_G = k(14);
const PRECIO_G = k(15);
const BAJA_G = k(16);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
let TABLAS_NEGOCIO: string[] = [];

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string) {
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, `${id.slice(-4)}@t1829`, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
    [id, `${id.slice(-4)}@t1829`, `Persona ${id.slice(-2)}`, rol, profesor],
  );
}

type Intento = { filasEnB: number; orgFinal: string | null; error: string | null };

/**
 * INSERT de `fila` como `sub`, en una transacción que se descarta. Cuenta (como dueño de la base)
 * las filas de la org B antes y después, y la org con la que quedó la fila nueva si entró.
 */
async function intentar(sub: string, tabla: string, fila: Record<string, unknown>): Promise<Intento> {
  let res: Intento = { filasEnB: 0, orgFinal: null, error: null };
  await db.transaction(async (tx: Transaction) => {
    const contarB = async () =>
      Number((await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${tabla} WHERE organizacion_id = $1`, [ORG_PIRULO])).rows[0]!.n);
    const antes = await contarB();
    await tx.exec(`SAVEPOINT intento`);
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    const cols = Object.keys(fila);
    try {
      const r = await tx.query<{ c: string }>(
        `INSERT INTO public.${tabla} (${cols.map((c) => `"${c}"`).join(", ")})
         SELECT ${cols.map((c) => `"${c}"`).join(", ")} FROM jsonb_populate_record(NULL::public.${tabla}, $1)
         RETURNING ctid::text AS c`,
        [JSON.stringify(fila)],
      );
      await tx.exec(`RESET ROLE`);
      const org = await tx.query<{ o: string | null }>(
        `SELECT organizacion_id::text AS o FROM public.${tabla} WHERE ctid = $1::tid`, [r.rows[0]!.c],
      );
      res = { filasEnB: (await contarB()) - antes, orgFinal: org.rows[0]?.o ?? null, error: null };
    } catch (e) {
      await tx.exec(`ROLLBACK TO SAVEPOINT intento; RESET ROLE`);
      res = { filasEnB: (await contarB()) - antes, orgFinal: null, error: (e as Error).message };
    }
    await tx.rollback();
  }).catch(() => undefined); // tx.rollback() rechaza la promesa de la transacción a propósito
  return res;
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

  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1829')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(A_P, "ALUMNO", HC_P, ORG_PIRULO);

  // Una fila de GOZS (de A1 cuando la tabla tiene alumno) por tabla de negocio: es la plantilla.
  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES ('${EJ_G}', 'Propio GOZS', '${HC_G}', '${ORG_GOZS}');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
      ('${PLAN_A1}', '${CO_G}', '${A1}', 'Plan A1', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES ('${DIA_A1}', '${PLAN_A1}', 'Día 1', 1, '${ORG_GOZS}');
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
      ('${DIA_A1}', '${EJ_G}', 1, 3, '10', '${ORG_GOZS}');
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'Pase GOZS', NULL, 2, 1, 35000, '${ORG_GOZS}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES ('${CONTR_A1}', '${A1}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEM_G}', 35000);
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${COBRO_A1}', '${CONTR_A1}', '${A1}', date_trunc('month', CURRENT_DATE)::date, 35000, CURRENT_DATE + 5);
    INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key) VALUES
      ('${CONTR_A1}', '${A1}', '${COBRO_A1}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1829-a1');
    INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, volumen_total_kg) VALUES ('${SES_A1}', '${A1}', 50, 1200);
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, organizacion_id) VALUES
      ('${SES_A1}', '${EJ_G}', 1, 80, 10, true, '${ORG_GOZS}');
    INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad) VALUES ('${A1}', '${EJ_G}', 'RODILLA', 'LEVE');
    INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${CONV_A1}', '${A1}');
    INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, organizacion_id) VALUES ('${CONV_A1}', '${A1}', 'Hola coach', '${ORG_GOZS}');
    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, estado, organizacion_id) VALUES
      ('${CLASE_G}', 'BOXEO', now() - interval '2 hours', 60, 12, 'PROGRAMADA', '${ORG_GOZS}'),
      ('${CLASE_G2}', 'BOXEO', now() - interval '1 hours', 60, 12, 'PROGRAMADA', '${ORG_GOZS}');
    INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
      ('${RES_A1}', '${CLASE_G}', '${A1}', 'ANOTADO'), ('${RES_A1_B}', '${CLASE_G2}', '${A1}', 'ANOTADO');
    INSERT INTO public.sparring_box (reserva_id, rounds, sensacion, alumno_id, fecha, organizacion_id) VALUES ('${RES_A1}', 6, 4, '${A1}', now(), '${ORG_GOZS}');
    INSERT INTO public.feedback_clase (reserva_id, sensacion, organizacion_id) VALUES ('${RES_A1}', 3, '${ORG_GOZS}');
    INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, autorizado_por, organizacion_id) VALUES
      ('contrataciones', '${CONTR_A1}', 'CREACION', '${HC_G}', '${ORG_GOZS}');

    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES ('${EJ_G2}', 'Propio GOZS 2', '${HC_G}', '${ORG_GOZS}');
    INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, titulo, organizacion_id) VALUES
      ('${A1}', '${CO_G}', 'INACTIVIDAD', 'Sin entrenar', '${ORG_GOZS}');
    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, organizacion_id) VALUES ('${A1}', 'FUNCIONAL', 2, '${ORG_GOZS}');
    INSERT INTO public.alumno_cuestionario_inicial (alumno_id, organizacion_id) VALUES ('${A1}', '${ORG_GOZS}');
    INSERT INTO public.alumno_dias_entreno (alumno_id, dias, hora, organizacion_id) VALUES ('${A1}', '{1,3,5}', '19:00', '${ORG_GOZS}');
    INSERT INTO public.clases_horario (id, actividad, dia_semana, hora_inicio, duracion_minutos, organizacion_id) VALUES
      ('${HOR_G}', 'FUNCIONAL', 1, '08:00', 60, '${ORG_GOZS}');
    INSERT INTO public.clases_fijas (alumno_id, horario_id, organizacion_id) VALUES ('${A1}', '${HOR_G}', '${ORG_GOZS}');
    INSERT INTO public.clases_profesores (clase_id, profesor_id, organizacion_id) VALUES ('${CLASE_G}', '${CO_G}', '${ORG_GOZS}');
    INSERT INTO public.logros_racha (alumno_id, numero_ciclo, organizacion_id) VALUES ('${A1}', 1, '${ORG_GOZS}');
    INSERT INTO public.mensajes_predeterminados (entrenador_id, texto, organizacion_id) VALUES ('${CO_G}', 'Buen trabajo', '${ORG_GOZS}');
    INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por, organizacion_id) VALUES
      ('${PLAN_A1}', '${HC_G}', '${CO_G}', '${ORG_GOZS}');
    -- planes_precios_aplicacion: su fila la crea el trigger del precio.
    INSERT INTO public.planes_membresia_precios (id, plan_membresia_id, precio, vigente_desde, organizacion_id) VALUES
      ('${PRECIO_G}', '${MEM_G}', 40000, CURRENT_DATE + 30, '${ORG_GOZS}');
    INSERT INTO public.sustituciones_ejercicios (plan_id, ejercicio_original_id, ejercicio_sustituto_id, organizacion_id) VALUES
      ('${PLAN_A1}', '${EJ_G}', '${EJ_G2}', '${ORG_GOZS}');
    INSERT INTO public.avisos_alta_alumno (organizacion_id, destinatario_id, coach_id, alumno_id) VALUES
      ('${ORG_GOZS}', '${HC_G}', '${CO_G}', '${A1}');
    INSERT INTO public.bajas_head_coach (id, organizacion_id, afectado_id, solicitante_id) VALUES
      ('${BAJA_G}', '${ORG_GOZS}', '${CO_G}', '${HC_G}');
    INSERT INTO public.bajas_head_coach_votos (baja_id, organizacion_id, votante_id, aprueba) VALUES
      ('${BAJA_G}', '${ORG_GOZS}', '${HC_G}', true);
    INSERT INTO public.invitaciones (organizacion_id, email, rol, invitado_por) VALUES
      ('${ORG_GOZS}', 'nuevo@t1829.com', 'COACH', '${HC_G}');
    INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, sesion_id) VALUES
      ('${ORG_GOZS}', '${HC_G}', 'SESION_TERMINADA', '${SES_A1}');
    INSERT INTO public.ejercicios_destacados (organizacion_id, entrenador_id, alumno_id, ejercicio_id) VALUES
      ('${ORG_GOZS}', '${CO_G}', '${A1}', '${EJ_G}');
  `);
}, 120_000);

describe("GOZS-1829 · INSERT con organizacion_id ajeno", () => {
  it("registro_series: el alumno de GOZS que manda la org PIRULO deja la serie en la org de su sesión", async () => {
    const r = await intentar(A1, "registro_series", {
      sesion_id: SES_A1, ejercicio_id: EJ_G, numero_serie: 2, peso_kg: 85, reps_hechas: 8, completada: true,
      organizacion_id: ORG_PIRULO,
    });
    expect(r.filasEnB).toBe(0);
    if (r.error === null) expect(r.orgFinal).toBe(ORG_GOZS);
  });

  it("registro_series: tampoco con alumno_id explícito de otro alumno", async () => {
    const r = await intentar(A1, "registro_series", {
      sesion_id: SES_A1, ejercicio_id: EJ_G, numero_serie: 3, peso_kg: 85, reps_hechas: 8, completada: true,
      organizacion_id: ORG_PIRULO, alumno_id: A_P,
    });
    expect(r.filasEnB).toBe(0);
    if (r.error === null) expect(r.orgFinal).toBe(ORG_GOZS);
  });

  it("toda tabla de negocio: ALUMNO, COACH y HEAD_COACH de GOZS no dejan filas en PIRULO", async () => {
    const actores: [string, string][] = [["ALUMNO", A1], ["COACH", CO_G], ["HEAD_COACH", HC_G]];
    const fallas: string[] = [];
    const sinPlantilla: string[] = [];
    let entraronEnA = 0;
    for (const tabla of TABLAS_NEGOCIO) {
      const cols = (await db.query<{ c: string }>(
        `SELECT column_name AS c FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER'
           AND identity_generation IS DISTINCT FROM 'ALWAYS'`, [tabla],
      )).rows.map((x) => x.c);
      const tieneAlumno = cols.includes("alumno_id");
      const plantilla = (await db.query<{ f: Record<string, unknown> }>(
        `SELECT to_jsonb(t) AS f FROM public.${tabla} t WHERE t.organizacion_id = $1
         ORDER BY ${tieneAlumno ? `(t.alumno_id = '${A1}') DESC NULLS LAST` : "1"} LIMIT 1`, [ORG_GOZS],
      )).rows[0]?.f;
      if (!plantilla) {
        sinPlantilla.push(tabla);
        continue;
      }
      const base: Record<string, unknown> = {};
      for (const c of cols) if (c in plantilla) base[c] = plantilla[c];
      if (cols.includes("id")) base.id = crypto.randomUUID();
      base.organizacion_id = ORG_PIRULO;
      // Claves únicas de negocio de la plantilla: se cambian para que el intento llegue a la RLS.
      if ("idempotency_key" in base) base.idempotency_key = `idem-1829-${crypto.randomUUID()}`;
      if ("numero_serie" in base) base.numero_serie = 99;
      if ("reserva_id" in base) base.reserva_id = RES_A1_B; // sparring_box y feedback_clase: una por reserva
      const variantes = [base];
      if (tieneAlumno) {
        const sinAlumno = { ...base };
        delete sinAlumno.alumno_id;
        variantes.push(sinAlumno);
      }
      for (const [rol, sub] of actores) {
        for (const fila of variantes) {
          const r = await intentar(sub, tabla, fila);
          const caso = `${tabla} como ${rol}${"alumno_id" in fila ? "" : " sin alumno_id"}`;
          if (r.filasEnB !== 0 || (r.error === null && r.orgFinal !== ORG_GOZS)) {
            fallas.push(`${caso}: quedó en ${r.orgFinal}`);
          }
          if (r.error === null) entraronEnA++;
        }
      }
    }
    expect(fallas).toEqual([]);
    // El barrido tiene que ejercitar la RLS de verdad: alguna escritura legítima entra (en GOZS).
    expect(entraronEnA).toBeGreaterThan(0);
    expect(sinPlantilla, "tablas sin fila semilla en el barrido").toEqual([]);
  }, 180_000);
});
