#!/usr/bin/env node
// ============================================================================
// GOZS · Siembra idempotente de un studio ficticio completo en gozster-dev (GOZS-1913)
//
//   node scripts/seed-studio-dev.mjs [--execute] [--borrar] [--project-ref <ref>] [--hoy YYYY-MM-DD]
//
// Variables: SUPABASE_PROJECT_REF, SUPABASE_ACCESS_TOKEN (Management API, SQL) y, solo para
//            sembrar con --execute, SUPABASE_SERVICE_ROLE_KEY (Admin API de Auth).
//            Opcional SEED_DEV_PASSWORD: contraseña de las cuentas sembradas (sin ella quedan
//            sin contraseña: enlace mágico o reset desde el dashboard).
//
// - Solo corre contra el proyecto dev; producción y cualquier otro ref abortan antes de
//   construir una sola URL o consulta.
// - Sin --execute es dry-run: lee dev y muestra el plan (filas por tabla y cuántas ya existen)
//   sin escribir nada.
// - Todo lo sembrado es identificable: los ids empiezan con `5eed1913-`, los emails con `seed-`
//   (dominio `seed.gozster.invalid`) y todo vive en una organización propia (`seed-studio`,
//   ADR-008: organización hermética). No toca cuentas ni filas que no sean sembradas.
// - Idempotente: ids deterministas + `ON CONFLICT DO NOTHING`; re-ejecutarlo no duplica filas.
//   Los datos aleatorios salen de un PRNG con semilla fija (reproducible).
// - --borrar elimina la organización sembrada, todo lo que vive en ella y las cuentas `5eed1913-`
//   en una sola transacción. Aborta si la org tiene un miembro que no es sembrado.
// - No siembra `planes_membresia`: al crearlo, un trigger agrega un precio inmutable
//   (`planes_membresia_precios`) que después no se puede borrar. Las contrataciones van sin plan.
// ============================================================================

import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { PROYECTO_DEV, PROYECTO_PRODUCCION, validarServiceKey } from "./reset-dogfood-dev.mjs";

export { PROYECTO_DEV, PROYECTO_PRODUCCION };

export const PREFIJO_ID = "5eed1913";
export const DOMINIO_EMAIL = "seed.gozster.invalid";
export const ORG_SLUG = "seed-studio";
export const ORG_NOMBRE = "Studio Seed (dev)";
export const SEMILLA = 1913;

export function validarProyecto(ref) {
  if (ref === PROYECTO_PRODUCCION) {
    throw new Error(`seed-studio: ${ref} es PRODUCCIÓN; este script solo corre contra ${PROYECTO_DEV}.`);
  }
  if (ref !== PROYECTO_DEV) {
    throw new Error(`seed-studio: proyecto no permitido (${JSON.stringify(ref ?? null)}); solo ${PROYECTO_DEV}.`);
  }
  return ref;
}

/** UUID determinista con la marca `5eed1913-` (versión 4, variante 8). */
export function idSeed(clave) {
  const h = createHash("sha256").update(`gozs-1913:${clave}`).digest("hex");
  return `${PREFIJO_ID}-${h.slice(0, 4)}-4${h.slice(4, 7)}-8${h.slice(7, 10)}-${h.slice(10, 22)}`;
}

export const ORG_ID = idSeed("org");

/** PRNG mulberry32: misma semilla, misma secuencia. */
export function crearPrng(semilla = SEMILLA) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOMBRES_ALUMNOS = [
  "Lucía Ferreyra", "Mateo Quiroga", "Sofía Benítez", "Tomás Aguirre", "Valentina Sosa",
  "Joaquín Medina", "Camila Ríos", "Benjamín Castro", "Martina Herrera", "Santiago Molina",
  "Julieta Ortiz", "Nicolás Romero", "Agustina Vera", "Facundo Luna", "Florencia Paz",
  "Ignacio Cabrera", "Milagros Acosta", "Lautaro Giménez", "Catalina Rojas", "Thiago Domínguez",
  "Renata Morales", "Bautista Suárez", "Abril Navarro", "Franco Peralta", "Delfina Ibarra",
];

const STAFF = [
  { clave: "head-1", email: "seed-head-1", nombre: "Carolina Méndez", rol: "ADMIN", sexo: "F", peso: 62 },
  { clave: "head-2", email: "seed-head-2", nombre: "Gustavo Ledesma", rol: "ADMIN", sexo: "M", peso: 84 },
  { clave: "coach-1", email: "seed-coach-1", nombre: "Paula Figueroa", rol: "ENTRENADOR", sexo: "F", peso: 58 },
  { clave: "coach-2", email: "seed-coach-2", nombre: "Diego Villalba", rol: "ENTRENADOR", sexo: "M", peso: 79 },
];

export const CANTIDAD_ALUMNOS = 25;
export const ALUMNOS_CON_RUTINA = 20;
export const CANTIDAD_EJERCICIOS = 10;

