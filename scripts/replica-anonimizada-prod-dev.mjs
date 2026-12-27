#!/usr/bin/env node
// ============================================================================
// GOZS · Réplica anonimizada de producción a gozster-dev (GOZS-1753)
//
//   node scripts/replica-anonimizada-prod-dev.mjs [--execute] [--admin <uuid>] [--coach <uuid>] [--alumno <uuid>]
//
// Variables: SUPABASE_ACCESS_TOKEN (Management API, prod y dev) y, solo con
//            --execute, SUPABASE_SERVICE_ROLE_KEY de dev (Admin API de Auth) y
//            REPLICA_PASSWORD_PRUEBA (contraseña de las tres cuentas de prueba).
//
// - Producción es solo lectura: el cliente de prod solo acepta un SELECT y lo
//   manda con `read_only: true` a la Management API.
// - Anonimiza en memoria con una regla por columna (REGLAS). Una columna de
//   texto, json o arreglo sin regla aborta antes de leer filas: se clasifica a
//   mano, nunca se copia por defecto.
// - Antes de escribir busca fugas (mail, nombre, teléfono reales) en cada valor,
//   incluido el contenido de los jsonb. Con una sola fuga aborta sin tocar dev.
// - Sin --execute es dry-run: imprime conteos y cuentas de prueba, no escribe.
// - Con --execute vacía en dev las tablas que también existen en prod y
//   auth.users, carga las filas anonimizadas con los mismos ids, fija la
//   contraseña de las cuentas de prueba por Admin API y compara conteos.
// - Nunca imprime mails, nombres ni secretos: solo tablas, conteos y uuids.
// ============================================================================

import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { PROYECTO_DEV, PROYECTO_PRODUCCION } from "./reset-dogfood-dev.mjs";

export { PROYECTO_DEV, PROYECTO_PRODUCCION };
export const DOMINIO_REPLICA = "replica.gozster.test";
export const TEXTO_ANONIMO = "Texto anonimizado";
const TAMANO_PAGINA = 2000;
const MAX_BYTES_LOTE = 900_000;

/**
 * Regla por columna de texto, json o arreglo de public. Las demás columnas
 * (uuid, números, fechas, booleanos) se copian tal cual salvo que tengan regla.
 *
 *  conservar        estructura, enum o catálogo: se copia igual.
 *  texto            texto libre escrito por personas: TEXTO_ANONIMO.
 *  reemplazar       texto que puede nombrar a alguien: cambia mails, nombres y
 *                   teléfonos reales por los ficticios de esa persona.
 *  json_vacio       {}.
 *  json_reemplazar  recorre el json: claves sensibles a TEXTO_ANONIMO y el resto
 *                   como `reemplazar`.
 *  email | nombre | nombre_preferido | telefono   datos de la persona de la fila.
 *  peso             peso corporal: ±10 % determinista por id.
 *  nulo             NULL (p. ej. videos del alumno).
 *  secreto          claves de push: valor aleatorio, el endpoint a push.invalid.
 */
