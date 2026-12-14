#!/usr/bin/env node
// ============================================================================
// GOZS-1482 · Recuperar rutinas desde un respaldo de producción (pg_dump plano)
//
//   node scripts/restaurar-rutinas-respaldo.mjs <restored.sql> --destino-ref <ref> [--aplicar]
//        [--entrenadores a@x.com,b@y.com] [--rutinas "Fuerza + potencia MMA,FER 5 DIAS%"]
//
// Requiere SUPABASE_DB_URL (base destino) y psql en el PATH. Herramienta descartable: la corre
// .github/workflows/restore-rutinas-production.yml en el environment `production`.
//
// 1. Lee del dump solo los bloques COPY de public que hacen falta (perfiles: id/email/rol;
//    planes, días, ejercicios en rutina, ejercicios usados, planes compartidos y el historial:
//    sesiones, series, molestias y sustituciones). auth.users no se lee: perfiles.email se
//    sincroniza desde Auth. --rutinas limita por nombre (patrones ILIKE); el historial sigue al filtro.
// 2. Arma un .sql con BEGIN, la carga en tablas temporales, scripts/restaurar-rutinas-respaldo.sql
//    y ROLLBACK (dry-run, por defecto) o COMMIT (--aplicar).
// 3. Lo corre con psql: la URL va por variables PG* (nunca por argv) y el reporte sale por stdout
//    con los emails enmascarados (los logs de Actions de un repo público son públicos).
// ============================================================================

import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
export const RUTA_SQL_RESTAURAR = path.join(DIR, "restaurar-rutinas-respaldo.sql");

/** Tablas cuyas filas se cargan; `null` = todas las columnas. */
export const TABLAS_FILAS = {
  perfiles: ["id", "email", "rol"],
  planes_entrenamiento: null,
  dias_rutina: null,
  ejercicios_en_rutina: null,
  ejercicios: null,
  planes_compartidos: null,
  registro_sesiones: null,
  registro_series: null,
  alumno_historial_dolor: null,
  sustituciones_ejercicios: null,
};

/** Tablas de historial: se cuenta su volumen en el respaldo (alertas_entrenador no se restaura). */
export const TABLAS_HISTORIAL = [
  "registro_sesiones",
  "registro_series",
  "sustituciones_ejercicios",
  "alumno_historial_dolor",
  "alertas_entrenador",
];

const TAG = "$gozs1482$";
const RE_COPY = /^COPY public\.("?)([a-z_][a-z0-9_]*)\1 \((.*)\) FROM stdin;$/;

/** Decodifica un campo del formato texto de COPY (`\N` = NULL, escapes con barra invertida). */
export function decodificarCampoCopy(raw) {
  if (raw === "\\N") return null;
  if (!raw.includes("\\")) return raw;
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = raw[++i];
    if (n === undefined) break;
    const simples = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
    if (n in simples) {
      out += simples[n];
    } else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(raw[i + 1] ?? "")) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (n === "x" && /[0-9a-fA-F]/.test(raw[i + 1] ?? "")) {
      let hex = raw[++i];
      if (/[0-9a-fA-F]/.test(raw[i + 1] ?? "")) hex += raw[++i];
      out += String.fromCharCode(parseInt(hex, 16));
    } else {
      out += n;
    }
  }
  return out;
}

function columnasCopy(lista) {
  return lista.split(", ").map((c) => c.replace(/^"(.*)"$/, "$1").replace(/""/g, '"'));
}

/**
 * Recorre las líneas del dump y devuelve las filas de TABLAS_FILAS, el volumen de TABLAS_HISTORIAL
 * y las sesiones por alumno. Solo conserva los ejercicios que usa alguna rutina o el historial.
 * @param {AsyncIterable<string> | Iterable<string>} lineas
 */