/** Alumnos (índice) sin sexo y sin peso corporal cargados: quedan fuera de la clasificación del Ranking. */
export const SIN_SEXO = [3, 11, 20];
export const SIN_PESO = [3, 7, 21];
/** Alumnos que reportan dolor: zona, EVA, momento y días atrás distintos. */
export const DOLORES = [
  { alumno: 2, zona: "HOMBRO", eva: 3, severidad: "LEVE", momento: "EN_SERIE", dias: 2 },
  { alumno: 5, zona: "RODILLA", eva: 5, severidad: "MODERADO", momento: "CALENTAMIENTO", dias: 6 },
  { alumno: 9, zona: "LUMBAR", eva: 7, severidad: "AGUDO", momento: "POST_EJERCICIO", dias: 10 },
  { alumno: 14, zona: "CODO", eva: 4, severidad: "MODERADO", momento: "EN_SERIE", dias: 15 },
  { alumno: 18, zona: "TOBILLO", eva: 6, severidad: "MODERADO", momento: "POST_EJERCICIO", dias: 20 },
];
/** Alumnos con cuestionario completo; al resto se le pide (`cuestionario_requerido`). */
export const CON_CUESTIONARIO = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 20, 21];
/** Alumno dado de baja (inactivo). */
export const ALUMNO_INACTIVO = 24;
/** Par de alumnos con la misma marca (peso) en el primer ejercicio. */
export const MARCA_EMPATADA = [0, 1];

/** Estado de cobro por alumno. */
export function casoCobro(i) {
  if (i <= 7) return "COBRADO";
  if (i <= 12) return "POR_COBRAR";
  if (i <= 15) return "POR_CONFIRMAR";
  if (i <= 20) return "VENCIDO";
  if (i === 21) return "SIN_COBRO_INICIAL";
  return "SIN_CONTRATACION";
}

const alumnoClave = (i) => `alumno-${String(i + 1).padStart(2, "0")}`;
const email = (local) => `${local}@${DOMINIO_EMAIL}`;

function sumarDias(hoy, dias) {
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const primeroDeMes = (fecha, deltaMeses = 0) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + deltaMeses);
  return d.toISOString().slice(0, 10);
};
const redondear = (kg, paso = 2.5) => Math.max(paso, Math.round(kg / paso) * paso);

/** Usuarios de Auth que siembra el script (staff + alumnos), con la metadata que lee `handle_new_user`. */
export function construirUsuarios() {
  const staff = STAFF.map((s) => ({
    id: idSeed(s.clave),
    email: email(s.email),
    rol: s.rol,
    nombre: s.nombre,
    sexo: s.sexo,
    peso: s.peso,
  }));
  const alumnos = NOMBRES_ALUMNOS.map((nombre, i) => ({
    id: idSeed(alumnoClave(i)),
    email: email(`seed-${alumnoClave(i)}`),
    rol: "ALUMNO",
    nombre,
    sexo: SIN_SEXO.includes(i) ? null : i % 2 === 0 ? "F" : "M",
    peso: SIN_PESO.includes(i) ? null : (i % 2 === 0 ? 55 : 70) + (i % 7) * 3,
  }));
  return { staff, alumnos, todos: [...staff, ...alumnos] };
}

/**
 * Plan completo de filas (sin los usuarios de Auth). `ejercicios`: [{ id, usa_barra }] del catálogo
 * global, en orden estable. `hoy`: fecha base (YYYY-MM-DD) para las fechas relativas.
 */
