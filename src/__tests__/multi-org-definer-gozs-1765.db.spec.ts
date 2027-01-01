import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1765 · lote 2: funciones SECURITY DEFINER sin BYPASSRLS (dueño org_definer, ADR-008 §2.4,
// decisión de Gabriel 2026-12-28). Un test de dos orgs por función de la superficie RPC, por familia.
//
// Invariancia: el head coach de PIRULO llama cada función con ids de GOZS. Después, en la misma
// transacción, se borran todos los datos de GOZS y la vuelve a llamar. Si la salida cambia, la
// función dependía de datos de GOZS (filas, ids o agregados como los KPIs). Además, la primera
// llamada no puede modificar ningún dato de GOZS. Control positivo: con el head coach de GOZS, las
// funciones prioritarias sí cambian al borrar GOZS (el método detecta dependencia).

const uid = (n: number) => `17651000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3);
const A1 = uid(4);
const A2 = uid(5);
const HC_P = uid(6);
const CO_P = uid(8);
const A_P = uid(7);
const EJ_GOZS = uid(0x101);
const EJ_PIRULO = uid(0x102);
const EJ_GLOBAL = uid(0x103);
const PLAN_A1 = uid(0x201);
const PLAN_AP = uid(0x202);
const DIA_A1 = uid(0x211);
const DIA_AP = uid(0x212);
const EER_A1 = uid(0x221);
const EER_AP = uid(0x222);
const MEM_G = uid(0x301);
const MEM_P = uid(0x302);
const CONTR_A1 = uid(0x311);
const CONTR_AP = uid(0x312);
const COBRO_A1 = uid(0x321);
const COBRO_AP = uid(0x322);
// Pago informado por el alumno de GOZS, por confirmar (migración 20261231274000).
const PAGO_INF_A1 = uid(0x331);
const SES_A1 = uid(0x401);
const SES_AP = uid(0x402);
const DOLOR_A1 = uid(0x411);
const CONV_A1 = uid(0x501);
const CONV_AP = uid(0x502);
const CLASE_G = uid(0x601);
const CLASE_P = uid(0x602);
const RES_A1 = uid(0x611);
const RES_AP = uid(0x612);
const NUEVO = uid(0xfff);

const IDS_GOZS = [HC_G, CO_G, A1, A2, EJ_GOZS, PLAN_A1, DIA_A1, EER_A1, MEM_G, CONTR_A1, COBRO_A1, SES_A1, DOLOR_A1, CONV_A1, CLASE_G, RES_A1];

const FAMILIAS: Record<string, string[]> = {
  "KPIs y finanzas": [
    "obtener_kpis_negocio", "obtener_metricas_retencion", "impacto_precio_plan", "asignar_suscripcion_y_cobro",
    "cancelar_precio_programado", "extender_contratacion_excepcional", "registrar_pago",
    "registrar_y_confirmar_renovacion", "renovar_contratacion", "contar_alumnos", "vista_alumnos", "ficha_alumno",
    "obtener_alumnos_estancados", "sync_studio", "actualizar_perfil_alumno", "configurar_tambien_entrena",
    "listar_entrenadores_staff",
    // Pagos informados por el alumno («Por confirmar»). El detalle por rol y por organización está en
    // pagos-informados-por-confirmar.db.spec.ts.
    "informar_pago", "confirmar_pago_informado", "rechazar_pago_informado",
  ],
  entrenamiento: [
    "obtener_ranking_funcional_alumno", "activar_rutina", "actualizar_estado_dolor", "asignar_rutina_a_alumno",
    "clonar_plan_entrenamiento", "copiar_dia_a_rutina", "guardar_rutina", "guardar_rutina_con_arbol",
    "plan_compartido_conmigo", "plantillas_genericas_disponibles", "quick_swap_ejercicio", "registrar_marca_funcional",
    "registrar_marca_ranking", "registrar_molestia", "version_catalogo_ejercicios", "version_catalogo_global",
    "vista_planes_rutinas", "vista_ranking", "completar_onboarding_alumno", "actualizar_nombre_preferido",
    "revocar_consentimiento_datos",
  ],
  "agenda y chat": [
    "es_profesor_de_clase", "anotar_alumno_coach", "asignar_clase_fija", "cancelar_clase_con_aviso", "cancelar_reserva",
    "crear_clases_agenda", "eliminar_clase_vacia", "marcar_ausente", "quitar_clase_fija", "quitar_reserva_coach",
    "reactivar_clase", "reservar_clase", "bandeja_chat", "marcar_mensajes_leidos", "obtener_o_crear_conversacion",
    "transferir_conversacion_gozs",
  ],
  // GOZS-1766: invitaciones con rol y superadmin que mueve personas entre orgs.
  // GOZS-1767: baja de head coach por mayoría y cambio de rol (detalle en multi-org-baja-head-coach-gozs-1767.db.spec.ts).
  "invitaciones y equipo": [
    "invitar_miembro_org", "mover_persona_org", "pedir_baja_head_coach", "votar_baja_head_coach", "fijar_ve_finanzas_coach",
    "cancelar_pedido_baja", "baja_directa_head_coach", "cambiar_rol_miembro", "listar_pedidos_baja",
    // Equipo · acceso por persona: lectura de Equipo en un viaje (detalle en equipo-finanzas-vencimiento.db.spec.ts).
    "listar_equipo_org",
  ],
  // Inicio · «Entrenando ahora» y «Actividad» (20261231266000): INVOKER que leen con la RLS de quien llama. Los
  // bloques viajan en sync_studio (ya clasificada). El detalle por rol y por org está en inicio-en-vivo.db.spec.ts.
  "inicio en vivo": ["sesion_en_vivo_series", "descartar_actividad"],
  // Métricas · «Alumnos que siguen» (20261231268000): INVOKER, entra a la superficie porque lee el rol y el directorio
  // por private. El detalle por rol y por org, con cohortes sembradas, está en metricas-permanencia-cohorte.db.spec.ts.
  "métricas de permanencia": ["obtener_permanencia_cohortes"],
  // Métricas · Lesiones y molestias: INVOKER que leen con la RLS de quien llama (detalle, con consentimiento y
  // sin texto libre, en metricas-salud-matriz.db.spec.ts).
  "métricas de salud": ["metricas_salud_matriz", "metricas_salud_rutina"],
  // Ficha · «Ejercicios por día» (20261231270500): INVOKER, entra a la superficie porque pasa por la puerta de la
  // ficha (private.es_admin, private.mis_alumnos) y por la organización del alumno. El detalle por rol y por
  // organización está en ficha-cargas-por-ejercicio.db.spec.ts.
  "ejercicios destacados de la ficha": ["destacar_ejercicio_alumno"],
};

// Superficie RPC con acceso privilegiado: DEFINER directas o envoltorios que llaman a private (GOZS-1369).
const SUPERFICIE_SQL = `
  SELECT p.proname FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
    AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    -- GOZS-1826: llamar a los helpers de identidad de sesión (uid_actual, rol_actual) no da acceso privilegiado.
    AND (p.prosecdef OR regexp_replace(p.prosrc, 'private\\.(uid_actual|rol_actual)\\(\\)', '', 'g') ~ 'private\\.')
    AND p.proname NOT IN ('es_admin', 'es_entrenador_o_admin', 'es_entrenador_de', 'es_entrenador_financiero_de',
      'mis_alumnos', 'mis_alumnos_finanzas', 'tiene_acceso_financiero', 'es_superadmin', 'mi_organizacion', 'org_actual',
      'mi_rol_org', 'es_head_coach', 'es_coach_de', 'org_tiene_feature', 'fijar_organizacion_activa', 'crear_organizacion')
  ORDER BY 1`;

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
let FIRMAS: Map<string, { nombres: string[]; tipos: string[] }>;
let TABLAS_ORG: string[] = [];

const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** Argumento con ids de GOZS según el nombre y el tipo del parámetro. */
// Planes de membresía (finanzas) vs planes de entrenamiento: mismo nombre de parámetro.
const PLAN_ES_MEMBRESIA = new Set(["impacto_precio_plan", "asignar_suscripcion_y_cobro"]);

function argumento(fn: string, nombre: string, tipo: string): string {
  const n = nombre.toLowerCase();
  if (tipo === "uuid") {
    if (n === "p_id") return lit(NUEVO);
    if (/ejercicio_en_rutina/.test(n)) return lit(EER_A1);
    if (/nuevo_ejercicio/.test(n)) return lit(EJ_GLOBAL);
    if (/ejercicio/.test(n)) return lit(EJ_GOZS);
    if (/plan/.test(n)) return lit(PLAN_ES_MEMBRESIA.has(fn) ? MEM_G : PLAN_A1);
    if (/dia/.test(n)) return lit(DIA_A1);
    if (/clase_fija|horario|alerta|precio/.test(n)) return lit(NUEVO);
    if (/clase/.test(n)) return lit(CLASE_G);
    if (/reserva/.test(n)) return lit(RES_A1);
    if (/conversacion/.test(n)) return lit(CONV_A1);
    if (/contratacion/.test(n)) return lit(CONTR_A1);
    if (/cobro/.test(n)) return lit(COBRO_A1);
    if (/pago/.test(n)) return lit(PAGO_INF_A1);
    if (/sesion/.test(n)) return lit(SES_A1);
    if (/reporte/.test(n)) return lit(DOLOR_A1);
    if (/profesor|responsable|titular/.test(n)) return lit(CO_G);
    return lit(A1);
  }
  if (tipo === "text") {
    if (/actividad/.test(n)) return lit("FUNCIONAL");
    if (/medio|metodo/.test(n)) return lit("EFECTIVO");
    if (/sexo/.test(n)) return lit("M");
    if (/zona/.test(n)) return lit("RODILLA");
    if (/estado/.test(n)) return lit("RESUELTO");
    if (/idempotency/.test(n)) return lit("idem-1765-def");
    return lit("x");
  }
  if (tipo === "numeric") return "1000";
  if (tipo === "integer" || tipo === "smallint") return n.includes("limite") ? "50" : "1";
  if (tipo === "boolean") return "false";
  if (tipo === "date") return n.includes("desde") ? "(CURRENT_DATE - 60)" : "(CURRENT_DATE + 30)";
  if (tipo.startsWith("timestamp")) return "(now() + interval '1 day')";
  if (tipo.startsWith("time")) return "'10:00'";
  if (tipo === "smallint[]") return "'{1}'::smallint[]";
  if (tipo === "text[]") return "'{}'::text[]";
  if (tipo === "jsonb") {
    if (n === "p_cambios") return `'{"nombre_completo":"robado"}'::jsonb`;
    if (n === "p_dia") return `'{"nombre":"robado","ejercicios":[]}'::jsonb`;
    if (n === "p_payload") return `'{"plan_id":"${PLAN_A1}","id":"${PLAN_A1}","alumno_id":"${A1}","dias":[]}'::jsonb`;
    if (n === "p_cursor" || n === "p_sesiones") return "NULL";
    return "'{}'::jsonb";
  }
  return "NULL";
}

function llamada(fn: string): { sql: string; args: string[] } {
  const f = FIRMAS.get(fn)!;
  const args = f.tipos.map((t, i) => argumento(fn, f.nombres[i] ?? `arg${i}`, t));
  return { sql: `SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text AS v FROM public.${fn}(${args.join(", ")}) AS t`, args };
}

/** uuids que no son de la semilla y marcas de tiempo cambian entre llamadas: se normalizan. */
function normalizar(s: string): string {
  return s
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => (m.startsWith("1765") ? m : "<uuid>"))
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:\d{2})?|Z)?/g, "<ts>");
}

async function huellaGozs(tx: Transaction): Promise<string> {
  const partes = TABLAS_ORG.map(
    (t) => `(SELECT coalesce(md5(string_agg(to_jsonb(x)::text, '|' ORDER BY to_jsonb(x)::text)), '') FROM public.${t} x WHERE x.organizacion_id = '${ORG_GOZS}')`,
  );
  partes.push(`(SELECT coalesce(md5(string_agg(to_jsonb(p)::text, '|' ORDER BY p.id)), '') FROM public.perfiles p WHERE p.id IN (${IDS_GOZS.slice(0, 4).map(lit).join(", ")}))`);
  const r = await tx.query<{ h: string }>(`SELECT md5(${partes.join(" || ")}) AS h`);
  return r.rows[0]!.h;
}

async function invocar(tx: Transaction, sub: string, sql: string): Promise<string> {
  await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
  await tx.exec(`SET LOCAL ROLE authenticated; SAVEPOINT llamada`);
  let salida: string;
  try {
    salida = `ok:${(await tx.query<{ v: string }>(sql)).rows[0]!.v}`;
  } catch (e) {
    const err = e as { code?: string; message?: string };
    salida = `error:${err.code ?? ""}:${err.message ?? ""}`;
  }
  // Se deshacen los efectos de la llamada para que la segunda parta del mismo estado.
  await tx.exec(`ROLLBACK TO SAVEPOINT llamada; RESET ROLE`);
  await tx.query(`SELECT set_config('request.jwt.claims', '', true)`);
  // Un rechazo es un rechazo: con GOZS la función niega (42501) y sin GOZS no encuentra la fila (P0002,
  // 23503). Ninguno devuelve datos ni deja efectos. El texto del error puede revelar que un uuid existe
  // en otra org (oráculo sobre uuids v4, documentado en la PR); lo que se compara es si hubo datos.
  return salida.startsWith("error:") ? "error" : normalizar(salida);
}

async function invocarSinDeshacer(tx: Transaction, sub: string, sql: string): Promise<void> {
  await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
  await tx.exec(`SET LOCAL ROLE authenticated; SAVEPOINT efecto`);
  try {
    await tx.query(sql);
    await tx.exec(`RELEASE SAVEPOINT efecto`);
  } catch {
    await tx.exec(`ROLLBACK TO SAVEPOINT efecto`);
  }
  await tx.exec(`RESET ROLE`);
  await tx.query(`SELECT set_config('request.jwt.claims', '', true)`);
}

async function borrarGozs(tx: Transaction): Promise<void> {
  const personas = IDS_GOZS.slice(0, 4).map(lit).join(", ");
  await tx.exec(`SET LOCAL session_replication_role = replica`);
  for (const t of TABLAS_ORG) await tx.exec(`DELETE FROM public.${t} WHERE organizacion_id = '${ORG_GOZS}'`);
  await tx.exec(`
    DELETE FROM private.directorio_alumnos_resumen WHERE alumno_id IN (${personas});
    DELETE FROM private.marcas_alumno_ejercicio WHERE alumno_id IN (${personas});
    DELETE FROM public.consentimientos_datos WHERE user_id IN (${personas});
    DELETE FROM public.errores_app WHERE usuario_id IN (${personas});
    DELETE FROM public.organizacion_miembros WHERE perfil_id IN (${personas});
    DELETE FROM public.perfiles WHERE id IN (${personas});
    SET LOCAL session_replication_role = origin;
  `);
}

/** Salida de `quien` con GOZS y sin GOZS, más si la primera llamada tocó datos de GOZS. */
async function invariancia(fn: string, quien: string) {
  const { sql } = llamada(fn);
  let resultado = { con: "", sin: "", tocoGozs: false };
  await db.transaction(async (tx) => {
    const antes = await huellaGozs(tx);
    await invocarSinDeshacer(tx, quien, sql);
    const tocoGozs = (await huellaGozs(tx)) !== antes;
    await tx.rollback();
    resultado = { ...resultado, tocoGozs };
  });
  await db.transaction(async (tx) => {
    const con = await invocar(tx, quien, sql);
    await borrarGozs(tx);
    const sin = await invocar(tx, quien, sql);
    await tx.rollback();
    resultado = { ...resultado, con, sin };
  });
  return resultado;
}

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string | null, nombre: string) {
  const email = `${id.slice(-4)}@t1765d`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify(org ? { rol, organizacion_id: org } : { rol }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA', false)
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, nombre, rol, profesor],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1765d')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  await db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: SUPER, role: "authenticated" })]);
    await tx.exec(`SET LOCAL ROLE authenticated`);
    ORG_PIRULO = (await tx.query<{ v: string }>(`SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;
  });

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS, "GOZSMARK Head");
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS, "GOZSMARK Coach");
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS, "GOZSMARK Alumno 1");
  await altaUsuario(A2, "ALUMNO", HC_G, ORG_GOZS, "GOZSMARK Alumno 2");
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO, "Pirulo Head");
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO, "Pirulo Coach");
  await altaUsuario(A_P, "ALUMNO", CO_P, ORG_PIRULO, "Pirulo Alumno");

  await db.exec(`
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES
      ('${EJ_GOZS}', 'GOZSMARK ejercicio', '${HC_G}', '${ORG_GOZS}'),
      ('${EJ_PIRULO}', 'Ejercicio PIRULO', '${HC_P}', '${ORG_PIRULO}');
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_GLOBAL}', 'Global 1765d');

    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
      ('${PLAN_A1}', '${CO_G}', '${A1}', 'GOZSMARK plan', 'ACTIVO', 'DE_ALUMNO'),
      ('${PLAN_AP}', '${CO_P}', '${A_P}', 'Plan PIRULO', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES
      ('${DIA_A1}', '${PLAN_A1}', 'GOZSMARK día', 1, '${ORG_GOZS}'),
      ('${DIA_AP}', '${PLAN_AP}', 'Día PIRULO', 1, '${ORG_PIRULO}');
    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
      ('${EER_A1}', '${DIA_A1}', '${EJ_GLOBAL}', 1, 3, '10', '${ORG_GOZS}'),
      ('${EER_AP}', '${DIA_AP}', '${EJ_GLOBAL}', 1, 3, '10', '${ORG_PIRULO}');

    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'GOZSMARK pase', NULL, 2, 1, 35000, '${ORG_GOZS}'),
      ('${MEM_P}', 'Pase PIRULO', NULL, 2, 1, 20000, '${ORG_PIRULO}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES
      ('${CONTR_A1}', '${A1}', 'PRESENCIAL', 5, CURRENT_DATE - 40, CURRENT_DATE + 20, 'VIGENTE', '${MEM_G}', 35000),
      ('${CONTR_AP}', '${A_P}', 'PRESENCIAL', 5, CURRENT_DATE - 40, CURRENT_DATE + 20, 'VIGENTE', '${MEM_P}', 20000);
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${COBRO_A1}', '${CONTR_A1}', '${A1}', date_trunc('month', CURRENT_DATE)::date, 35000, CURRENT_DATE + 5),
      ('${COBRO_AP}', '${CONTR_AP}', '${A_P}', date_trunc('month', CURRENT_DATE)::date, 20000, CURRENT_DATE + 5);
    INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key) VALUES
      ('${CONTR_A1}', '${A1}', '${COBRO_A1}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1765d-a1'),
      ('${CONTR_AP}', '${A_P}', '${COBRO_AP}', 20000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1765d-ap');
    INSERT INTO public.pagos
      (id, contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, comprobante_path, informado_por, informado_at)
    VALUES
      ('${PAGO_INF_A1}', '${CONTR_A1}', '${A1}', '${COBRO_A1}', 35000, 'TRANSFERENCIA', 'PENDIENTE', 'informe-1765d-a1',
       '${A1}/comprobante-1765.jpg', '${A1}', now());

    INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, volumen_total_kg, estado) VALUES
      ('${SES_A1}', '${A1}', 50, 1200, 'COMPLETADA'),
      ('${SES_AP}', '${A_P}', 40, 800, 'COMPLETADA');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, organizacion_id) VALUES
      ('${SES_A1}', '${EJ_GLOBAL}', 1, 120, 5, true, '${ORG_GOZS}'),
      ('${SES_AP}', '${EJ_GLOBAL}', 1, 60, 5, true, '${ORG_PIRULO}');
    INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, zona_articular, severidad) VALUES
      ('${DOLOR_A1}', '${A1}', '${EJ_GLOBAL}', 'RODILLA', 'LEVE');

    INSERT INTO public.alumno_actividades (alumno_id, actividad, pase_libre) VALUES
      ('${A1}', 'FUNCIONAL', true), ('${A_P}', 'FUNCIONAL', true);
    INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${CONV_A1}', '${A1}'), ('${CONV_AP}', '${A_P}');
    INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, organizacion_id) VALUES
      ('${CONV_A1}', '${A1}', 'GOZSMARK mensaje', '${ORG_GOZS}'),
      ('${CONV_AP}', '${A_P}', 'Hola PIRULO', '${ORG_PIRULO}');

    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, estado, organizacion_id) VALUES
      ('${CLASE_G}', 'FUNCIONAL', now() + interval '2 days', 60, 12, 'PROGRAMADA', '${ORG_GOZS}'),
      ('${CLASE_P}', 'FUNCIONAL', now() + interval '2 days', 60, 12, 'PROGRAMADA', '${ORG_PIRULO}');
    INSERT INTO public.clases_profesores (clase_id, profesor_id, organizacion_id) VALUES
      ('${CLASE_G}', '${CO_G}', '${ORG_GOZS}'), ('${CLASE_P}', '${CO_P}', '${ORG_PIRULO}');
    INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
      ('${RES_A1}', '${CLASE_G}', '${A1}', 'ANOTADO'),
      ('${RES_AP}', '${CLASE_P}', '${A_P}', 'ANOTADO');
  `);

  const f = await db.query<{ proname: string; nombres: string[] | null; tipos: string[]; nargs: number }>(
    `SELECT p.proname, p.proargnames AS nombres, p.pronargs AS nargs,
       ARRAY(SELECT format_type(t, NULL) FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS a(t, i) ORDER BY i) AS tipos
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'`,
  );
  FIRMAS = new Map(f.rows.map((r) => [r.proname, { nombres: (r.nombres ?? []).slice(0, r.nargs), tipos: r.tipos }]));
  TABLAS_ORG = (await db.query<{ t: string }>(
    `SELECT c.table_name AS t FROM information_schema.columns c
     JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name AND x.table_type = 'BASE TABLE'
     WHERE c.table_schema = 'public' AND c.column_name = 'organizacion_id'
       AND c.table_name NOT IN ('organizacion_miembros', 'organizacion_features') ORDER BY 1`,
  )).rows.map((r) => r.t);
}, 180_000);

