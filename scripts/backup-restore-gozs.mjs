#!/usr/bin/env node
// ============================================================================
// GOZS · Respaldo recuperable verificado (ADR-005, issue #64)
//
//   node scripts/backup-restore-gozs.mjs export  <snapshot.json>
//   node scripts/backup-restore-gozs.mjs verify  <snapshot.json>
//   node scripts/backup-restore-gozs.mjs restore <snapshot.json>
//
// Requiere NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.
//
// - export:  lee las tablas de GOZS (service_role) y escribe un snapshot JSON con
//            conteo y sha256 por tabla.
// - verify:  comprueba checksums, ids únicos e integridad referencial del snapshot.
// - restore: verifica el snapshot, lo inserta con la RPC restaurar_filas_respaldo
//            (idempotente: ON CONFLICT (id) DO NOTHING) y relee la base para
//            confirmar que cada fila quedó idéntica.
//
// perfiles.id referencia auth.users: los usuarios de Auth deben existir en el
// proyecto destino antes de restaurar (el respaldo de Auth lo hace Supabase).
// ============================================================================

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const FORMATO_SNAPSHOT = "gozs-backup";
export const VERSION_SNAPSHOT = 1;

/**
 * Tablas en orden de restauración (padres antes que hijos) con sus FK hacia
 * otras tablas de public. Debe coincidir con pg_constraint: lo comprueba
 * src/__tests__/backup-restore-gozs.spec.ts. Una tabla nueva o una FK nueva
 * obliga a actualizar esta lista (y la de restaurar_filas_respaldo).
 */