export function construirPlan({ hoy, ejercicios }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hoy ?? "")) throw new Error("seed-studio: --hoy debe ser YYYY-MM-DD.");
  if (!Array.isArray(ejercicios) || ejercicios.length < CANTIDAD_EJERCICIOS) {
    throw new Error(`seed-studio: hacen falta ${CANTIDAD_EJERCICIOS} ejercicios globales con PR y solo hay ${ejercicios?.length ?? 0}.`);
  }
  const rnd = crearPrng();
  const entero = (min, max) => min + Math.floor(rnd() * (max - min + 1));
  const { staff, alumnos } = construirUsuarios();
  const [head1, head2, coach1, coach2] = staff;
  const entrenadores = [coach1, coach2, head1, head2];
  const org = ORG_ID;
  const ts = (fecha, hora = "21:00:00") => `${fecha}T${hora}Z`;

  const perfiles = alumnos.map((a, i) => ({
    id: a.id,
    profesor_asignado_id: entrenadores[i % 4].id,
    sexo: a.sexo,
    peso_corporal_kg: a.peso,
    onboarding_completado: true,
    cuestionario_requerido: !CON_CUESTIONARIO.includes(i),
    estado_cuenta: i === ALUMNO_INACTIVO ? "BAJA_ADMINISTRATIVA" : "ACTIVO",
    fecha_baja: i === ALUMNO_INACTIVO ? ts(sumarDias(hoy, -10)) : null,
  }));

  const planes = [];
  const dias = [];
  const ejerciciosEnRutina = [];
  const sesiones = [];
  const series = [];
  const historial = {}; // alumno → { sesiones: [ids], slots: Set }

  for (let i = 0; i < ALUMNOS_CON_RUTINA; i++) {
    const a = alumnos[i];
    const coach = entrenadores[i % 4];
    const planId = idSeed(`plan:${i}`);
    planes.push({
      id: planId, organizacion_id: org, profesor_id: coach.id, alumno_id: a.id,
      nombre: `Rutina ${a.nombre.split(" ")[0]}`, estado: "ACTIVO", tipo: "DE_ALUMNO",
      tags: [i % 2 === 0 ? "Fuerza" : "Hipertrofia"], fecha_inicio: ts(sumarDias(hoy, -40), "12:00:00"),
    });
    // Día A: 4 ejercicios; día B: 3 (alterna el bloque para variar marcas). Total 7 por rutina.
    const slotsDia = [[0, 1, 2, 3], i % 2 === 0 ? [4, 5, 6] : [7, 8, 9]];
    const diaIds = [];
    const prescripcion = {}; // slot → { eerId, series }
    slotsDia.forEach((slots, d) => {
      const diaId = idSeed(`dia:${i}:${d}`);
      diaIds.push(diaId);
      dias.push({ id: diaId, organizacion_id: org, plan_id: planId, nombre: d === 0 ? "Día A" : "Día B", orden: d + 1 });
      slots.forEach((slot, orden) => {
        const eerId = idSeed(`eer:${i}:${d}:${orden}`);
        const nSeries = entero(3, 4);
        prescripcion[slot] = { eerId, series: nSeries };
        ejerciciosEnRutina.push({
          id: eerId, organizacion_id: org, dia_id: diaId, ejercicio_id: ejercicios[slot].id,
          orden: orden + 1, series: nSeries, repeticiones: "8-10", descanso_segundos: 90, rpe_objetivo: "8",
        });
      });
    });

    // Historial: 8 a 16 sesiones completadas entre hace 35 y hace 2 días (≥ 4 semanas de rango).
    const n = entero(8, 16);
    const inicio = -35;
    const fin = -2;
    const base = {};
    for (const slot of [...slotsDia[0], ...slotsDia[1]]) {
      const barra = ejercicios[slot].usa_barra;
      const factor = (a.sexo === "F" ? 0.7 : 1) * (0.85 + rnd() * 0.3);
      base[slot] = redondear((barra ? 50 : 16) * factor);
    }
    if (MARCA_EMPATADA.includes(i)) base[0] = 50;
    historial[i] = { sesiones: [], slots: slotsDia };
    for (let k = 0; k < n; k++) {
      const offset = Math.round(inicio + ((fin - inicio) * k) / (n - 1));
      const fecha = sumarDias(hoy, offset);
      const d = k % 2;
      const sesionId = idSeed(`sesion:${i}:${k}`);
      const duracion = entero(45, 75);
      historial[i].sesiones.push(sesionId);
      sesiones.push({
        id: sesionId, organizacion_id: org, alumno_id: a.id, dia_id: diaIds[d], fecha: ts(fecha, "20:00:00"),
        estado: "COMPLETADA", finalizada_at: ts(fecha, "21:00:00"), duracion_minutos: duracion,
      });
      const ronda = Math.floor(k / 2); // cuántas veces hizo este día antes: la carga progresa por ronda
      for (const slot of slotsDia[d]) {
        const { series: nSeries } = prescripcion[slot];
        const peso = MARCA_EMPATADA.includes(i) && slot === 0
          ? 50 + 2.5 * Math.min(ronda, 3) // mismo techo (57,5 kg): con ≥ 8 sesiones ambos llegan a la ronda 3
          : redondear(base[slot] * (1 + 0.03 * ronda));
        for (let s = 1; s <= nSeries; s++) {
          series.push({
            id: idSeed(`serie:${i}:${k}:${slot}:${s}`), organizacion_id: org, sesion_id: sesionId, alumno_id: a.id,
            ejercicio_id: ejercicios[slot].id, numero_serie: s, peso_kg: peso,
            reps_hechas: Math.max(6, 10 - s + entero(0, 1)), rpe_real: 7 + Math.min(s, 3) - 1,
            completada: true, set_type: "NORMAL",
          });
        }
      }
    }
  }

  // Par empatado: las mismas reps en la serie récord, para que empaten en peso y reps.
  for (const i of MARCA_EMPATADA) {
    for (const s of series) if (s.alumno_id === alumnos[i].id && s.ejercicio_id === ejercicios[0].id) s.reps_hechas = 8;
  }

  const dolores = DOLORES.map((dl) => {
    const { sesiones: ses, slots } = historial[dl.alumno];
    const slot = slots[(ses.length - 1) % 2][0];
    const serie = series.find((s) => s.sesion_id === ses[ses.length - 1]);
    return {
      id: idSeed(`dolor:${dl.alumno}`), organizacion_id: org, alumno_id: alumnos[dl.alumno].id,
      ejercicio_id: serie?.ejercicio_id ?? ejercicios[slot].id, zona_articular: dl.zona, severidad: dl.severidad,
      eva: dl.eva, momento_aparicion: dl.momento, fecha_reporte: sumarDias(hoy, -dl.dias),
      notas_alumno: `Molestia en ${dl.zona.toLowerCase()}`, estado: "PENDIENTE", sesion_id: ses[ses.length - 1],
      numero_serie: 1,
    };
  });

  const cuestionarios = CON_CUESTIONARIO.map((i) => ({
    id: idSeed(`cuestionario:${i}`), organizacion_id: org, alumno_id: alumnos[i].id,
    objetivo_principal: i % 3 === 0 ? "Ganar fuerza" : i % 3 === 1 ? "Ganar masa muscular" : "Mejorar la salud",
    experiencia_nivel: ["NUNCA", "MENOS_6_MESES", "DE_6_MESES_A_2_ANOS", "MAS_2_ANOS"][i % 4],
    dias_disponibles_semana: 2 + (i % 4), minutos_por_sesion: 60, lugar_entrenamiento: "GYM",
    tiene_lesiones: i % 5 === 0, zonas_lesion: i % 5 === 0 ? ["RODILLA"] : [],
    entrena_fuerza_actualmente: i % 2 === 0, completado_at: ts(sumarDias(hoy, -38), "15:00:00"),
  }));

  // Clases: pasadas con ANOTADO/AUSENTE/CANCELADO, futura con reservas, futura vacía y una cancelada.
  const clases = [];
  const clasesProfesores = [];
  const reservas = [];
  const clase = (clave, dias, extra = {}) => {
    const id = idSeed(`clase:${clave}`);
    clases.push({
      id, organizacion_id: org, actividad: "FUNCIONAL", inicio: ts(sumarDias(hoy, dias), "22:00:00"),
      duracion_minutos: 60, capacidad: 12, estado: "PROGRAMADA", ...extra,
    });
    clasesProfesores.push({ id: idSeed(`clase-prof:${clave}`), organizacion_id: org, clase_id: id, profesor_id: coach1.id });
    return id;
  };
  const reservar = (claseId, clave, i, estado) =>
    reservas.push({ id: idSeed(`reserva:${clave}:${i}`), organizacion_id: org, clase_id: claseId, alumno_id: alumnos[i].id, estado });
  const c1 = clase("pasada-1", -7);
  [0, 1, 2, 3, 4, 5].forEach((i) => reservar(c1, "pasada-1", i, "ANOTADO"));
  reservar(c1, "pasada-1", 6, "AUSENTE");
  reservar(c1, "pasada-1", 7, "CANCELADO");
  const c2 = clase("pasada-2", -3);
  [8, 9, 10, 11].forEach((i) => reservar(c2, "pasada-2", i, "ANOTADO"));
  reservar(c2, "pasada-2", 12, "AUSENTE");
  const c3 = clase("futura-1", 2);
  [0, 1, 2, 3, 20].forEach((i) => reservar(c3, "futura-1", i, "ANOTADO"));
  clase("futura-vacia", 4);
  clase("cancelada", 1, { estado: "CANCELADA", motivo_cancelacion: "Corte de luz en el studio" });

  const actividades = alumnos.map((a, i) => ({
    id: idSeed(`actividad:${i}`), organizacion_id: org, alumno_id: a.id,
    actividad: i < ALUMNOS_CON_RUTINA ? "RUTINAS" : "FUNCIONAL",
    veces_por_semana: i < ALUMNOS_CON_RUTINA ? null : 3, // RUTINAS no lleva frecuencia (CHECK)
  }));

  // Cobros del mes en curso (los vencidos, del mes anterior).
  const contrataciones = [];
  const cobros = [];
  const pagos = [];
  const mes = primeroDeMes(hoy);
  const mesAnterior = primeroDeMes(hoy, -1);
  alumnos.forEach((a, i) => {
    const caso = casoCobro(i);
    if (caso === "SIN_CONTRATACION") return;
    const precio = i < ALUMNOS_CON_RUTINA ? 30000 : 25000;
    const contratacionId = idSeed(`contratacion:${i}`);
    contrataciones.push({
      id: contratacionId, organizacion_id: org, alumno_id: a.id,
      tipo_servicio: i < ALUMNOS_CON_RUTINA ? "ASESORIA_ONLINE" : "PRESENCIAL",
      actividad: i < ALUMNOS_CON_RUTINA ? "RUTINAS" : "FUNCIONAL",
      estado: caso === "VENCIDO" ? "VENCIDA" : "VIGENTE", dia_vencimiento: 10,
      fecha_inicio: sumarDias(hoy, -60), fecha_fin: sumarDias(hoy, 120), precio_pactado: precio,
    });
    if (caso === "SIN_COBRO_INICIAL") return;
    const vencido = caso === "VENCIDO";
    const periodo = vencido ? mesAnterior : mes;
    const cobroId = idSeed(`cobro:${i}`);
    cobros.push({
      id: cobroId, organizacion_id: org, contratacion_id: contratacionId, alumno_id: a.id, periodo,
      monto: precio, fecha_vencimiento: vencido ? sumarDias(hoy, -5) : sumarDias(hoy, 10),
      estado: caso === "COBRADO" ? "PAGADO" : vencido ? "VENCIDO" : "PENDIENTE", concepto: "Cuota mensual",
    });
    if (caso === "COBRADO") {
      pagos.push({
        id: idSeed(`pago:${i}`), organizacion_id: org, contratacion_id: contratacionId, alumno_id: a.id,
        cobro_id: cobroId, monto: precio, medio_pago: i % 2 === 0 ? "EFECTIVO" : "TRANSFERENCIA",
        estado: "CONFIRMADO", idempotency_key: `seed-1913-pago-${i}`, confirmado_por: head1.id,
        confirmado_at: ts(sumarDias(hoy, -3)),
      });
    } else if (caso === "POR_CONFIRMAR") {
      pagos.push({
        id: idSeed(`pago:${i}`), organizacion_id: org, contratacion_id: contratacionId, alumno_id: a.id,
        cobro_id: cobroId, monto: precio, medio_pago: "TRANSFERENCIA", estado: "PENDIENTE",
        idempotency_key: `seed-1913-pago-${i}`, comprobante_path: `${a.id}/seed-comprobante-${i}.jpg`,
        informado_por: a.id, informado_at: ts(sumarDias(hoy, -1)),
      });
    }
  });

  // Orden de inserción: padres antes que hijos.
  const tablas = [
    ["public.planes_entrenamiento", planes],
    ["public.dias_rutina", dias],
    ["public.ejercicios_en_rutina", ejerciciosEnRutina],
    ["public.registro_sesiones", sesiones],
    ["public.registro_series", series],
    ["public.alumno_historial_dolor", dolores],
    ["public.alumno_cuestionario_inicial", cuestionarios],
    ["public.alumno_actividades", actividades],
    ["public.clases", clases],
    ["public.clases_profesores", clasesProfesores],
    ["public.reservas", reservas],
    ["public.contrataciones", contrataciones],
    ["public.cobros", cobros],
    ["public.pagos", pagos],
  ].map(([tabla, filas]) => ({ tabla, filas }));

  // Membresía de cada cuenta sembrada en la org sembrada (GOZS-1914): la Admin API de Auth
  // inserta la cuenta antes de escribir app_metadata, así que el alta no deja miembro al alumno.
  const miembros = [
    ...staff.map((s) => ({ perfil_id: s.id, rol: s.rol === "ADMIN" ? "HEAD_COACH" : "COACH" })),
    ...alumnos.map((a) => ({ perfil_id: a.id, rol: "ALUMNO" })),
  ];

  return { perfiles, miembros, tablas };
}