const como = <T>(sub: string, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.exec(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });

describe("GOZS-1765 · lote 2: funciones SECURITY DEFINER aisladas por org", () => {
  it("cada función de la superficie RPC está clasificada en una familia (una nueva obliga a sumarle su test)", async () => {
    const r = await db.query<{ proname: string }>(SUPERFICIE_SQL);
    const clasificadas = Object.values(FAMILIAS).flat().sort();
    expect(r.rows.map((x) => x.proname)).toEqual(clasificadas);
  });

  for (const [familia, funciones] of Object.entries(FAMILIAS)) {
    describe(`familia ${familia}`, () => {
      for (const fn of funciones) {
        it(`${fn}: el head coach de PIRULO no ve ni toca nada de GOZS (salida igual con y sin GOZS)`, async () => {
          const r = await invariancia(fn, HC_P);
          expect(r.tocoGozs, `${fn} modificó datos de GOZS`).toBe(false);
          expect(r.con, fn).toBe(r.sin);
          expect(r.con, fn).not.toContain("GOZSMARK");
        });
      }
    });
  }

  describe("prioritarias (control positivo: con el head coach de GOZS la salida sí depende de GOZS)", () => {
    for (const fn of ["obtener_kpis_negocio", "obtener_metricas_retencion", "impacto_precio_plan", "es_profesor_de_clase"]) {
      it(`${fn}: el head coach de GOZS ve sus datos (el método detecta dependencia)`, async () => {
        const r = await invariancia(fn, HC_G);
        expect(r.con, fn).not.toBe(r.sin);
      });
    }

    it("obtener_ranking_funcional_alumno: el ranking del alumno de PIRULO no trae al alumno de GOZS", async () => {
      const r = await como<{ v: string }>(A_P, `SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]')::text AS v FROM public.obtener_ranking_funcional_alumno($1) t`, [EJ_GLOBAL]);
      expect(r.rows[0]!.v).not.toContain(A1);
      expect(r.rows[0]!.v).not.toContain("GOZSMARK");
      // Solo el alumno de PIRULO tiene marcas en su org: el ranking trae una sola fila (con bypass, dos).
      expect(JSON.parse(r.rows[0]!.v)).toHaveLength(1);
    });

    it("es_profesor_de_clase: el atajo de admin exige que la clase sea de mi org", async () => {
      const v = async (sub: string, clase: string) =>
        (await como<{ v: boolean }>(sub, `SELECT public.es_profesor_de_clase($1) AS v`, [clase])).rows[0]!.v;
      expect(await v(HC_P, CLASE_G)).toBe(false);
      expect(await v(HC_P, CLASE_P)).toBe(true);
      expect(await v(HC_G, CLASE_G)).toBe(true);
      expect(await v(CO_P, CLASE_P)).toBe(true);
    });

    it("obtener_kpis_negocio: el head coach de PIRULO no suma los montos de GOZS", async () => {
      const r = await como<{ v: string }>(HC_P, `SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]')::text AS v FROM public.obtener_kpis_negocio(CURRENT_DATE - 60, CURRENT_DATE + 30) t`);
      expect(r.rows[0]!.v).not.toMatch(/35000|55000/);
    });
  });

  it("sin usuario en sesión (pg_cron, service_role) las funciones de org_definer siguen viendo todo", async () => {
    const r = await db.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "service_role" })]);
      await tx.exec(`SET LOCAL ROLE org_definer`);
      return tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_sesiones WHERE id IN ('${SES_A1}', '${SES_AP}')`);
    });
    expect(r.rows[0]!.n).toBe(2);
  });
});