export const REGLAS = {
  alertas_entrenador: {
    tipo_alerta: "conservar", severidad: "conservar", titulo: "reemplazar", detalle: "reemplazar",
    estado: "conservar", accion_tomada: "texto",
  },
  alumno_actividades: { actividad: "conservar" },
  alumno_cuestionario_inicial: {
    objetivo_principal: "texto", experiencia_previa: "texto", molestias_o_lesiones_previas: "texto",
    equipamiento_disponible: "texto", respuestas_extra: "json_vacio", objetivo_detalle: "texto",
    zonas_lesion: "conservar", lugar_entrenamiento: "conservar", lugar_detalle: "texto",
    experiencia_nivel: "conservar", experiencia_disciplina: "texto",
  },
  alumno_historial_dolor: {
    zona_articular: "conservar", severidad: "conservar", notas_alumno: "texto", notas_profesor: "texto",
    momento_aparicion: "conservar", sintomas_alarma: "conservar", estado: "conservar",
  },
  auditoria_cambios: {
    entidad: "conservar", accion: "conservar", motivo: "texto",
    valores_anteriores: "json_reemplazar", valores_nuevos: "json_reemplazar",
  },
  canvas_layout_entrenador: { layout: "conservar" },
  clases: { actividad: "conservar", estado: "conservar", motivo_cancelacion: "texto", nota: "texto" },
  clases_horario: { actividad: "conservar" },
  cobros: { estado: "conservar", concepto: "reemplazar", notas: "texto" },
  consentimientos_datos: { version: "conservar", user_agent: "texto" },
  contrataciones: { tipo_servicio: "conservar", estado: "conservar", actividad: "conservar" },
  conversaciones: { estado: "conservar" },
  dias_rutina: { nombre: "reemplazar" },
  ejercicios: Object.fromEntries(
    [
      "nombre", "comentario", "url_video", "musculos_principales", "musculos_secundarios", "codigo", "bloque",
      "patron_movimiento", "familia", "material", "equipamiento_tags", "lateralidad", "apoyo_agarre_posicion",
      "nivel", "tipo_contraccion", "enfoque", "grupo_muscular_macro", "que_cambia", "tipo_registro",
      "cuidar_molestia", "alias_busqueda", "url_video_2", "estado_video", "regresiones_codigos",
      "progresiones_codigos",
    ].map((c) => [c, "conservar"])
  ),
  ejercicios_avisos_bloque: { bloque: "conservar", aviso: "conservar" },
  ejercicios_en_rutina: {
    repeticiones: "conservar", rpe_objetivo: "conservar", notas: "texto", tempo: "conservar",
    tipo_serie: "conservar", tipo_medicion: "conservar",
  },
  ejercicios_escaleras_progresion: {
    bloque: "conservar", linea: "conservar", secuencia_texto: "conservar", codigos: "conservar",
  },
  ejercicios_relaciones: { tipo: "conservar" },
  ejercicios_sustitutos_molestia: { bloque: "conservar", zona_molestia: "conservar", opciones_codigos: "conservar" },
  errores_app: {
    contexto: "conservar", mensaje_humano: "reemplazar", detalle_tecnico: "texto", payload_resumen: "json_vacio",
  },
  feriados: { nombre: "conservar", tipo: "conservar", fuente: "conservar" },
  logros_racha: { tipo: "conservar" },
  mensajes: { contenido: "texto" },
  mensajes_predeterminados: { texto: "texto" },
  pagos: {
    medio_pago: "conservar", estado: "conservar", idempotency_key: "conservar", nota: "texto",
  },
  perfiles: {
    email: "email", nombre_completo: "nombre", rol: "conservar", estado_membresia: "conservar",
    telefono: "telefono", estado_cuenta: "conservar", nivel_vista_alumno: "conservar",
    peso_corporal_kg: "peso", sexo: "conservar", nombre_preferido: "nombre_preferido",
  },
  planes_entrenamiento: {
    nombre: "reemplazar", estado: "conservar", comentarios: "texto", tipo: "conservar",
    etiqueta: "conservar", tags: "conservar",
  },
  planes_membresia: { nombre: "conservar", notas: "texto" },
  planes_precios_aplicacion: { estado: "conservar" },
  push_cola: { tipo: "conservar" },
  push_suscripciones: { endpoint: "secreto", p256dh: "secreto", auth: "secreto" },
  registro_series: {
    set_type: "conservar", pain_notes: "texto", video_url: "nulo", notas: "texto",
  },
  registro_sesiones: { motivo_cambio_dia: "conservar", estado: "conservar" },
  reservas: { estado: "conservar" },
  sustituciones_ejercicios: { motivo: "texto" },
  web_vitals: {
    superficie: "conservar", ruta: "conservar", metrica: "conservar", rating: "conservar",
    tipo_navegacion: "conservar", build_sha: "conservar",
  },
};

/** Claves de un jsonb (auditoría) que siempre se reemplazan por TEXTO_ANONIMO. */
const CLAVES_TEXTO_JSON = new Set([
  "notas", "nota", "comentarios", "comentario", "contenido", "motivo", "detalle", "texto", "user_agent",
  "notas_alumno", "notas_profesor", "pain_notes", "accion_tomada", "motivo_cancelacion", "telefono",
  "endpoint", "p256dh", "auth", "video_url",
]);

const PALABRAS_VACIAS = new Set(["del", "las", "los", "van", "von", "san"]);

/**
 * Palabras de los alias ficticios. Un nombre real que las contenga (p. ej. un
 * perfil "Admin GOZS") no las vuelve dato personal, y buscarlas marcaría como
 * fuga a todos los alias.
 */
const VOCABULARIO_FICTICIO = new Set([
  "admin", "coach", "alumno", "usuario", "prueba", "replica", "gozster", "test", "anonimo", "texto", "anonimizado",
]);

const ETIQUETA_ROL = { ADMIN: "Admin", ENTRENADOR: "Coach", ALUMNO: "Alumno" };

// ---------------------------------------------------------------------------
// Validaciones
// ---------------------------------------------------------------------------

/** Si la service key es un JWT legacy con claim `ref`, debe ser la de dev. */
export function validarServiceKeyDev(clave) {
  if (!clave) throw new Error("replica: --execute requiere SUPABASE_SERVICE_ROLE_KEY de dev.");
  const partes = clave.split(".");
  if (partes.length !== 3) return;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8"));
  } catch {
    return;
  }
  if (payload?.ref && payload.ref !== PROYECTO_DEV) {
    throw new Error(`replica: la service key pertenece a ${payload.ref}, no a dev (${PROYECTO_DEV}).`);
  }
}