const literal = (texto) => `'${String(texto).replaceAll("'", "''")}'`;
const jsonLiteral = (valor) => `${literal(JSON.stringify(valor))}::jsonb`;

/** Lectura previa (solo SELECT): catálogo, estado de la org y filas sembradas que ya existen. */
export function construirSqlLectura() {
  return `SELECT jsonb_build_object(
  'permitir_orgs', coalesce((SELECT valor FROM private.plataforma_config WHERE clave = 'permitir_varias_organizaciones'), false),
  'org_existe', EXISTS (SELECT 1 FROM public.organizaciones WHERE id = ${literal(ORG_ID)}),
  'slug_ocupado', EXISTS (SELECT 1 FROM public.organizaciones WHERE slug = ${literal(ORG_SLUG)} AND id <> ${literal(ORG_ID)}),
  -- Un ejercicio por patrón de movimiento (los más poblados primero), de peso + reps: una rutina
  -- variada y cargas que tienen sentido. Orden estable para que el plan sea reproducible.
  'ejercicios', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'usa_barra', x.usa_barra) ORDER BY x.n DESC, x.patron), '[]'::jsonb)
                   FROM (SELECT * FROM (
                           SELECT DISTINCT ON (coalesce(e.patron_movimiento, e.id::text))
                                  e.id, e.usa_barra, coalesce(e.patron_movimiento, e.id::text) AS patron,
                                  count(*) OVER (PARTITION BY coalesce(e.patron_movimiento, e.id::text)) AS n
                             FROM public.ejercicios e
                            WHERE e.organizacion_id IS NULL AND e.creado_por IS NULL AND NOT e.archivado AND e.genera_pr
                              AND coalesce(e.tipo_registro, 'Peso + reps') = 'Peso + reps'
                            ORDER BY coalesce(e.patron_movimiento, e.id::text), e.usa_barra DESC, e.codigo NULLS LAST, e.id) g
                          ORDER BY g.n DESC, g.patron LIMIT ${CANTIDAD_EJERCICIOS}) x),
  'usuarios_existentes', (SELECT coalesce(jsonb_agg(id::text ORDER BY id), '[]'::jsonb) FROM auth.users WHERE id::text LIKE '${PREFIJO_ID}-%'),
  'emails_ajenos', (SELECT coalesce(jsonb_agg(email ORDER BY email), '[]'::jsonb) FROM auth.users
                     WHERE lower(email) LIKE '%@${DOMINIO_EMAIL}' AND id::text NOT LIKE '${PREFIJO_ID}-%')
) AS resultado;`;
}