export const TABLAS = [
  // GOZS-1763 (ADR-008): organizaciones va primero porque las tablas de negocio la referencian.
  // Opcionales: el prod de hoy no tiene la migración de la fundación hasta el pase a main.
  { nombre: "organizaciones", fks: {}, opcional: true },
  { nombre: "organizacion_features", fks: { organizacion_id: "organizaciones" }, opcional: true },
  // platform_admins solo referencia auth.users.
  { nombre: "platform_admins", fks: {}, opcional: true },
  { nombre: "perfiles", fks: { profesor_asignado_id: "perfiles", profesor_apoyo_id: "perfiles" } },
  { nombre: "organizacion_miembros", fks: { perfil_id: "perfiles", organizacion_id: "organizaciones" }, opcional: true },
  // GOZS-1766: invitaciones por mail con rol y avisos de alta al head coach.
  {
    nombre: "invitaciones",
    fks: {
      organizacion_id: "organizaciones",
      profesor_asignado_id: "perfiles",
      invitado_por: "perfiles",
      aceptada_por: "perfiles",
    },
    opcional: true,
  },
  {
    nombre: "avisos_alta_alumno",
    fks: { organizacion_id: "organizaciones", destinatario_id: "perfiles", coach_id: "perfiles", alumno_id: "perfiles" },
    opcional: true,
  },
  // GOZS-1767: pedidos de baja de head coach y sus votos (historial de la decisión).
  {
    nombre: "bajas_head_coach",
    fks: { organizacion_id: "organizaciones", afectado_id: "perfiles", solicitante_id: "perfiles" },
    opcional: true,
  },
  {
    nombre: "bajas_head_coach_votos",
    fks: { baja_id: "bajas_head_coach", organizacion_id: "organizaciones", votante_id: "perfiles" },
    opcional: true,
  },
  { nombre: "ejercicios", fks: { organizacion_id: "organizaciones", creado_por: "perfiles" } },
  { nombre: "ejercicios_relaciones", fks: { ejercicio_id: "ejercicios", relacionado_id: "ejercicios" } },
  { nombre: "ejercicios_escaleras_progresion", fks: {} },
  { nombre: "ejercicios_sustitutos_molestia", fks: {} },
  { nombre: "ejercicios_avisos_bloque", fks: {} },
  {
    nombre: "planes_entrenamiento",
    fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", plan_origen_id: "planes_entrenamiento", profesor_id: "perfiles" },
  },
  { nombre: "dias_rutina", fks: { organizacion_id: "organizaciones", plan_id: "planes_entrenamiento" } },
  { nombre: "ejercicios_en_rutina", fks: { organizacion_id: "organizaciones", dia_id: "dias_rutina", ejercicio_id: "ejercicios" } },
  // GOZS-1855: ejercicios que un coach destacó para un alumno (Ficha · Ejercicios por día).
  {
    nombre: "ejercicios_destacados",
    fks: { organizacion_id: "organizaciones", entrenador_id: "perfiles", alumno_id: "perfiles", ejercicio_id: "ejercicios" },
    opcional: true,
  },
  { nombre: "registro_sesiones", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", dia_id: "dias_rutina", dia_sugerido_id: "dias_rutina" } },
  {
    nombre: "registro_series",
    fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", ejercicio_id: "ejercicios", sesion_id: "registro_sesiones" },
  },
  { nombre: "conversaciones", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", responsable_id: "perfiles" } },
  { nombre: "mensajes", fks: { organizacion_id: "organizaciones", conversacion_id: "conversaciones", remitente_id: "perfiles" } },
  { nombre: "push_suscripciones", fks: { usuario_id: "perfiles" } },
  { nombre: "push_cola", fks: { destinatario_id: "perfiles", mensaje_id: "mensajes", sesion_id: "registro_sesiones" } },
  {
    nombre: "alumno_historial_dolor",
    fks: { organizacion_id: "organizaciones",
      alumno_id: "perfiles",
      ejercicio_en_rutina_id: "ejercicios_en_rutina",
      ejercicio_id: "ejercicios",
      sesion_id: "registro_sesiones",
    },
  },
  {
    nombre: "alertas_entrenador",
    fks: { organizacion_id: "organizaciones",
      alumno_id: "perfiles",
      ejercicio_id: "ejercicios",
      profesor_id: "perfiles",
      reporte_dolor_id: "alumno_historial_dolor",
      resuelto_por: "perfiles",
      serie_id: "registro_series",
    },
  },
  { nombre: "alumno_cuestionario_inicial", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles" } },
  // GOZS-1854: qué días y a qué hora entrena cada alumno (dice cuándo no está en su casa).
  { nombre: "alumno_dias_entreno", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles" }, opcional: true },
  { nombre: "feriados", fks: {} },
  { nombre: "errores_app", fks: { usuario_id: "perfiles" } },
  { nombre: "planes_membresia", fks: { organizacion_id: "organizaciones" } },
  { nombre: "planes_membresia_precios", fks: { organizacion_id: "organizaciones", plan_membresia_id: "planes_membresia", creado_por: "perfiles" } },
  { nombre: "planes_precios_aplicacion", fks: { organizacion_id: "organizaciones", precio_id: "planes_membresia_precios" } },
  { nombre: "contrataciones", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", plan_membresia_id: "planes_membresia" } },
  { nombre: "alumno_actividades", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles" } },
  { nombre: "cobros", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", contratacion_id: "contrataciones" } },
  {
    nombre: "pagos",
    fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", confirmado_por: "perfiles", contratacion_id: "contrataciones", cobro_id: "cobros" },
  },
  // GOZS-1853: avisos de «Actividad» que cada persona descartó en Inicio (después de pagos por pago_id, GOZS-1871).
  {
    nombre: "actividad_descartes",
    fks: { organizacion_id: "organizaciones", usuario_id: "perfiles", sesion_id: "registro_sesiones", pago_id: "pagos" },
    opcional: true,
  },
  { nombre: "auditoria_cambios", fks: { organizacion_id: "organizaciones", autorizado_por: "perfiles", usuario_id: "perfiles" } },
  {
    nombre: "sustituciones_ejercicios",
    fks: { organizacion_id: "organizaciones",
      ejercicio_en_rutina_id: "ejercicios_en_rutina",
      ejercicio_original_id: "ejercicios",
      ejercicio_sustituto_id: "ejercicios",
      plan_id: "planes_entrenamiento",
      reporte_dolor_id: "alumno_historial_dolor",
      responsable_id: "perfiles",
    },
  },
  { nombre: "clases_horario", fks: { organizacion_id: "organizaciones" } },
  { nombre: "clases_fijas", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", horario_id: "clases_horario" } },
  { nombre: "clases", fks: { organizacion_id: "organizaciones", horario_id: "clases_horario" } },
  { nombre: "clases_profesores", fks: { organizacion_id: "organizaciones", clase_id: "clases", profesor_id: "perfiles" } },
  { nombre: "reservas", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles", clase_id: "clases" } },
  { nombre: "feedback_clase", fks: { organizacion_id: "organizaciones", reserva_id: "reservas" } },
  // GOZS-1705: sparring de alumnos de Boxeo, una fila por reserva.
  { nombre: "sparring_box", fks: { organizacion_id: "organizaciones", reserva_id: "reservas", alumno_id: "perfiles" } },
  // GOZS-1706: mensajes predeterminados del chat de Studio, por entrenador.
  { nombre: "mensajes_predeterminados", fks: { organizacion_id: "organizaciones", entrenador_id: "perfiles" } },
  { nombre: "logros_racha", fks: { organizacion_id: "organizaciones", alumno_id: "perfiles" } },
  { nombre: "consentimientos_datos", fks: {} },
  {
    nombre: "planes_compartidos",
    fks: { organizacion_id: "organizaciones", plan_id: "planes_entrenamiento", profesor_id: "perfiles", compartido_por: "perfiles" },
  },  // GOZS-1436: Web Vitals sin datos personales (retención 90 días).
  { nombre: "web_vitals", fks: {} },
  // GOZS-1590: disposición del canvas de la ficha, una fila por entrenador (FK solo a auth.users).
  { nombre: "canvas_layout_entrenador", fks: {} },
];

/** JSON estable: claves ordenadas, para que el hash no dependa del orden de columnas. */
export function canonico(valor) {
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`;
  if (valor !== null && typeof valor === "object") {
    const claves = Object.keys(valor).sort();
    return `{${claves.map((k) => `${JSON.stringify(k)}:${canonico(valor[k])}`).join(",")}}`;
  }
  return JSON.stringify(valor);
}

function porId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function hashFilas(filas) {
  return createHash("sha256").update(canonico([...filas].sort(porId))).digest("hex");
}

/**
 * @param fuente { leerTabla(nombre) => Promise<filas[] | null> } — null si la tabla no existe.
 */
export async function exportarSnapshot(fuente) {
  const tablas = {};
  const omitidas = [];
  for (const { nombre, opcional } of TABLAS) {
    const filas = await fuente.leerTabla(nombre);
    if (filas === null) {
      if (!opcional) throw new Error(`La tabla ${nombre} no existe en el origen`);
      omitidas.push(nombre);
      continue;
    }
    const ordenadas = [...filas].sort(porId);
    tablas[nombre] = { total: ordenadas.length, sha256: hashFilas(ordenadas), filas: ordenadas };
  }
  return {
    formato: FORMATO_SNAPSHOT,
    version: VERSION_SNAPSHOT,
    generado_at: new Date().toISOString(),
    tablas,
    omitidas,
  };
}

/** Checksums, ids únicos e integridad referencial dentro del snapshot. */
export function verificarSnapshot(snapshot) {
  const errores = [];
  if (snapshot?.formato !== FORMATO_SNAPSHOT || snapshot?.version !== VERSION_SNAPSHOT) {
    return { ok: false, errores: [`Formato de snapshot no soportado`] };
  }

  const ids = {};
  for (const { nombre, opcional } of TABLAS) {
    const tabla = snapshot.tablas?.[nombre];
    if (!tabla) {
      if (!opcional) errores.push(`${nombre}: falta en el snapshot`);
      continue;
    }
    if (tabla.filas.length !== tabla.total) {
      errores.push(`${nombre}: ${tabla.filas.length} filas, se esperaban ${tabla.total}`);
    }
    if (hashFilas(tabla.filas) !== tabla.sha256) errores.push(`${nombre}: sha256 no coincide`);
    ids[nombre] = new Set(tabla.filas.map((f) => f.id));
    if (ids[nombre].size !== tabla.filas.length) errores.push(`${nombre}: ids duplicados`);
  }

  for (const { nombre, fks } of TABLAS) {
    const tabla = snapshot.tablas?.[nombre];
    if (!tabla) continue;
    for (const [columna, referida] of Object.entries(fks)) {
      const destino = ids[referida];
      for (const fila of tabla.filas) {
        const valor = fila[columna];
        if (valor === null || valor === undefined) continue;
        if (!destino?.has(valor)) {
          errores.push(`${nombre}.${columna}=${valor} no existe en ${referida} (fila ${fila.id})`);
        }
      }
    }
  }

  return { ok: errores.length === 0, errores };
}

/** Ordena filas con FK a su misma tabla para que el padre se inserte antes que el hijo. */
export function ordenarAutoReferencias(filas, columnas) {
  if (columnas.length === 0) return filas;
  const ids = new Set(filas.map((f) => f.id));
  const colocadas = new Set();
  const resultado = [];
  let pendientes = filas;
  while (pendientes.length > 0) {
    const listas = pendientes.filter((f) =>
      columnas.every((c) => f[c] == null || f[c] === f.id || !ids.has(f[c]) || colocadas.has(f[c]))
    );
    if (listas.length === 0) throw new Error("Ciclo de auto-referencias en el snapshot");
    for (const f of listas) {
      colocadas.add(f.id);
      resultado.push(f);
    }
    pendientes = pendientes.filter((f) => !colocadas.has(f.id));
  }
  return resultado;
}

/**
 * Columnas NOT NULL agregadas después de un respaldo: `restaurar_filas_respaldo` inserta con
 * jsonb_populate_recordset, que manda NULL (no el DEFAULT) por cada clave que falta.
 */
const VALORES_POR_DEFECTO = {
  dias_rutina: { repetible: false }, // GOZS-1711
};

const conValoresPorDefecto = (nombre, filas) =>
  VALORES_POR_DEFECTO[nombre] ? filas.map((f) => ({ ...VALORES_POR_DEFECTO[nombre], ...f })) : filas;

/**
 * Restaura un snapshot verificado. Idempotente: las filas existentes no se pisan.
 * @param destino { restaurarFilas(nombre, filas) => Promise<number> } — devuelve filas insertadas.
 */
export async function restaurarSnapshot(destino, snapshot, { tamanoLote = 500 } = {}) {
  const verificacion = verificarSnapshot(snapshot);
  if (!verificacion.ok) {
    throw new Error(`Snapshot inválido:\n- ${verificacion.errores.join("\n- ")}`);
  }

  const insertadas = {};
  for (const { nombre, fks } of TABLAS) {
    const tabla = snapshot.tablas[nombre];
    if (!tabla) continue;
    const autoRefs = Object.entries(fks).filter(([, ref]) => ref === nombre).map(([col]) => col);
    const filas = conValoresPorDefecto(nombre, ordenarAutoReferencias(tabla.filas, autoRefs));
    insertadas[nombre] = 0;
    for (let i = 0; i < filas.length; i += tamanoLote) {
      insertadas[nombre] += await destino.restaurarFilas(nombre, filas.slice(i, i + tamanoLote));
    }
  }
  return insertadas;
}

/** Relee el destino y confirma que cada fila del snapshot existe y es idéntica. */
export async function verificarRestauracion(fuente, snapshot) {
  const errores = [];
  for (const { nombre } of TABLAS) {
    const tabla = snapshot.tablas[nombre];
    if (!tabla) continue;
    const actuales = await fuente.leerTabla(nombre);
    if (actuales === null) {
      errores.push(`${nombre}: no existe en el destino`);
      continue;
    }
    const porIdActual = new Map(actuales.map((f) => [f.id, canonico(f)]));
    for (const fila of conValoresPorDefecto(nombre, tabla.filas)) {
      const actual = porIdActual.get(fila.id);
      if (actual === undefined) errores.push(`${nombre}: falta la fila ${fila.id}`);
      else if (actual !== canonico(fila)) errores.push(`${nombre}: la fila ${fila.id} difiere del snapshot`);
    }
  }
  return { ok: errores.length === 0, errores };
}

// ============================================================================
// Adaptador Supabase (service_role) y CLI
// ============================================================================

const TABLA_INEXISTENTE = new Set(["42P01", "PGRST205"]);

export function crearAdaptadorSupabase(supabase, { tamanoPagina = 1000 } = {}) {
  return {
    async leerTabla(nombre) {
      const filas = [];
      for (let desde = 0; ; desde += tamanoPagina) {
        const { data, error } = await supabase
          .from(nombre)
          .select("*")
          .order("id")
          .range(desde, desde + tamanoPagina - 1);
        if (error) {
          if (TABLA_INEXISTENTE.has(error.code)) return null;
          throw new Error(`Error leyendo ${nombre}: ${error.message}`);
        }
        filas.push(...data);
        if (data.length < tamanoPagina) return filas;
      }
    },
    async restaurarFilas(nombre, filas) {
      const { data, error } = await supabase.rpc("restaurar_filas_respaldo", {
        p_tabla: nombre,
        p_filas: filas,
      });
      if (error) throw new Error(`Error restaurando ${nombre}: ${error.message}`);
      return data;
    },
  };
}

function resumen(snapshot) {
  return Object.entries(snapshot.tablas)
    .map(([nombre, t]) => `  ${nombre.padEnd(26)} ${String(t.total).padStart(6)}`)
    .join("\n");
}

async function main([comando, archivo]) {
  if (!["export", "verify", "restore"].includes(comando) || !archivo) {
    console.error("Uso: node scripts/backup-restore-gozs.mjs <export|verify|restore> <snapshot.json>");
    return 2;
  }

  if (comando === "verify") {
    const snapshot = JSON.parse(await readFile(archivo, "utf-8"));
    const { ok, errores } = verificarSnapshot(snapshot);
    console.log(ok ? `Snapshot válido:\n${resumen(snapshot)}` : `Snapshot inválido:\n- ${errores.join("\n- ")}`);
    return ok ? 0 : 1;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY");
    return 2;
  }
  const { createClient } = await import("@supabase/supabase-js");
  const adaptador = crearAdaptadorSupabase(
    createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  );

  if (comando === "export") {
    const snapshot = await exportarSnapshot(adaptador);
    await writeFile(archivo, JSON.stringify(snapshot, null, 2));
    console.log(`Respaldo escrito en ${archivo}:\n${resumen(snapshot)}`);
    if (snapshot.omitidas.length) console.log(`Omitidas (no existen): ${snapshot.omitidas.join(", ")}`);
    return 0;
  }

  const snapshot = JSON.parse(await readFile(archivo, "utf-8"));
  const insertadas = await restaurarSnapshot(adaptador, snapshot);
  const { ok, errores } = await verificarRestauracion(adaptador, snapshot);
  for (const [nombre, n] of Object.entries(insertadas)) {
    console.log(`  ${nombre.padEnd(26)} ${String(n).padStart(6)} insertadas`);
  }
  console.log(ok ? "Restauración verificada." : `Restauración con diferencias:\n- ${errores.join("\n- ")}`);
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (codigo) => process.exit(codigo),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
  );
}