export async function extraerDelDump(lineas) {
  /** @type {Record<string, Record<string, string | null>[]>} */
  const filas = Object.fromEntries(Object.keys(TABLAS_FILAS).map((t) => [t, []]));
  /** @type {Record<string, number>} */
  const historial = Object.fromEntries(TABLAS_HISTORIAL.map((t) => [t, 0]));
  /** @type {Record<string, number>} */
  const sesionesPorAlumno = {};

  let actual = null;
  for await (const linea of lineas) {
    if (!actual) {
      const m = RE_COPY.exec(linea);
      if (m && (m[2] in TABLAS_FILAS || TABLAS_HISTORIAL.includes(m[2]))) {
        actual = { tabla: m[2], columnas: columnasCopy(m[3]) };
      }
      continue;
    }
    if (linea === "\\.") {
      actual = null;
      continue;
    }
    const { tabla, columnas } = actual;
    if (TABLAS_HISTORIAL.includes(tabla)) {
      historial[tabla] += 1;
      if (tabla === "registro_sesiones") {
        const idx = columnas.indexOf("alumno_id");
        const alumno = idx >= 0 ? decodificarCampoCopy(linea.split("\t")[idx]) : null;
        if (alumno) sesionesPorAlumno[alumno] = (sesionesPorAlumno[alumno] ?? 0) + 1;
      }
      if (!(tabla in TABLAS_FILAS)) continue;
    }
    const valores = linea.split("\t");
    if (valores.length !== columnas.length) {
      throw new Error(`COPY public.${tabla}: ${valores.length} campos para ${columnas.length} columnas`);
    }
    const permitidas = TABLAS_FILAS[tabla];
    const fila = {};
    columnas.forEach((col, i) => {
      if (!permitidas || permitidas.includes(col)) fila[col] = decodificarCampoCopy(valores[i]);
    });
    filas[tabla].push(fila);
  }
  if (actual) throw new Error(`COPY public.${actual.tabla} sin terminador \\.`);

  const usados = new Set(
    [
      ...filas.ejercicios_en_rutina.map((f) => f.ejercicio_id),
      ...filas.registro_series.map((f) => f.ejercicio_id),
      ...filas.alumno_historial_dolor.map((f) => f.ejercicio_id),
      ...filas.sustituciones_ejercicios.flatMap((f) => [f.ejercicio_original_id, f.ejercicio_sustituto_id]),
    ].filter(Boolean),
  );
  filas.ejercicios = filas.ejercicios.filter((f) => usados.has(f.id));
  return { filas, historial, sesionesPorAlumno };
}

function literalJson(valor) {
  const json = JSON.stringify(valor);
  if (json.includes(TAG)) throw new Error(`El respaldo contiene el delimitador ${TAG}`);
  return `${TAG}${json}${TAG}::jsonb`;
}

/**
 * SQL de carga en tablas temporales (rr_src, rr_historial, rr_sesiones_alumno, rr_entrenadores, rr_rutinas).
 * @param {Awaited<ReturnType<typeof extraerDelDump>>} extraccion
 * @param {string[]} entrenadores emails a los que se limita la restauración (vacío = todos)
 * @param {string[]} rutinas patrones ILIKE sobre el nombre de la rutina (vacío = todas)
 */
export function armarCarga(extraccion, entrenadores = [], rutinas = []) {
  const src = Object.entries(extraccion.filas).flatMap(([tabla, lista]) => lista.map((fila) => ({ tabla, fila })));
  const sesiones = Object.entries(extraccion.sesionesPorAlumno).map(([alumno_id, n]) => ({ alumno_id, n }));
  const historial = Object.entries(extraccion.historial).map(([tabla, n]) => ({ tabla, n }));
  const emails = entrenadores.map((e) => e.trim().toLowerCase()).filter(Boolean);
  const patrones = rutinas.map((r) => r.trim()).filter(Boolean);
  return [
    "CREATE TEMP TABLE rr_src (tabla text NOT NULL, fila jsonb NOT NULL) ON COMMIT DROP;",
    `INSERT INTO rr_src SELECT x->>'tabla', x->'fila' FROM jsonb_array_elements(${literalJson(src)}) x;`,
    "CREATE TEMP TABLE rr_historial (tabla text NOT NULL, n bigint NOT NULL) ON COMMIT DROP;",
    `INSERT INTO rr_historial SELECT x->>'tabla', (x->>'n')::bigint FROM jsonb_array_elements(${literalJson(historial)}) x;`,
    "CREATE TEMP TABLE rr_sesiones_alumno (alumno_id uuid NOT NULL, n bigint NOT NULL) ON COMMIT DROP;",
    `INSERT INTO rr_sesiones_alumno SELECT (x->>'alumno_id')::uuid, (x->>'n')::bigint FROM jsonb_array_elements(${literalJson(sesiones)}) x;`,
    "CREATE TEMP TABLE rr_entrenadores (email text NOT NULL) ON COMMIT DROP;",
    `INSERT INTO rr_entrenadores SELECT x #>> '{}' FROM jsonb_array_elements(${literalJson(emails)}) x;`,
    "CREATE TEMP TABLE rr_rutinas (patron text NOT NULL) ON COMMIT DROP;",
    `INSERT INTO rr_rutinas SELECT x #>> '{}' FROM jsonb_array_elements(${literalJson(patrones)}) x;`,
    "",
  ].join("\n");
}