const FUNCION_SIEMBRA = String.raw`
CREATE OR REPLACE FUNCTION pg_temp.seed_studio_dev(p_org uuid, p_perfiles jsonb, p_miembros jsonb, p_tablas jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_t record;
  v_cols text;
  v_n bigint;
  v_insertadas jsonb := '{}';
  v_ajenas int;
BEGIN
  -- La Admin API inserta la cuenta y recién después escribe app_metadata: al insertar, el alta
  -- no ve la org pedida y, con varias orgs, no crea la membresía (el staff la recibe después,
  -- cuando cambia su rol; el alumno no). Se crea acá la que falte; una cuenta que ya es miembro
  -- de otra org no se toca (una org por persona) y la guarda de abajo aborta.
  INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol)
  SELECT (e ->> 'perfil_id')::uuid, p_org, (e ->> 'rol')::public.rol_organizacion
    FROM jsonb_array_elements(p_miembros) e
   WHERE e ->> 'perfil_id' LIKE '5eed1913-%'
     AND EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id = (e ->> 'perfil_id')::uuid)
  ON CONFLICT (perfil_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_insertadas := v_insertadas || jsonb_build_object('public.organizacion_miembros', v_n);

  -- Las cuentas sembradas tienen que vivir en la org sembrada; si alguna quedó en otra org, se
  -- aborta en vez de moverla.
  SELECT count(*) INTO v_ajenas
    FROM (SELECT e ->> 'id' AS id FROM jsonb_array_elements(p_perfiles) e
          UNION SELECT e ->> 'perfil_id' FROM jsonb_array_elements(p_miembros) e) c
   WHERE NOT EXISTS (SELECT 1 FROM public.organizacion_miembros m
                      WHERE m.perfil_id = c.id::uuid AND m.organizacion_id = p_org);
  IF v_ajenas > 0 THEN
    RAISE EXCEPTION 'seed-studio: % cuenta(s) sembradas no son miembros de la org sembrada; abortado', v_ajenas;
  END IF;

  UPDATE public.perfiles p
     SET profesor_asignado_id = x.profesor_asignado_id, sexo = x.sexo, peso_corporal_kg = x.peso_corporal_kg,
         onboarding_completado = x.onboarding_completado, cuestionario_requerido = x.cuestionario_requerido,
         estado_cuenta = x.estado_cuenta, fecha_baja = x.fecha_baja
    FROM jsonb_populate_recordset(NULL::public.perfiles, p_perfiles) x
   WHERE p.id = x.id AND p.id::text LIKE '5eed1913-%'
     AND (p.profesor_asignado_id, p.sexo, p.peso_corporal_kg, p.onboarding_completado, p.cuestionario_requerido,
          p.estado_cuenta, p.fecha_baja)
         IS DISTINCT FROM
         (x.profesor_asignado_id, x.sexo, x.peso_corporal_kg, x.onboarding_completado, x.cuestionario_requerido,
          x.estado_cuenta, x.fecha_baja);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_insertadas := v_insertadas || jsonb_build_object('public.perfiles (actualizados)', v_n);

  FOR v_t IN SELECT e ->> 'tabla' AS tabla, e -> 'filas' AS filas FROM jsonb_array_elements(p_tablas) e LOOP
    IF jsonb_array_length(v_t.filas) = 0 THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_t.filas) f WHERE f ->> 'id' NOT LIKE '5eed1913-%') THEN
      RAISE EXCEPTION 'seed-studio: fila sin marca en %; abortado', v_t.tabla;
    END IF;
    SELECT string_agg(quote_ident(k), ', ' ORDER BY k) INTO v_cols
      FROM (SELECT DISTINCT jsonb_object_keys(f) AS k FROM jsonb_array_elements(v_t.filas) f) claves;
    EXECUTE format('INSERT INTO %s (%s) SELECT %s FROM jsonb_populate_recordset(NULL::%s, $1) ON CONFLICT DO NOTHING',
                   v_t.tabla, v_cols, v_cols, v_t.tabla) USING v_t.filas;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_insertadas := v_insertadas || jsonb_build_object(v_t.tabla, v_n);
  END LOOP;
  RETURN jsonb_build_object('insertadas', v_insertadas);
END
$fn$;
`;

