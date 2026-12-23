#!/usr/bin/env node
/**
 * scripts/check-supabase-migrations.mjs
 * Verifica que todas las migraciones versionadas en supabase/migrations/
 * estén aplicadas en la base de datos destino antes de desplegar a producción.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(here, "..", "supabase", "migrations");
export const X1_MIGRATION_VERSION = "20261016100000";

/** Lista las migraciones locales `.sql` ordenadas por versión. */
export function listarVersionesLocales(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  if (!existsSync(migrationsDir)) {
    throw new Error(`No existe el directorio de migraciones: ${migrationsDir}`);
  }
  return readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => ({
      version: file.split("_")[0] ?? file,
      file,
    }));
}

function normalizarFilaJson(entry) {
  if (!entry || typeof entry !== "object") return null;
  const local = String(entry.local ?? entry.Local ?? "").trim();
  const remote = String(entry.remote ?? entry.Remote ?? "").trim();
  if (!local && !remote) return null;
  return { local, remote };
}

/**
 * Parsea la salida de `supabase migration list` en formato JSON (array o NDJSON)
 * o tabla de texto (`Local | Remote | Time (UTC)`). Falla cerrado si está vacía.
 */
export function parsearSalidaMigrationList(rawOutput) {
  const texto = String(rawOutput ?? "").trim();
  if (!texto) {
    throw new Error("La salida de `supabase migration list` está vacía.");
  }

  // 1. Intentar formato JSON (array o NDJSON)
  if (texto.startsWith("[") || texto.startsWith("{")) {
    try {
      const parsed = JSON.parse(texto);
      // CLI v3 emite { migrations: [...], message, target }; stream-json: { data: { migrations } }
      const envuelto = parsed?.migrations ?? parsed?.data?.migrations;
      const items = Array.isArray(envuelto) ? envuelto : Array.isArray(parsed) ? parsed : [parsed];
      const filas = items.map(normalizarFilaJson).filter(Boolean);
      if (filas.length > 0) return filas;
    } catch {
      const ndjson = [];
      let allLinesValid = true;
      for (const line of texto.split(/\r?\n/)) {
        const clean = line.trim();
        if (!clean) continue;
        try {
          const obj = JSON.parse(clean);
          if (Array.isArray(obj)) {
            for (const item of obj) {
              const row = normalizarFilaJson(item);
              if (row) ndjson.push(row);
            }
          } else {
            const row = normalizarFilaJson(obj);
            if (row) ndjson.push(row);
          }
        } catch {
          allLinesValid = false;
          break;
        }
      }
      if (allLinesValid && ndjson.length > 0) return ndjson;
    }
  }

  // 2. Fallback: salida tabular de `supabase migration list`
  const filas = [];
  const versionRe = /^\d{8,}$/;
  for (const line of texto.split(/\r?\n/)) {
    if (!line.includes("|")) continue;
    const cols = line.split("|").map((c) => c.trim().replace(/`/g, ""));
    if (cols.length < 2) continue;
    const local = cols[0] ?? "";
    const remote = cols[1] ?? "";
    if (!versionRe.test(local) && !versionRe.test(remote)) continue;
    filas.push({ local, remote });
  }

  if (filas.length === 0) {
    throw new Error("No se pudieron interpretar filas de `supabase migration list`.");
  }
  return filas;
}

/** Compara migraciones locales contra las aplicadas en el destino. */
export function evaluarParidadMigraciones({ locales, registrosRemotos }) {
  const remotasAplicadas = new Set(
    registrosRemotos.map((r) => String(r.remote ?? "").trim()).filter(Boolean)
  );
  const versionesLocales = new Set(locales.map((m) => m.version));

  const pendientes = locales.filter((m) => !remotasAplicadas.has(m.version));
  const soloRemotas = [...remotasAplicadas].filter((v) => !versionesLocales.has(v)).sort();

  return {
    ok: pendientes.length === 0,
    pendientes,
    soloRemotas,
    aplicadas: locales.length - pendientes.length,
    totalLocales: locales.length,
  };
}

/** Formatea el detalle de error cuando existen migraciones sin aplicar en destino. */
export function formatearReporteError(resultado) {
  const lines = [
    `DEPLOY BLOQUEADO: hay ${resultado.pendientes.length} migración(es) del repo sin aplicar en la base de datos destino (${resultado.aplicadas}/${resultado.totalLocales} aplicadas).`,
    "Migraciones pendientes:",
    ...resultado.pendientes.map((m) => `  - ${m.file} (versión ${m.version})`),
    "Aplicá las migraciones con `supabase db push --remote` antes de desplegar.",
  ];

  if (resultado.pendientes.some((m) => m.version === X1_MIGRATION_VERSION)) {
    lines.push(
      `Nota X1 (${X1_MIGRATION_VERSION}): si \`supabase db push\` falla por \`ALTER TYPE ... ADD VALUE\` en una única transacción, ejecutá previamente los \`ALTER TYPE public.estado_membresia ADD VALUE IF NOT EXISTS ...\` según docs/architecture/migraciones-supabase.md y reintentá \`supabase db push --remote\`.`
    );
  }

  return lines.join("\n");
}

const OCULTO = "[oculto]";
/** Marca interna de una sola posición: evita que una pasada vuelva a procesar el texto ya reemplazado. */
const MARCA = "\u0000";

/**
 * Regex que encuentra `valor` aunque cada carácter venga literal, escapado (JSON) o codificado en la URL.
 * Las repeticiones están acotadas para que una salida larga del CLI no cuelgue el check.
 */
function regexDeSecreto(valor) {
  const patron = [...valor].map((c) => {
    // `\u{…}` para todos: un patrón inválido lanzaría un error que imprime el propio secreto.
    const literal = `\\u{${c.codePointAt(0).toString(16)}}`;
    const hex = [...Buffer.from(c, "utf8")].map((b) => `%(?:25){0,4}${porHex(b, 2)}`).join("");
    const unicode = c.split("").map((u) => `\\\\{1,8}u${porHex(u.charCodeAt(0), 4)}`).join("");
    const formas = [/[\p{L}\p{N}]/u.test(c) ? literal : `\\\\{0,8}${literal}`, hex, unicode];
    if (c === " ") formas.push("\\+");
    return `(?:${formas.join("|")})`;
  });
  return new RegExp(patron.join(""), "gu");
}

/** Dígitos hexadecimales en mayúscula o minúscula, sin volver insensible al resto del patrón. */
function porHex(numero, largo) {
  return numero
    .toString(16)
    .padStart(largo, "0")
    .replace(/[a-f]/g, (d) => `[${d}${d.toUpperCase()}]`);
}

/** Contraseñas que viajan en `--remote`, `--password` o el entorno, tal como vienen y decodificadas. */
function listarContrasenas({ remote, password }) {
  const sinEsquema = remote.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  // Las dos lecturas difieren si la contraseña trae `/`, `?` o `#` sin codificar.
  const candidatas = [sinEsquema.split(/[/?#]/)[0], sinEsquema].map(
    (texto) => /^[^:@/?#]*:(.*)@/s.exec(texto)?.[1]
  );
  for (const [, valor] of remote.matchAll(/(?:^|[\s?&])(?:ssl)?password=([^&\s]*)/gi)) {
    candidatas.push(valor);
  }
  candidatas.push(password, process.env.SUPABASE_DB_PASSWORD, process.env.SUPABASE_ACCESS_TOKEN);

  const valores = new Set();
  for (const candidata of candidatas) {
    const valor = candidata?.trim();
    if (!valor) continue;
    valores.add(valor);
    try {
      valores.add(decodeURIComponent(valor));
    } catch {
      // `%` suelto: no es una codificación válida, alcanza con el valor tal como vino.
    }
  }
  return [...valores].sort((a, b) => b.length - a.length);
}

/** Quita de `texto` la URL de conexión y las contraseñas; conserva el resto del motivo. */
function ocultarCredenciales(texto, opts) {
  const remote = opts.remote.trim();
  // Un ref de proyecto no es secreto; cualquier otra forma de `--remote` puede llevar credenciales.
  const secretos = /^[\w.-]*$/.test(remote) ? [] : [remote];
  secretos.push(...listarContrasenas({ ...opts, remote }));

  return secretos
    .reduce((acc, secreto) => acc.replace(regexDeSecreto(secreto), MARCA), texto)
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, MARCA)
    .replace(/[a-z][a-z0-9+.-]{0,30}:\/\/[^\s"'`/]*@[^\s"'`]*/gi, MARCA)
    .replace(/(?<![^\s"'`])[^\s"'`]*\u0000(?:@|%(?:25){0,4}40)[^\s"'`]*/g, MARCA)
    // Go cita el tramo inválido de la URL, que puede ser un fragmento de la contraseña.
    .replace(/(invalid (?:URL escape|port) )\\{0,8}"(?:\\.|[^"\\\n])*"/g, `$1${MARCA}`)
    .replaceAll(MARCA, OCULTO);
}

/**
 * Error publicable de una falla del CLI. El `message` original incluye los argumentos;
 * tampoco se adjunta como `cause`, porque los conserva en `spawnargs`.
 */
function sanearErrorCli(err, opts) {
  const estado = [
    err?.code,
    typeof err?.status === "number" ? `código ${err.status}` : null,
    err?.signal ? `señal ${err.signal}` : null,
  ].filter(Boolean);
  const terminoConFalla = typeof err?.status === "number" || Boolean(err?.signal);
  if (!terminoConFalla) {
    return new Error(ocultarCredenciales(String(err?.message ?? err), opts));
  }
  const motivo =
    String(err.stderr ?? "").trim() || String(err.stdout ?? "").trim() || "el CLI no informó el motivo.";
  return new Error(
    `Command failed: supabase migration list (${estado.join(", ")})\n${ocultarCredenciales(motivo, opts)}`
  );
}

function parseArgs(argv) {
  const opts = {
    inputFile: "",
    remote: "",
    password: "",
    migrationsDir: DEFAULT_MIGRATIONS_DIR,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input-file" && argv[i + 1]) {
      opts.inputFile = argv[++i];
    } else if (arg.startsWith("--input-file=")) {
      opts.inputFile = arg.slice("--input-file=".length);
    } else if (arg === "--remote" && argv[i + 1]) {
      opts.remote = argv[++i];
    } else if (arg.startsWith("--remote=")) {
      opts.remote = arg.slice("--remote=".length);
    } else if (arg === "--password" && argv[i + 1]) {
      opts.password = argv[++i];
    } else if (arg.startsWith("--password=")) {
      opts.password = arg.slice("--password=".length);
    } else if (arg === "--migrations-dir" && argv[i + 1]) {
      opts.migrationsDir = path.resolve(argv[++i]);
    } else if (arg.startsWith("--migrations-dir=")) {
      opts.migrationsDir = path.resolve(arg.slice("--migrations-dir=".length));
    }
  }

  return opts;
}

/** Mensaje fijo: nunca interpola argumentos, que pueden llevar la contraseña o la URL de conexión. */
const MENSAJE_CLI_AUSENTE = [
  "no se encontró el CLI de Supabase (`supabase`) en el PATH, así que no se pudo consultar la paridad de migraciones.",
  "Opciones:",
  "  - Instalalo (https://supabase.com/docs/guides/local-development/cli/getting-started) o agregá al PATH la carpeta que lo contiene, y reintentá.",
  "  - Si ya tenés la salida de `supabase migration list --output-format json`, guardala en un archivo y pasala con `--input-file <archivo>`.",
].join("\n");

function obtenerSalidaSupabaseCli(opts) {
  const args = ["migration", "list", "--output-format", "json"];
  if (opts.remote) {
    args.push(`--remote=${opts.remote}`);
  } else {
    args.push("--remote");
  }
  if (opts.password) {
    args.push("--password", opts.password);
  }

  try {
    return execFileSync("supabase", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    // Sin `cause`: el error original guarda los argumentos en `spawnargs`.
    if (err?.code === "ENOENT") throw new Error(MENSAJE_CLI_AUSENTE);
    throw err;
  }
}

export function ejecutarCheckMigraciones(argv = process.argv.slice(2), deps = {}) {
  const opts = parseArgs(argv);
  const locales = listarVersionesLocales(opts.migrationsDir);

  if (locales.length === 0) {
    throw new Error(`No se encontraron migraciones .sql en ${opts.migrationsDir}`);
  }

  let rawOutput;
  if (opts.inputFile) {
    rawOutput = readFileSync(opts.inputFile, "utf8");
  } else {
    try {
      rawOutput = (deps.obtenerSalida ?? obtenerSalidaSupabaseCli)(opts);
    } catch (err) {
      throw sanearErrorCli(err, opts);
    }
  }

  const registrosRemotos = parsearSalidaMigrationList(rawOutput);
  const resultado = evaluarParidadMigraciones({ locales, registrosRemotos });
  return { resultado, locales };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  try {
    const { resultado } = ejecutarCheckMigraciones();
    if (!resultado.ok) {
      console.error(formatearReporteError(resultado));
      process.exit(1);
    }
    console.log(
      `OK: ${resultado.aplicadas}/${resultado.totalLocales} migraciones del repo aplicadas en destino.`
    );
    if (resultado.soloRemotas.length > 0) {
      console.warn(
        `Aviso: hay ${resultado.soloRemotas.length} migración(es) solo en remoto: ${resultado.soloRemotas.join(", ")}`
      );
    }
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`DEPLOY BLOQUEADO: error verificando migraciones: ${message}`);
    process.exit(1);
  }
}