/** SQL completo de una corrida: una transacción que termina en ROLLBACK salvo `aplicar`. */
export function armarCorrida(carga, sqlRestaurar, aplicar) {
  return [
    "BEGIN;",
    carga,
    sqlRestaurar,
    "SELECT seccion, detalle FROM rr_reporte ORDER BY orden, clave, detalle;",
    aplicar ? "COMMIT;" : "ROLLBACK;",
    "",
  ].join("\n");
}

/** Ref del proyecto Supabase de una URL de Postgres (pooler `postgres.<ref>` o host `db.<ref>.supabase.co`). */
export function refDeUrl(url) {
  const u = new URL(url);
  const usuario = decodeURIComponent(u.username);
  const porUsuario = /^[^.]+\.([a-z0-9]{20})$/.exec(usuario);
  if (porUsuario) return porUsuario[1];
  const porHost = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname);
  return porHost ? porHost[1] : null;
}

/** Variables PG* para psql a partir de la URL (las credenciales no van por argv). */
export function entornoPg(url) {
  const u = new URL(url);
  const env = {
    PGHOST: u.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres",
  };
  const ssl = u.searchParams.get("sslmode");
  if (ssl) env.PGSSLMODE = ssl;
  return env;
}

function leerArgs(argv) {
  const args = { dump: null, destinoRef: null, aplicar: false, entrenadores: [], rutinas: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--aplicar") args.aplicar = true;
    else if (a === "--destino-ref") args.destinoRef = argv[++i];
    else if (a === "--entrenadores") args.entrenadores = (argv[++i] ?? "").split(",");
    else if (a === "--rutinas") args.rutinas = (argv[++i] ?? "").split(",");
    else if (!args.dump) args.dump = a;
    else throw new Error(`Argumento desconocido: ${a}`);
  }
  return args;
}

async function main() {
  const args = leerArgs(process.argv.slice(2));
  const url = process.env.SUPABASE_DB_URL;
  if (!args.dump || !args.destinoRef || !url) {
    console.error("Uso: SUPABASE_DB_URL=... node scripts/restaurar-rutinas-respaldo.mjs <restored.sql> --destino-ref <ref> [--aplicar] [--entrenadores a,b] [--rutinas p1,p2]");
    process.exit(2);
  }
  const ref = refDeUrl(url);
  if (ref !== args.destinoRef) {
    console.error(`ERROR: SUPABASE_DB_URL apunta a ${ref ?? "un proyecto desconocido"}, no a ${args.destinoRef}. No se toca nada.`);
    process.exit(1);
  }

  const lineas = createInterface({ input: createReadStream(args.dump, "utf8"), crlfDelay: Infinity });
  const extraccion = await extraerDelDump(lineas);
  console.log(
    `Respaldo: ${extraccion.filas.planes_entrenamiento.length} planes, ${extraccion.filas.dias_rutina.length} días, ` +
      `${extraccion.filas.ejercicios_en_rutina.length} ejercicios en rutina, ${extraccion.filas.perfiles.length} perfiles.`,
  );
  console.log(`Destino: ${ref} · modo: ${args.aplicar ? "EJECUCIÓN REAL (COMMIT)" : "dry-run (ROLLBACK)"}`);

  const dir = await mkdtemp(path.join(tmpdir(), "gozs-1482-"));
  try {
    const archivo = path.join(dir, "corrida.sql");
    const sql = armarCorrida(armarCarga(extraccion, args.entrenadores, args.rutinas), await readFile(RUTA_SQL_RESTAURAR, "utf8"), args.aplicar);
    await writeFile(archivo, sql, { mode: 0o600 });
    const r = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-P", "pager=off", "-f", archivo], {
      env: { ...process.env, ...entornoPg(url), SUPABASE_DB_URL: "" },
      stdio: "inherit",
    });
    if (r.status !== 0) {
      console.error(`ERROR: psql terminó con código ${r.status}; la transacción no se confirmó.`);
      process.exit(r.status ?? 1);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