/** Crea la org sembrada (y habilita el catálogo) si no existe. */
export function construirSqlOrg() {
  return `INSERT INTO public.organizaciones (id, nombre, slug) VALUES (${literal(ORG_ID)}, ${literal(ORG_NOMBRE)}, ${literal(ORG_SLUG)})
  ON CONFLICT DO NOTHING;
INSERT INTO public.organizacion_features (id, organizacion_id, feature, habilitado)
  VALUES (${literal(idSeed("feature:catalogo"))}, ${literal(ORG_ID)}, 'CATALOGO_EJERCICIOS', true)
  ON CONFLICT DO NOTHING;
SELECT jsonb_build_object('org_id', id) AS resultado FROM public.organizaciones WHERE id = ${literal(ORG_ID)};`;
}

/** Inserta el plan en una sola consulta (transacción implícita) y devuelve las filas insertadas por tabla. */
export function construirSqlSiembra(plan) {
  return `${FUNCION_SIEMBRA}
SELECT pg_temp.seed_studio_dev(${literal(ORG_ID)}, ${jsonLiteral(plan.perfiles)}, ${jsonLiteral(plan.miembros ?? [])}, ${jsonLiteral(plan.tablas)}) AS resultado;`;
}

const FUNCION_BORRADO = String.raw`
CREATE OR REPLACE FUNCTION pg_temp.seed_studio_borrar(p_org uuid, p_ejecutar boolean)
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_ajenos int;
  v_tabla regclass;
  v_n bigint;
  v_tablas jsonb := '{}';
  v_usuarios bigint;
  v_pase int;
BEGIN
  SELECT count(*) INTO v_ajenos FROM public.organizacion_miembros
   WHERE organizacion_id = p_org AND perfil_id::text NOT LIKE '5eed1913-%';
  IF v_ajenos > 0 THEN
    RAISE EXCEPTION 'seed-studio: la org sembrada tiene % miembro(s) no sembrados; abortado sin borrar', v_ajenos;
  END IF;

  DROP TABLE IF EXISTS pg_temp._seed_tablas, pg_temp._seed_fks, pg_temp._seed_hechas;
  -- Toda tabla con organizacion_id (public y private): lo que vive en la org sembrada es sembrado.
  CREATE TEMP TABLE _seed_tablas AS
    SELECT c.oid::regclass AS tabla FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organizacion_id' AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('public', 'private') AND c.relname <> 'organizaciones';
  CREATE TEMP TABLE _seed_fks AS
    SELECT conrelid::regclass AS hijo, confrelid::regclass AS padre FROM pg_constraint
     WHERE contype = 'f' AND conrelid <> confrelid;
  CREATE TEMP TABLE _seed_hechas (tabla regclass PRIMARY KEY);

  FOR v_tabla IN SELECT tabla FROM _seed_tablas LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE organizacion_id = $1', v_tabla) INTO v_n USING p_org;
    IF v_n > 0 THEN v_tablas := v_tablas || jsonb_build_object(v_tabla::text, v_n); END IF;
  END LOOP;
  SELECT count(*) INTO v_usuarios FROM auth.users WHERE id::text LIKE '5eed1913-%';

  -- Dos pasadas: el CASCADE de auth.users → perfiles dispara triggers (auditoría, resúmenes) que
  -- escriben filas nuevas en la org; la segunda pasada las barre antes de borrar la organización.
  FOR v_pase IN 1..(CASE WHEN p_ejecutar THEN 2 ELSE 0 END) LOOP
    DELETE FROM _seed_hechas;
    -- Orden topológico: se borra una tabla cuando ninguna otra pendiente la referencia.
    LOOP
      SELECT t.tabla INTO v_tabla FROM _seed_tablas t
       WHERE t.tabla NOT IN (SELECT tabla FROM _seed_hechas)
         AND NOT EXISTS (SELECT 1 FROM _seed_fks f JOIN _seed_tablas h ON h.tabla = f.hijo
                          WHERE f.padre = t.tabla AND h.tabla NOT IN (SELECT tabla FROM _seed_hechas))
       ORDER BY t.tabla::text LIMIT 1;
      IF v_tabla IS NULL THEN
        EXIT WHEN NOT EXISTS (SELECT 1 FROM _seed_tablas WHERE tabla NOT IN (SELECT tabla FROM _seed_hechas));
        RAISE EXCEPTION 'seed-studio: ciclo de FK entre tablas con organizacion_id; abortado';
      END IF;
      EXECUTE format('DELETE FROM %s WHERE organizacion_id = $1', v_tabla) USING p_org;
      INSERT INTO _seed_hechas VALUES (v_tabla);
    END LOOP;
    -- Las cuentas sembradas: el CASCADE de auth.users → perfiles arrastra lo que cuelga de ellas.
    IF v_pase = 1 THEN DELETE FROM auth.users WHERE id::text LIKE '5eed1913-%'; END IF;
  END LOOP;
  IF p_ejecutar THEN DELETE FROM public.organizaciones WHERE id = p_org; END IF;

  RETURN jsonb_build_object('tablas', v_tablas, 'usuarios', v_usuarios, 'ejecutado', p_ejecutar);
END
$fn$;
`;