export function validarPassword(password) {
  if (typeof password !== "string" || password.length < 12) {
    throw new Error("replica: --execute requiere REPLICA_PASSWORD_PRUEBA de 12 caracteres o más.");
  }
  return password;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsearArgs(argv) {
  const opciones = { ejecutar: false, cuentas: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--execute") opciones.ejecutar = true;
    else if (["--admin", "--coach", "--alumno"].includes(arg)) {
      const valor = argv[++i];
      if (!UUID.test(valor ?? "")) throw new Error(`replica: ${arg} espera el uuid de prod de la cuenta.`);
      opciones.cuentas[arg.slice(2)] = valor.toLowerCase();
    } else throw new Error(`replica: argumento desconocido ${arg}`);
  }
  return opciones;
}

/** Tipo lógico de una columna de information_schema. */
export function tipoColumna(dataType) {
  if (dataType === "text" || dataType === "character varying" || dataType === "character") return "texto";
  if (dataType === "json" || dataType === "jsonb") return "json";
  if (dataType === "ARRAY") return "arreglo";
  if (dataType === "USER-DEFINED") return "enum";
  return "otro";
}

/**
 * Columnas de texto, json o arreglo sin regla. Los enum son estructura y se
 * conservan; una columna `otro` con regla (peso) también vale.
 */
export function columnasSinRegla(columnas, reglas = REGLAS) {
  const faltan = [];
  for (const [tabla, cols] of Object.entries(columnas)) {
    for (const col of cols) {
      if (col.generada) continue;
      const tipo = tipoColumna(col.tipo);
      if ((tipo === "texto" || tipo === "json" || tipo === "arreglo") && !reglas[tabla]?.[col.nombre]) {
        faltan.push(`${tabla}.${col.nombre}`);
      }
    }
  }
  return faltan.sort();
}

// ---------------------------------------------------------------------------
// Identidades ficticias
// ---------------------------------------------------------------------------

function pad(n, ancho = 4) {
  return String(n).padStart(ancho, "0");
}

function porCreacion(a, b) {
  const ca = a.created_at ?? "";
  const cb = b.created_at ?? "";
  if (ca !== cb) return ca < cb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function contarPor(filas, columna) {
  const conteo = new Map();
  for (const fila of filas ?? []) {
    const v = fila[columna];
    if (v) conteo.set(v, (conteo.get(v) ?? 0) + 1);
  }
  return conteo;
}

function elegirMayor(candidatos, conteo) {
  return [...candidatos].sort((a, b) => (conteo.get(b.id) ?? 0) - (conteo.get(a.id) ?? 0) || porCreacion(a, b))[0];
}

/**
 * Cuentas de prueba: admin (Gonzalo), un coach y un alumno, por uuid de prod.
 * Sin --admin y con más de un ADMIN en prod aborta: no se adivina quién es quién.
 * Coach por defecto: el ENTRENADOR con más alumnos asignados. Alumno: el ALUMNO
 * con más sesiones registradas.
 */
export function elegirCuentasPrueba(tablas, cuentas = {}) {
  const perfiles = tablas.perfiles ?? [];
  const porId = new Map(perfiles.map((p) => [p.id, p]));
  const elegidas = {};
  for (const [clave, rol] of [["admin", "ADMIN"], ["coach", "ENTRENADOR"], ["alumno", "ALUMNO"]]) {
    if (cuentas[clave]) {
      const perfil = porId.get(cuentas[clave]);
      if (!perfil) throw new Error(`replica: --${clave} ${cuentas[clave]} no existe en perfiles de prod.`);
      elegidas[clave] = perfil.id;
      continue;
    }
    const candidatos = perfiles.filter((p) => p.rol === rol);
    if (candidatos.length === 0) throw new Error(`replica: no hay perfiles ${rol} en prod para la cuenta ${clave}.`);
    if (clave === "admin" && candidatos.length > 1) {
      const lista = [...candidatos].sort(porCreacion).map((p) => `${p.id} (alta ${p.created_at ?? "?"})`);
      throw new Error(`replica: hay ${candidatos.length} ADMIN en prod; indicá cuál es Gonzalo con --admin <uuid>:\n  ${lista.join("\n  ")}`);
    }
    const conteo =
      clave === "coach" ? contarPor(perfiles, "profesor_asignado_id") : contarPor(tablas.registro_sesiones, "alumno_id");
    elegidas[clave] = elegirMayor(candidatos, conteo).id;
  }
  return elegidas;
}

/**
 * Identidad ficticia y estable por usuario: misma prod, mismos alias en cada
 * corrida (numerados por rol y fecha de alta).
 */
export function construirIdentidades(perfiles, usuariosAuth, cuentasPrueba) {
  const rolPorId = new Map(perfiles.map((p) => [p.id, p.rol]));
  const ids = new Map();
  for (const u of usuariosAuth) ids.set(u.id, { id: u.id, created_at: u.created_at });
  for (const p of perfiles) if (!ids.has(p.id)) ids.set(p.id, { id: p.id, created_at: p.created_at });

  const prueba = new Map(Object.entries(cuentasPrueba).map(([clave, id]) => [id, clave]));
  const contadores = {};
  const identidades = new Map();
  for (const { id } of [...ids.values()].sort(porCreacion)) {
    const clave = prueba.get(id);
    if (clave) {
      const etiqueta = clave[0].toUpperCase() + clave.slice(1);
      identidades.set(id, {
        email: `${clave}@${DOMINIO_REPLICA}`,
        nombre: `${etiqueta} Prueba`,
        preferido: etiqueta,
        telefono: null,
      });
      continue;
    }
    const etiqueta = ETIQUETA_ROL[rolPorId.get(id)] ?? "Usuario";
    const n = (contadores[etiqueta] = (contadores[etiqueta] ?? 0) + 1);
    identidades.set(id, {
      email: `${etiqueta.toLowerCase()}.${pad(n)}@${DOMINIO_REPLICA}`,
      nombre: `${etiqueta} ${pad(n)}`,
      preferido: `${etiqueta}${n}`.slice(0, 30),
      telefono: `+5400000${pad(n, 6)}`,
    });
  }
  return identidades;
}

// ---------------------------------------------------------------------------
// Datos personales reales y reemplazo
// ---------------------------------------------------------------------------

function sinAcentos(texto) {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex que acepta la palabra con o sin acentos y en cualquier caja. */
function patronFlexible(texto) {
  const variantes = { a: "aáàäâ", e: "eéèëê", i: "iíìïî", o: "oóòöô", u: "uúùüû", n: "nñ", c: "cç" };
  return [...sinAcentos(texto)]
    .map((ch) => (variantes[ch] ? `[${variantes[ch]}]` : escaparRegex(ch)))
    .join("");
}

function digitos(texto) {
  return String(texto ?? "").replace(/\D/g, "");
}

/**
 * Datos reales de prod que no pueden llegar a dev: mails, nombres completos,
 * palabras de nombres (3+ letras) y teléfonos, cada uno con su reemplazo.
 */
export function construirPii(perfiles, usuariosAuth, identidades) {
  const entradas = [];
  const agregar = (tipo, real, id) => {
    const valor = typeof real === "string" ? real.trim() : "";
    if (!valor) return;
    const ficticia = identidades.get(id);
    entradas.push({ tipo, real: valor, reemplazo: tipo === "email" ? ficticia.email : ficticia.nombre });
  };
  for (const u of usuariosAuth) agregar("email", u.email, u.id);
  for (const p of perfiles) {
    agregar("email", p.email, p.id);
    for (const nombre of [p.nombre_completo, p.nombre_preferido]) {
      if (typeof nombre !== "string" || !nombre.trim()) continue;
      const palabras = nombre.split(/[\s,.()'"-]+/).filter((w) => w.length >= 3 && !PALABRAS_VACIAS.has(sinAcentos(w)));
      const propias = palabras.filter((w) => !VOCABULARIO_FICTICIO.has(sinAcentos(w)));
      if (propias.length) agregar("nombre", nombre, p.id);
      for (const palabra of propias) agregar("palabra", palabra, p.id);
    }
    const tel = digitos(p.telefono);
    if (tel.length >= 7) entradas.push({ tipo: "telefono", real: p.telefono.trim(), reemplazo: identidades.get(p.id).telefono ?? "" });
  }

  // Un solo regex con las alternativas más largas primero; la clave sin acentos
  // resuelve el reemplazo. Si dos personas comparten una palabra, gana la primera.
  const porClave = new Map();
  for (const e of [...entradas].sort((a, b) => b.real.length - a.real.length)) {
    const clave = sinAcentos(e.real);
    if (!porClave.has(clave)) porClave.set(clave, e);
  }
  const alternativas = [...porClave.values()].map((e) =>
    e.tipo === "palabra" || e.tipo === "nombre" ? patronFlexible(e.real) : escaparRegex(e.real)
  );
  const regex = alternativas.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternativas.join("|")})(?![\\p{L}\\p{N}])`, "giu")
    : null;
  return { entradas, porClave, regex };
}

export function reemplazarPii(texto, pii) {
  if (typeof texto !== "string" || !pii.regex) return texto;
  return texto.replace(pii.regex, (encontrado) => pii.porClave.get(sinAcentos(encontrado))?.reemplazo ?? TEXTO_ANONIMO);
}

function factorPeso(id) {
  const byte = createHash("sha256").update(String(id)).digest()[0];
  return 0.9 + (byte / 255) * 0.2;
}

export function anonimizarPeso(valor, id) {
  if (valor === null || valor === undefined) return valor;
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  return Math.min(500, Math.max(1, Math.round(n * factorPeso(id) * 10) / 10));
}

function anonimizarJson(valor, pii, clave) {
  if (Array.isArray(valor)) return valor.map((v) => anonimizarJson(v, pii, clave));
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, anonimizarJson(v, pii, k)]));
  }
  if (clave === "peso_corporal_kg") return anonimizarPeso(valor, JSON.stringify(valor));
  if (typeof valor !== "string") return valor;
  if (CLAVES_TEXTO_JSON.has(clave)) return valor === "" ? valor : TEXTO_ANONIMO;
  const reemplazado = reemplazarPii(valor, pii);
  // Un mail que no es de ningún usuario de prod (p. ej. uno anterior) tampoco viaja.
  return reemplazado.replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+/g, (m) =>
    m.endsWith(`@${DOMINIO_REPLICA}`) ? m : `anonimo@${DOMINIO_REPLICA}`
  );
}

function aplicarRegla(regla, valor, { fila, tabla, pii, identidades }) {
  if (valor === null || valor === undefined) return valor;
  const personaId = tabla === "perfiles" ? fila.id : null;
  switch (regla) {
    case "conservar":
      return valor;
    case "texto":
      return valor === "" ? valor : TEXTO_ANONIMO;
    case "reemplazar":
      return reemplazarPii(valor, pii);
    case "json_vacio":
      return Array.isArray(valor) ? [] : {};
    case "json_reemplazar":
      return anonimizarJson(valor, pii, null);
    case "email":
      return identidades.get(personaId)?.email ?? `anonimo@${DOMINIO_REPLICA}`;
    case "nombre":
      return identidades.get(personaId)?.nombre ?? "Usuario";
    case "nombre_preferido":
      return identidades.get(personaId)?.preferido ?? "Usuario";
    case "telefono":
      return valor === "" ? valor : identidades.get(personaId)?.telefono ?? null;
    case "peso":
      return anonimizarPeso(valor, fila.id ?? JSON.stringify(fila));
    case "nulo":
      return null;
    case "secreto":
      return `https://push.invalid/${randomBytes(12).toString("base64url")}`;
    default:
      throw new Error(`replica: regla desconocida ${regla}`);
  }
}

/** Anonimiza todas las tablas. Mantiene ids, FKs, fechas, números y conteos. */
export function anonimizarTablas(tablas, { pii, identidades, reglas = REGLAS }) {
  const salida = {};
  for (const [tabla, filas] of Object.entries(tablas)) {
    const reglasTabla = reglas[tabla] ?? {};
    salida[tabla] = filas.map((fila) => {
      const nueva = { ...fila };
      for (const [columna, regla] of Object.entries(reglasTabla)) {
        if (columna in nueva) nueva[columna] = aplicarRegla(regla, nueva[columna], { fila, tabla, pii, identidades });
      }
      return nueva;
    });
  }
  return salida;
}

/** Filas de auth.users e identities de dev: mail ficticio, sin contraseña. */
export function construirUsuariosAuth(usuariosAuth, identidades) {
  return usuariosAuth.map((u) => ({
    id: u.id,
    email: identidades.get(u.id).email,
    created_at: u.created_at,
    email_confirmed_at: u.email_confirmed_at ?? u.created_at,
    last_sign_in_at: u.last_sign_in_at ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Fugas
// ---------------------------------------------------------------------------

function recorrerStrings(valor, visitar) {
  if (typeof valor === "string") visitar(valor);
  else if (Array.isArray(valor)) valor.forEach((v) => recorrerStrings(v, visitar));
  else if (valor !== null && typeof valor === "object") Object.values(valor).forEach((v) => recorrerStrings(v, visitar));
}

/**
 * Busca datos reales en las filas ya anonimizadas. Mail, nombre completo y
 * teléfono se buscan en todas las columnas; las palabras sueltas de un nombre,
 * solo fuera de las columnas `conservar` (el catálogo tiene palabras comunes).
 * Devuelve { tabla, columna, id, tipo } sin el valor.
 */
export function buscarFugas(tablas, usuariosAuth, pii, reglas = REGLAS) {
  const completos = pii.entradas.filter((e) => e.tipo !== "palabra" && e.tipo !== "telefono" && e.real.length >= 5);
  const telefonos = pii.entradas.filter((e) => e.tipo === "telefono").map((e) => digitos(e.real));
  const palabras = pii.entradas.filter((e) => e.tipo === "palabra" || e.tipo === "nombre");
  const regexCompletos = completos.length
    ? new RegExp(completos.map((e) => (e.tipo === "email" ? escaparRegex(e.real) : patronFlexible(e.real))).join("|"), "iu")
    : null;
  const regexPalabras = palabras.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${palabras.map((e) => patronFlexible(e.real)).join("|")})(?![\\p{L}\\p{N}])`, "iu")
    : null;

  const fugas = [];
  const revisar = (tabla, columna, id, valor, conPalabras) => {
    recorrerStrings(valor, (texto) => {
      let tipo = null;
      if (regexCompletos?.test(texto)) tipo = "dato completo";
      else if (telefonos.some((t) => texto.includes(t) || digitos(texto) === t)) tipo = "telefono";
      else if (conPalabras && regexPalabras?.test(texto)) tipo = "palabra de nombre";
      if (tipo) fugas.push({ tabla, columna, id: id ?? null, tipo });
    });
  };
  for (const [tabla, filas] of Object.entries(tablas)) {
    for (const fila of filas) {
      for (const [columna, valor] of Object.entries(fila)) {
        revisar(tabla, columna, fila.id, valor, (reglas[tabla]?.[columna] ?? "conservar") !== "conservar");
      }
    }
  }
  for (const u of usuariosAuth) revisar("auth.users", "email", u.id, u.email, true);
  return fugas;
}

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

export function identificador(nombre) {
  if (!/^[a-z_][a-z0-9_]*$/.test(nombre)) throw new Error(`replica: identificador inválido ${JSON.stringify(nombre)}`);
  return `"${nombre}"`;
}

export const SQL_COLUMNAS = `
SELECT c.table_name AS tabla, c.column_name AS nombre, c.data_type AS tipo,
       (c.is_generated = 'ALWAYS') AS generada, c.ordinal_position AS orden,
       coalesce((SELECT array_position(k.conkey, a.attnum) FROM pg_constraint k
                  JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attname = c.column_name
                 WHERE k.contype = 'p' AND k.conrelid = format('public.%I', c.table_name)::regclass), 0) AS pk
  FROM information_schema.columns c
  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
 ORDER BY c.table_name, c.ordinal_position`;

export const SQL_USUARIOS_AUTH = `
SELECT id, email, created_at, email_confirmed_at, last_sign_in_at FROM auth.users ORDER BY created_at, id`;

/** { tabla: [{ nombre, tipo, generada, pk }] } a partir de las filas de SQL_COLUMNAS. */
export function agruparColumnas(filas) {
  const columnas = {};
  for (const f of filas) (columnas[f.tabla] ??= []).push({ nombre: f.nombre, tipo: f.tipo, generada: !!f.generada, pk: Number(f.pk) || 0 });
  return columnas;
}

export function sqlPagina(tabla, columnas, desde, cantidad = TAMANO_PAGINA) {
  const pk = columnas.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => identificador(c.nombre));
  const orden = pk.length ? pk.join(", ") : columnas.map((c) => identificador(c.nombre)).join(", ");
  return `SELECT coalesce(json_agg(t), '[]'::json) AS filas FROM (SELECT * FROM public.${identificador(tabla)} ORDER BY ${orden} LIMIT ${cantidad} OFFSET ${desde}) t`;
}

function etiquetaDolar(payload) {
  for (;;) {
    const etiqueta = `$rep_${randomBytes(6).toString("hex")}$`;
    if (!payload.includes(etiqueta)) return etiqueta;
  }
}

/** Parte las filas en lotes de JSON de hasta MAX_BYTES_LOTE. */
export function lotes(filas, maxBytes = MAX_BYTES_LOTE) {
  const salida = [];
  let actual = [];
  let bytes = 0;
  for (const fila of filas) {
    const tam = Buffer.byteLength(JSON.stringify(fila));
    if (actual.length && bytes + tam > maxBytes) {
      salida.push(actual);
      actual = [];
      bytes = 0;
    }
    actual.push(fila);
    bytes += tam;
  }
  if (actual.length) salida.push(actual);
  return salida;
}

/** INSERT sin triggers ni FK (session_replication_role = replica) dentro de una transacción. */
export function sqlInsertarLote(tabla, columnas, filas) {
  const payload = JSON.stringify(filas);
  const tag = etiquetaDolar(payload);
  const cols = columnas.map(identificador).join(", ");
  return `BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO public.${identificador(tabla)} (${cols}) OVERRIDING SYSTEM VALUE
SELECT ${cols} FROM json_populate_recordset(NULL::public.${identificador(tabla)}, ${tag}${payload}${tag}::json);
COMMIT;`;
}

export function sqlInsertarUsuariosAuth(usuarios) {
  const payload = JSON.stringify(usuarios);
  const tag = etiquetaDolar(payload);
  return `BEGIN;
SET LOCAL session_replication_role = replica;
WITH u AS (SELECT * FROM json_to_recordset(${tag}${payload}${tag}::json)
             AS x(id uuid, email text, created_at timestamptz, email_confirmed_at timestamptz, last_sign_in_at timestamptz))
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, last_sign_in_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
SELECT '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, '', email_confirmed_at,
       last_sign_in_at, '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, created_at, created_at,
       '', '', '', ''
  FROM u;
INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
SELECT x.id::text, x.id, jsonb_build_object('sub', x.id::text, 'email', x.email, 'email_verified', true), 'email',
       x.last_sign_in_at, x.created_at, x.created_at
  FROM json_to_recordset(${tag}${payload}${tag}::json)
    AS x(id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz);
COMMIT;`;
}

/** Vacía en dev las tablas de prod (CASCADE alcanza a las que cuelgan de ellas) y auth.users. */
export function sqlVaciarDev(tablas) {
  const lista = tablas.map((t) => `public.${identificador(t)}`).join(", ");
  // TRUNCATE sin triggers (precios inmutables); el DELETE con triggers, para que
  // la FK CASCADE se lleve identities, sesiones y tokens de auth.
  return `BEGIN;
SET LOCAL session_replication_role = replica;
TRUNCATE TABLE ${lista} CASCADE;
SET LOCAL session_replication_role = origin;
DELETE FROM auth.users;
COMMIT;`;
}

export function sqlConteos(tablas) {
  return `SELECT json_build_object(${tablas
    .map((t) => `'${t}', (SELECT count(*) FROM public.${identificador(t)})`)
    .join(", ")}) AS conteos`;
}

export const SQL_MAILS_NO_REPLICA = `
SELECT (SELECT count(*) FROM auth.users WHERE email NOT LIKE '%@${DOMINIO_REPLICA}')
     + (SELECT count(*) FROM public.perfiles WHERE email IS NOT NULL AND email NOT LIKE '%@${DOMINIO_REPLICA}') AS n`;

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------

async function consultarManagement(fetchImpl, ref, accessToken, query, readOnly) {
  if (!accessToken) throw new Error("replica: falta SUPABASE_ACCESS_TOKEN.");
  const res = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(readOnly ? { query, read_only: true } : { query }),
  });
  if (!res.ok) throw new Error(`replica: Management API ${res.status} en ${ref}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/** Prod: solo SELECT, siempre con read_only. No expone otra operación. */
export function crearClienteProd({ accessToken, fetchImpl = fetch }) {
  return {
    async leer(query) {
      const limpio = query.trim().replace(/;\s*$/, "");
      if (!/^(select|with)\b/i.test(limpio) || limpio.includes(";")) {
        throw new Error("replica: en producción solo se permite un SELECT.");
      }
      return consultarManagement(fetchImpl, PROYECTO_PRODUCCION, accessToken, limpio, true);
    },
  };
}

export function crearClienteDev({ accessToken, serviceRoleKey, fetchImpl = fetch }) {
  return {
    sql: (query) => consultarManagement(fetchImpl, PROYECTO_DEV, accessToken, query, false),
    async fijarPassword(id, password) {
      validarServiceKeyDev(serviceRoleKey);
      const res = await fetchImpl(`https://${PROYECTO_DEV}.supabase.co/auth/v1/admin/users/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(serviceRoleKey.startsWith("sb_secret_")
            ? { apikey: serviceRoleKey }
            : { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey }),
        },
        body: JSON.stringify({ password, email_confirm: true }),
      });
      if (!res.ok) throw new Error(`replica: Admin API ${res.status} al fijar la contraseña de ${id}.`);
    },
  };
}

// ---------------------------------------------------------------------------
// Orquestación
// ---------------------------------------------------------------------------

/** La Management API puede devolver una columna json como texto. */
function json(valor) {
  return typeof valor === "string" ? JSON.parse(valor) : valor;
}

async function leerTablas(prod, columnas) {
  const tablas = {};
  for (const [tabla, cols] of Object.entries(columnas)) {
    const filas = [];
    for (let desde = 0; ; desde += TAMANO_PAGINA) {
      const pagina = json((await prod.leer(sqlPagina(tabla, cols, desde)))[0].filas);
      filas.push(...pagina);
      if (pagina.length < TAMANO_PAGINA) break;
    }
    tablas[tabla] = filas;
  }
  return tablas;
}

/**
 * Lee prod, anonimiza y verifica. Con `ejecutar` además reemplaza dev.
 * Devuelve conteos, cuentas de prueba (uuid y mail ficticio) y tablas de dev que
 * no están en prod (se dejan como están).
 */
export async function ejecutarReplica({ prod, dev, ejecutar = false, cuentas = {}, password, log = () => {} }) {
  if (ejecutar) validarPassword(password);

  const columnasProd = agruparColumnas(await prod.leer(SQL_COLUMNAS));
  const faltan = columnasSinRegla(columnasProd);
  if (faltan.length) {
    throw new Error(`replica: columnas sin regla de anonimización (clasificarlas en REGLAS):\n  ${faltan.join("\n  ")}`);
  }
  const columnasDev = agruparColumnas(await dev.sql(SQL_COLUMNAS));
  const tablasSoloDev = Object.keys(columnasDev).filter((t) => !columnasProd[t]).sort();
  const columnasInsert = {};
  for (const [tabla, cols] of Object.entries(columnasProd)) {
    const enDev = new Map((columnasDev[tabla] ?? []).map((c) => [c.nombre, c]));
    if (!enDev.size) throw new Error(`replica: la tabla ${tabla} de prod no existe en dev; aplicar migraciones primero.`);
    const ausentes = cols.filter((c) => !enDev.has(c.nombre)).map((c) => c.nombre);
    if (ausentes.length) throw new Error(`replica: ${tabla} no tiene en dev las columnas ${ausentes.join(", ")}.`);
    columnasInsert[tabla] = cols.filter((c) => !c.generada && !enDev.get(c.nombre).generada).map((c) => c.nombre);
  }

  log("Leyendo prod (solo lectura)…");
  const usuariosProd = await prod.leer(SQL_USUARIOS_AUTH);
  const tablasProd = await leerTablas(prod, columnasProd);

  const cuentasPrueba = elegirCuentasPrueba(tablasProd, cuentas);
  const identidades = construirIdentidades(tablasProd.perfiles ?? [], usuariosProd, cuentasPrueba);
  const pii = construirPii(tablasProd.perfiles ?? [], usuariosProd, identidades);
  const tablas = anonimizarTablas(tablasProd, { pii, identidades });
  const usuarios = construirUsuariosAuth(usuariosProd, identidades);

  const fugas = buscarFugas(tablas, usuarios, pii);
  if (fugas.length) {
    const muestra = fugas.slice(0, 20).map((f) => `${f.tabla}.${f.columna} id=${f.id} (${f.tipo})`);
    throw new Error(`replica: ${fugas.length} posibles datos reales tras anonimizar; dev no se tocó:\n  ${muestra.join("\n  ")}`);
  }

  const conteosProd = Object.fromEntries(Object.entries(tablas).map(([t, f]) => [t, f.length]));
  const resumen = {
    ejecutado: false,
    conteosProd,
    usuariosAuth: usuarios.length,
    cuentasPrueba: Object.fromEntries(
      Object.entries(cuentasPrueba).map(([clave, id]) => [clave, { id, email: identidades.get(id).email }])
    ),
    tablasSoloDev,
    fugas: 0,
  };
  if (!ejecutar) return resumen;

  const nombresTablas = Object.keys(tablas).sort();
  log("Vaciando dev…");
  await dev.sql(sqlVaciarDev(nombresTablas));
  log(`Cargando ${usuarios.length} usuarios de Auth…`);
  for (const lote of lotes(usuarios)) await dev.sql(sqlInsertarUsuariosAuth(lote));
  for (const tabla of nombresTablas) {
    if (!tablas[tabla].length) continue;
    log(`Cargando ${tabla} (${tablas[tabla].length})…`);
    for (const lote of lotes(tablas[tabla])) await dev.sql(sqlInsertarLote(tabla, columnasInsert[tabla], lote));
  }
  for (const id of Object.values(cuentasPrueba)) await dev.fijarPassword(id, password);

  const conteosDev = json((await dev.sql(sqlConteos(nombresTablas)))[0].conteos);
  const distintos = nombresTablas.filter((t) => Number(conteosDev[t]) !== conteosProd[t]);
  if (distintos.length) throw new Error(`replica: conteos distintos entre prod y dev en ${distintos.join(", ")}.`);
  const [{ n: mailsAjenos }] = await dev.sql(SQL_MAILS_NO_REPLICA);
  if (Number(mailsAjenos) !== 0) throw new Error(`replica: quedaron ${mailsAjenos} mails fuera de @${DOMINIO_REPLICA} en dev.`);

  return { ...resumen, ejecutado: true, conteosDev };
}

function imprimir(resumen) {
  console.log(`replica prod → dev: ${resumen.ejecutado ? "EJECUTADA" : "DRY-RUN (sin cambios; --execute para cargar dev)"}`);
  for (const [tabla, n] of Object.entries(resumen.conteosProd).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${tabla}: ${n}${resumen.conteosDev ? ` (dev ${resumen.conteosDev[tabla]})` : ""}`);
  }
  console.log(`  auth.users: ${resumen.usuariosAuth}`);
  console.log(`  fugas de datos reales: ${resumen.fugas}`);
  for (const [clave, { id, email }] of Object.entries(resumen.cuentasPrueba)) console.log(`  cuenta ${clave}: ${id} → ${email}`);
  if (resumen.tablasSoloDev.length) console.log(`  tablas solo de dev (sin tocar): ${resumen.tablasSoloDev.join(", ")}`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opciones = parsearArgs(argv);
  if (opciones.ejecutar) {
    validarServiceKeyDev(env.SUPABASE_SERVICE_ROLE_KEY);
    validarPassword(env.REPLICA_PASSWORD_PRUEBA);
  }
  const resumen = await ejecutarReplica({
    prod: crearClienteProd({ accessToken: env.SUPABASE_ACCESS_TOKEN }),
    dev: crearClienteDev({ accessToken: env.SUPABASE_ACCESS_TOKEN, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY }),
    ejecutar: opciones.ejecutar,
    cuentas: opciones.cuentas,
    password: env.REPLICA_PASSWORD_PRUEBA,
    log: (m) => console.log(m),
  });
  imprimir(resumen);
  return resumen;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