/** Borrado (o su plan en dry-run) en una sola transacción. */
export function construirSqlBorrado({ ejecutar }) {
  return `${FUNCION_BORRADO}
SELECT pg_temp.seed_studio_borrar(${literal(ORG_ID)}, ${ejecutar ? "true" : "false"}) AS resultado;`;
}

const contar = (plan) => {
  const filas = { "public.perfiles (a actualizar)": plan.perfiles.length, "public.organizacion_miembros": plan.miembros.length };
  for (const { tabla, filas: f } of plan.tablas) filas[tabla] = f.length;
  return filas;
};

/**
 * Orquesta la siembra. `consultarSql(sql)` devuelve el jsonb `resultado`;
 * `crearUsuarioAuth(usuario)` da de alta una cuenta con id fijo (Admin API).
 */
export async function ejecutarSiembra({ projectRef, ejecutar = false, hoy, consultarSql, crearUsuarioAuth }) {
  validarProyecto(projectRef);
  const lectura = await consultarSql(construirSqlLectura());
  const plan = construirPlan({ hoy, ejercicios: lectura.ejercicios });
  const { todos } = construirUsuarios();
  const existentes = new Set(lectura.usuarios_existentes);
  const faltantes = todos.filter((u) => !existentes.has(u.id));
  const resumen = { modo: "sembrar", ejecutado: ejecutar, plan: contar(plan), usuariosNuevos: faltantes.length, usuariosExistentes: existentes.size };
  if (!ejecutar) return resumen;

  if (lectura.emails_ajenos.length > 0) {
    throw new Error(`seed-studio: hay ${lectura.emails_ajenos.length} cuenta(s) @${DOMINIO_EMAIL} que no son sembradas; abortado.`);
  }
  if (lectura.slug_ocupado) throw new Error(`seed-studio: el slug ${ORG_SLUG} ya lo usa otra organización; abortado.`);
  if (!lectura.org_existe && !lectura.permitir_orgs) {
    throw new Error("seed-studio: dev no permite otra organización (private.plataforma_config.permitir_varias_organizaciones); abortado.");
  }
  await consultarSql(construirSqlOrg());
  for (const usuario of faltantes) await crearUsuarioAuth({ ...usuario, organizacionId: ORG_ID });
  const resultado = await consultarSql(construirSqlSiembra(plan));
  return { ...resumen, insertadas: resultado.insertadas };
}

export async function ejecutarBorrado({ projectRef, ejecutar = false, consultarSql }) {
  validarProyecto(projectRef);
  const resultado = await consultarSql(construirSqlBorrado({ ejecutar }));
  return { modo: "borrar", ...resultado };
}

export function parsearArgs(argv, env = {}) {
  const opciones = { ejecutar: false, borrar: false, projectRef: env.SUPABASE_PROJECT_REF, hoy: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--execute") opciones.ejecutar = true;
    else if (arg === "--borrar") opciones.borrar = true;
    else if (arg === "--project-ref") opciones.projectRef = argv[++i];
    else if (arg === "--hoy") opciones.hoy = argv[++i];
    else throw new Error(`seed-studio: argumento desconocido ${arg}`);
  }
  return opciones;
}

export function crearClientesSupabase({ projectRef, accessToken, serviceRoleKey, password, fetchImpl = fetch }) {
  validarProyecto(projectRef);
  return {
    async consultarSql(sql) {
      if (!accessToken) throw new Error("seed-studio: falta SUPABASE_ACCESS_TOKEN.");
      const res = await fetchImpl(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: sql }),
      });
      const cuerpo = await res.text();
      if (!res.ok) throw new Error(`seed-studio: Management API ${res.status}: ${cuerpo.slice(0, 500)}`);
      const filas = JSON.parse(cuerpo);
      const resultado = (Array.isArray(filas) ? filas : []).map((f) => f?.resultado).filter(Boolean).at(-1);
      if (!resultado) throw new Error("seed-studio: respuesta SQL sin resultado.");
      return typeof resultado === "string" ? JSON.parse(resultado) : resultado;
    },
    async crearUsuarioAuth(usuario) {
      validarServiceKey(serviceRoleKey, projectRef);
      const res = await fetchImpl(`https://${projectRef}.supabase.co/auth/v1/admin/users`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(serviceRoleKey.startsWith("sb_secret_")
            ? { apikey: serviceRoleKey }
            : { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey }),
        },
        body: JSON.stringify({
          id: usuario.id,
          email: usuario.email,
          ...(password ? { password } : {}),
          email_confirm: true,
          app_metadata: { rol: usuario.rol, organizacion_id: usuario.organizacionId },
          user_metadata: {
            nombre_completo: usuario.nombre,
            ...(usuario.sexo ? { sexo: usuario.sexo } : {}),
            ...(usuario.peso ? { peso_corporal_kg: usuario.peso } : {}),
          },
        }),
      });
      if (!res.ok) {
        throw new Error(`seed-studio: Admin API ${res.status} al crear ${usuario.email}: ${(await res.text()).slice(0, 300)}`);
      }
    },
  };
}

function imprimir(resumen) {
  const modo = resumen.ejecutado ? "EJECUTADO" : "DRY-RUN (sin cambios; usar --execute)";
  console.log(`seed-studio ${PROYECTO_DEV} · ${resumen.modo}: ${modo}`);
  if (resumen.modo === "borrar") {
    const tablas = Object.entries(resumen.tablas).sort(([a], [b]) => a.localeCompare(b));
    if (tablas.length === 0) console.log("  (sin filas en la org sembrada)");
    for (const [tabla, n] of tablas) console.log(`  ${tabla}: ${n}`);
    console.log(`  auth.users (${PREFIJO_ID}-*): ${resumen.usuarios}`);
    return;
  }
  console.log(`  cuentas: ${resumen.usuariosNuevos} a crear, ${resumen.usuariosExistentes} ya existen`);
  for (const [tabla, n] of Object.entries(resumen.plan)) {
    const hechas = resumen.insertadas ? ` (insertadas ahora: ${resumen.insertadas[tabla] ?? resumen.insertadas["public.perfiles (actualizados)"] ?? 0})` : "";
    console.log(`  ${tabla}: ${n}${hechas}`);
  }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opciones = parsearArgs(argv, env);
  validarProyecto(opciones.projectRef);
  if (opciones.ejecutar && !opciones.borrar) validarServiceKey(env.SUPABASE_SERVICE_ROLE_KEY, opciones.projectRef);
  const clientes = crearClientesSupabase({
    projectRef: opciones.projectRef,
    accessToken: env.SUPABASE_ACCESS_TOKEN,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    password: env.SEED_DEV_PASSWORD,
  });
  const hoy = opciones.hoy ?? new Date().toISOString().slice(0, 10);
  const resumen = opciones.borrar
    ? await ejecutarBorrado({ ...opciones, ...clientes })
    : await ejecutarSiembra({ ...opciones, hoy, ...clientes });
  imprimir(resumen);
  return resumen;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
