#!/usr/bin/env node
// ============================================================================
// GOZS · Réplica anonimizada prod → dev (GOZS-1761, padre GOZS-1751)
//
//   node scripts/replica-anonimizada-prod-dev.mjs            # plan: solo lee, no escribe
//   node scripts/replica-anonimizada-prod-dev.mjs --execute  # replica y verifica
//   node scripts/replica-anonimizada-prod-dev.mjs --verify   # solo verifica
//
// Variables: SUPABASE_ACCESS_TOKEN (Management API, con acceso a los dos
//            proyectos) y, opcional, REPLICA_DEV_PASSWORD (contraseña común
//            para todas las cuentas replicadas en dev).
//
// - Prod solo se lee: cada consulta a prod pasa por `soloLectura` (un único
//   SELECT, sin `;`) y viaja con `read_only: true` a la Management API.
// - Las escrituras solo van a gozster-dev; cualquier otro ref aborta.
// - La anonimización ocurre en memoria, antes de construir el SQL de dev. Los
//   valores falsos se derivan del id de la fila (no del valor real): la misma
//   fila da siempre el mismo valor, así una segunda corrida deja dev idéntico.
// - Toda columna de texto, json o array de prod tiene que estar clasificada en
//   ANONIMIZAR o CONSERVAR; una columna nueva sin clasificar aborta la corrida.
// - El script nunca imprime valores de filas: solo tablas, conteos y huellas.
// - Dev queda espejo de prod: se vacían las tablas de TABLAS y auth.users de
//   dev (las cuentas dogfood/QA de dev se pierden) y se insertan las de prod.
// ============================================================================

import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { TABLAS } from "./backup-restore-gozs.mjs";
import { PROYECTO_DEV, PROYECTO_PRODUCCION } from "./reset-dogfood-dev.mjs";

export { PROYECTO_DEV, PROYECTO_PRODUCCION };

export const DOMINIO_ANON = "anon.gozster.invalid";
const TAM_LOTE_BYTES = 512 * 1024;
const TAM_PAGINA = 2000;

/**
 * Columnas con datos personales y cómo se reemplazan. Tipos:
 * email, nombre, alias, telefono, texto, plan, json, token, url, ruta.
 */
export const ANONIMIZAR = {
  perfiles: { email: "email", nombre_completo: "nombre", nombre_preferido: "alias", telefono: "telefono" },
  alertas_entrenador: { titulo: "texto", detalle: "texto", accion_tomada: "texto" },
  alumno_cuestionario_inicial: {
    objetivo_detalle: "texto",
    experiencia_previa: "texto",
    molestias_o_lesiones_previas: "texto",
    equipamiento_disponible: "texto",
    lugar_detalle: "texto",
    respuestas_extra: "json",
  },
  alumno_historial_dolor: { notas_alumno: "texto", notas_profesor: "texto" },
  auditoria_cambios: { motivo: "texto", valores_anteriores: "json", valores_nuevos: "json" },
  clases: { motivo_cancelacion: "texto", nota: "texto" },
  cobros: { concepto: "texto", notas: "texto" },
  consentimientos_datos: { user_agent: "texto" },
  ejercicios_en_rutina: { notas: "texto" },
  errores_app: { mensaje_humano: "texto", detalle_tecnico: "texto", payload_resumen: "json" },
  // GOZS-1766: el mail invitado es un dato personal; el hash del token no se copia tal cual.
  invitaciones: { email: "email", token_hash: "token" },
  mensajes: { contenido: "texto" },
  mensajes_predeterminados: { texto: "texto" },
  // Pago informado por el alumno: el motivo del rechazo es texto libre y el nombre de la foto del
  // comprobante lo arma el cliente. La ruta conserva la carpeta (el id del alumno) porque la base lo exige.
  pagos: { idempotency_key: "token", nota: "texto", motivo_rechazo: "texto", comprobante_path: "ruta" },
  planes_entrenamiento: { nombre: "plan", comentarios: "texto" },
  planes_membresia: { notas: "texto" },
  push_suscripciones: { endpoint: "url", p256dh: "token", auth: "token" },
  registro_series: { pain_notes: "texto", video_url: "url", notas: "texto" },
  registro_sesiones: { motivo_cambio_dia: "texto" },
  sustituciones_ejercicios: { motivo: "texto" },
};

/** Columnas de texto/json/array sin datos personales (categorías, catálogo, métricas). */
export const CONSERVAR = {
  perfiles: ["estado_cuenta", "nivel_vista_alumno", "sexo", "rol"],
  alertas_entrenador: ["tipo_alerta", "severidad", "estado"],
  alumno_actividades: ["actividad"],
  alumno_cuestionario_inicial: [
    "objetivo_principal",
    "zonas_lesion",
    "lugar_entrenamiento",
    "experiencia_nivel",
    "experiencia_disciplina",
  ],
  // GOZS-1854: días ISO (1–7) de entrenamiento; la hora es `time` y no se clasifica.
  alumno_dias_entreno: ["dias"],
  alumno_historial_dolor: ["zona_articular", "severidad", "momento_aparicion", "sintomas_alarma", "estado"],
  auditoria_cambios: ["entidad", "accion"],
  canvas_layout_entrenador: ["layout"],
  clases: ["actividad", "estado"],
  clases_horario: ["actividad"],
  cobros: ["estado"],
  consentimientos_datos: ["version"],
  contrataciones: ["tipo_servicio", "estado", "actividad"],
  conversaciones: ["estado"],
  dias_rutina: ["nombre"],
  ejercicios: [
    "nombre", "comentario", "url_video", "musculos_principales", "musculos_secundarios", "codigo", "bloque",
    "patron_movimiento", "familia", "material", "equipamiento_tags", "lateralidad", "apoyo_agarre_posicion",
    "nivel", "tipo_contraccion", "enfoque", "grupo_muscular_macro", "que_cambia", "tipo_registro",
    "cuidar_molestia", "alias_busqueda", "url_video_2", "estado_video", "regresiones_codigos", "progresiones_codigos",
  ],
  ejercicios_avisos_bloque: ["bloque", "aviso"],
  ejercicios_en_rutina: ["repeticiones", "rpe_objetivo", "tempo", "tipo_serie", "tipo_medicion"],
  ejercicios_escaleras_progresion: ["bloque", "linea", "secuencia_texto", "codigos"],
  ejercicios_relaciones: ["tipo"],
  ejercicios_sustitutos_molestia: ["bloque", "zona_molestia", "opciones_codigos"],
  errores_app: ["contexto"],
  feriados: ["nombre", "tipo", "fuente"],
  logros_racha: ["tipo"],
  // GOZS-1763 (ADR-008): el nombre de la organización es del negocio, no de una persona.
  organizacion_features: ["feature"],
  invitaciones: ["estado"],
  // GOZS-1767: pedido de baja de head coach. `estado` es una categoría; bajas_head_coach_votos no tiene
  // columnas de texto (uuid, boolean y fechas): se copia sin anonimizar nada.
  bajas_head_coach: ["estado"],
  organizacion_miembros: ["estado"],
  organizaciones: ["nombre", "slug", "estado"],
  pagos: ["medio_pago", "estado"],
  planes_entrenamiento: ["tipo", "etiqueta", "tags"],
  planes_membresia: ["nombre"],
  planes_precios_aplicacion: ["estado"],
  push_cola: ["tipo"],
  // GOZS-1853: tipo del aviso descartado en Inicio (SESION_TERMINADA); categoría, no dato personal.
  actividad_descartes: ["tipo"],
  registro_series: ["set_type"],
  registro_sesiones: ["estado"],
  reservas: ["estado"],
  web_vitals: ["superficie", "ruta", "metrica", "rating", "tipo_navegacion", "build_sha"],
};

/** Columnas de auth.users que se copian y cómo. Las demás (tokens, identidades, MFA) no viajan. */
export const AUTH_COLUMNAS = {
  id: "conservar",
  instance_id: "conservar",
  aud: "conservar",
  role: "conservar",
  email: "email",
  phone: "telefono",
  encrypted_password: "vacio",
  email_confirmed_at: "conservar",
  phone_confirmed_at: "conservar",
  raw_app_meta_data: "conservar",
  raw_user_meta_data: "objeto_vacio",
  created_at: "conservar",
  updated_at: "conservar",
  banned_until: "conservar",
  deleted_at: "conservar",
  is_sso_user: "conservar",
  is_anonymous: "conservar",
};

/** Tipos de columna que pueden llevar datos personales y por eso exigen clasificación. */
const TIPOS_CLASIFICABLES = new Set(["text", "character varying", "character", "json", "jsonb", "ARRAY", "inet", "bytea"]);

// ---------------------------------------------------------------------------
// Validaciones
// ---------------------------------------------------------------------------

export function validarProyectoDev(ref) {
  if (ref === PROYECTO_PRODUCCION) {
    throw new Error(`replica: ${ref} es PRODUCCIÓN; las escrituras solo van a ${PROYECTO_DEV}.`);
  }
  if (ref !== PROYECTO_DEV) {
    throw new Error(`replica: proyecto de escritura no permitido (${JSON.stringify(ref ?? null)}); solo ${PROYECTO_DEV}.`);
  }
  return ref;
}

/** Una sola sentencia SELECT (o WITH ... SELECT), sin `;`: lo único que se manda a prod. */
export function soloLectura(sql) {
  const limpio = String(sql).trim();
  if (!/^(select|with)\s/i.test(limpio) || limpio.includes(";")) {
    throw new Error("replica: a producción solo se envían consultas SELECT de una sentencia.");
  }
  if (/\b(insert|update|delete|truncate|alter|drop|create|grant|revoke|copy|call|do|set|lock)\b/i.test(limpio.replace(/'[^']*'/g, "''"))) {
    throw new Error("replica: la consulta a producción contiene una palabra de escritura.");
  }
  return limpio;
}

function ident(nombre) {
  if (!/^[a-z_][a-z0-9_]*$/.test(nombre)) throw new Error(`replica: identificador inválido ${JSON.stringify(nombre)}`);
  return `"${nombre}"`;
}

// ---------------------------------------------------------------------------
// Anonimización determinista
// ---------------------------------------------------------------------------

function hash(...partes) {
  return createHash("sha256").update(partes.join("\u0000")).digest("hex");
}

/** Semilla estable de una fila: su id, o sus columnas *_id si no tiene id. */
export function semillaFila(fila) {
  if (fila.id !== undefined && fila.id !== null) return String(fila.id);
  const claves = Object.keys(fila).filter((k) => k.endsWith("_id")).sort();
  if (claves.length === 0) throw new Error("replica: fila sin id ni columnas *_id para derivar la anonimización.");
  return claves.map((k) => `${k}=${fila[k]}`).join("|");
}

/**
 * Valor falso para `tipo`. `clave` identifica la columna y `semilla` la fila.
 * null y "" se conservan (no son datos personales y preservan la forma).
 */
export function valorAnonimo(tipo, clave, semilla, original) {
  if (original === null || original === undefined || original === "") return original ?? null;
  const h = hash(clave, semilla);
  switch (tipo) {
    case "email":
      // Misma derivación para perfiles.email y auth.users.email: siguen coincidiendo.
      return `usuario-${hash("usuario.email", semilla).slice(0, 12)}@${DOMINIO_ANON}`;
    case "nombre":
      return `Persona ${hash("usuario.nombre", semilla).slice(0, 6).toUpperCase()}`;
    case "alias":
      return `P-${h.slice(0, 4).toUpperCase()}`;
    case "telefono":
      return `+54900${BigInt(`0x${hash("usuario.telefono", semilla).slice(0, 12)}`).toString().slice(-8).padStart(8, "0")}`;
    case "texto":
      return `Texto anonimizado ${h.slice(0, 8)}`;
    case "plan":
      return `Plan ${h.slice(0, 6).toUpperCase()}`;
    case "json":
      return { anonimizado: true };
    case "token":
      return h;
    case "url":
      return `https://${DOMINIO_ANON}/${h.slice(0, 16)}`;
    case "ruta": {
      // Ruta de un archivo privado, <carpeta>/<archivo>.<ext>. La carpeta se conserva solo si es un id
      // (uuid) y la extensión solo si es de imagen: ninguna es un dato personal. El nombre del archivo se reemplaza.
      const partes = String(original).split("/");
      const carpeta = partes.length > 1 && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(partes[0]) ? partes[0] : h.slice(16, 32);
      const ext = /\.(jpg|jpeg|png|webp)$/.exec(partes.at(-1))?.[1] ?? "jpg";
      return `${carpeta}/anon-${h.slice(0, 16)}.${ext}`;
    }
    default:
      throw new Error(`replica: tipo de anonimización desconocido ${tipo}`);
  }
}

export function anonimizarFila(tabla, fila) {
  const reglas = ANONIMIZAR[tabla];
  if (!reglas) return { ...fila };
  const semilla = semillaFila(fila);
  const salida = { ...fila };
  for (const [col, tipo] of Object.entries(reglas)) {
    if (col in salida) salida[col] = valorAnonimo(tipo, `${tabla}.${col}`, semilla, salida[col]);
  }
  return salida;
}

export function anonimizarUsuarioAuth(fila) {
  const salida = {};
  for (const [col, regla] of Object.entries(AUTH_COLUMNAS)) {
    if (!(col in fila)) continue;
    const v = fila[col];
    if (regla === "conservar") salida[col] = v;
    else if (regla === "vacio") salida[col] = "";
    else if (regla === "objeto_vacio") salida[col] = {};
    else salida[col] = valorAnonimo(regla, `auth.users.${col}`, String(fila.id), v);
  }
  return salida;
}

/**
 * Toda columna clasificable de las tablas a copiar debe estar en ANONIMIZAR o
 * CONSERVAR. Devuelve la lista de faltantes (vacía = OK).
 */
export function columnasSinClasificar(columnasProd, tablas) {
  const faltan = [];
  for (const c of columnasProd) {
    if (c.table_schema !== "public" || !tablas.includes(c.table_name)) continue;
    if (!TIPOS_CLASIFICABLES.has(c.data_type)) continue;
    const anon = ANONIMIZAR[c.table_name]?.[c.column_name];
    const cons = CONSERVAR[c.table_name]?.includes(c.column_name);
    if (!anon && !cons) faltan.push(`${c.table_name}.${c.column_name}`);
  }
  return faltan;
}

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

const SQL_COLUMNAS = `select coalesce(json_agg(x), '[]'::json) as r from (
  select table_schema, table_name, column_name, data_type, is_generated, identity_generation
    from information_schema.columns
   where table_schema = 'public' or (table_schema = 'auth' and table_name = 'users')
   order by table_schema, table_name, ordinal_position) x`;

const SQL_PK = `select coalesce(json_agg(x), '[]'::json) as r from (
  select c.relname as tabla, array_agg(a.attname::text order by k.ord) as pk
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral unnest(i.indkey) with ordinality as k(attnum, ord)
    join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
   where i.indisprimary and n.nspname = 'public'
   group by c.relname) x`;

const SQL_FKS = `select coalesce(json_agg(x), '[]'::json) as r from (
  select n.nspname as esquema, c.conrelid::regclass::text as hijo, c.confrelid::regclass::text as padre,
         (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as cols,
         (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as pcols,
         c.conname as nombre
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
   where c.contype = 'f' and n.nspname in ('public', 'private')
   order by c.conname) x`;

export function sqlConteos(tablas, conAuth = true) {
  const partes = tablas.map((t) => `select '${t}' as tabla, count(*)::bigint as n from public.${ident(t)}`);
  if (conAuth) partes.push(`select 'auth.users' as tabla, count(*)::bigint as n from auth.users`);
  return `select coalesce(json_agg(x), '[]'::json) as r from (${partes.join(" union all ")}) x`;
}

export function sqlLeerPagina(tabla, pk, offset, limite = TAM_PAGINA) {
  const orden = pk.map(ident).join(", ");
  return `select coalesce(json_agg(x), '[]'::json) as r from (select * from public.${ident(tabla)} order by ${orden} limit ${limite} offset ${offset}) x`;
}

export function sqlLeerAuth(columnas, offset, limite = TAM_PAGINA) {
  return `select coalesce(json_agg(x), '[]'::json) as r from (select ${columnas.map(ident).join(", ")} from auth.users order by id limit ${limite} offset ${offset}) x`;
}

function etiquetaDolar(texto) {
  for (;;) {
    const tag = `$gozs_${randomBytes(6).toString("hex")}$`;
    if (!texto.includes(tag)) return tag;
  }
}

/**
 * Vacía las tablas de dev, las cachés de `private` que las referencian por FK
 * (se recalculan al final) y auth.users. Sin CASCADE: una tabla de public fuera
 * de TABLAS que las referencie aborta la corrida.
 */
export function sqlVaciarDev(tablas) {
  const lista = tablas.map((t) => `public.${ident(t)}`).join(", ");
  return [
    "begin;",
    "do $vaciar$ declare v_cache text; begin",
    "  select string_agg(distinct c.conrelid::regclass::text, ', ') into v_cache from pg_constraint c",
    "   where c.contype = 'f' and c.connamespace = 'private'::regnamespace",
    `     and c.confrelid = any (array[${tablas.map((t) => `'public.${t}'`).join(", ")}]::regclass[]);`,
    `  execute 'truncate table ${lista}' || coalesce(', ' || v_cache, '');`,
    "end $vaciar$;",
    "delete from auth.users;",
    "commit;",
    "select '[]'::json as r;",
  ].join("\n");
}

/**
 * Los inserts corren sin triggers: las proyecciones derivadas (directorio,
 * marcas, versión del catálogo) se recalculan con sus reconciliadores.
 */
export function sqlReconciliarDerivados() {
  return [
    "do $derivados$ begin",
    "  if to_regprocedure('private.reconciliar_directorio_alumnos()') is not null then",
    "    perform private.reconciliar_directorio_alumnos(); end if;",
    "  if to_regprocedure('private.marcas_reconciliar(boolean)') is not null then",
    "    perform count(*) from private.marcas_reconciliar(true); end if;",
    "  if to_regprocedure('private.catalogo_version_reconciliar()') is not null then",
    "    perform private.catalogo_version_reconciliar(); end if;",
    "end $derivados$;",
    "select '[]'::json as r;",
  ].join("\n");
}

/** Inserta un lote con triggers y FK desactivados (session_replication_role = replica). */
export function sqlInsertarLote(esquemaTabla, columnas, filas) {
  const json = JSON.stringify(filas);
  const tag = etiquetaDolar(json);
  const cols = columnas.map(ident).join(", ");
  return [
    "begin;",
    "set local session_replication_role = replica;",
    `insert into ${esquemaTabla} (${cols}) select ${cols} from json_populate_recordset(null::${esquemaTabla}, ${tag}${json}${tag}::json);`,
    "commit;",
    "select '[]'::json as r;",
  ].join("\n");
}

export function sqlFijarPassword(password) {
  const tag = etiquetaDolar(password);
  return [
    "begin;",
    "set local session_replication_role = replica;",
    "set local search_path = public, extensions;",
    `update auth.users set encrypted_password = crypt(${tag}${password}${tag}, gen_salt('bf'));`,
    "commit;",
    "select '[]'::json as r;",
  ].join("\n");
}

export function sqlFkHuerfanas(fks) {
  if (fks.length === 0) return `select '[]'::json as r`;
  const partes = fks.map((fk) => {
    const noNulo = fk.cols.map((c) => `h.${ident(c)} is not null`).join(" and ");
    const igual = fk.cols.map((c, i) => `p.${ident(fk.pcols[i])} = h.${ident(c)}`).join(" and ");
    return `select '${fk.nombre}' as fk, count(*)::bigint as n from ${fk.hijo} h where ${noNulo} and not exists (select 1 from ${fk.padre} p where ${igual})`;
  });
  return `select coalesce(json_agg(x), '[]'::json) as r from (${partes.join(" union all ")}) x`;
}

/** Huella por tabla (conteo + md5 de las filas ordenadas) para comparar corridas sin imprimir datos. */
export function sqlHuellas(tablas, columnasAuth) {
  const partes = tablas.map(
    (t) => `select '${t}' as tabla, count(*)::bigint as n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as md5 from public.${ident(t)} x`,
  );
  const authCols = columnasAuth.filter((c) => c !== "encrypted_password").map(ident).join(", ");
  partes.push(
    `select 'auth.users' as tabla, count(*)::bigint as n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as md5 from (select ${authCols} from auth.users) x`,
  );
  return `select coalesce(json_agg(y), '[]'::json) as r from (${partes.join(" union all ")}) y`;
}

// ---------------------------------------------------------------------------
// Orquestación
// ---------------------------------------------------------------------------

async function r(consultar, sql) {
  const filas = await consultar(sql);
  const v = filas?.[0]?.r;
  return typeof v === "string" ? JSON.parse(v) : (v ?? []);
}

function porTabla(columnas, esquema) {
  const mapa = new Map();
  for (const c of columnas) {
    if (c.table_schema !== esquema) continue;
    if (!mapa.has(c.table_name)) mapa.set(c.table_name, []);
    mapa.get(c.table_name).push(c);
  }
  return mapa;
}

function insertables(cols) {
  return cols.filter((c) => c.is_generated !== "ALWAYS" && c.identity_generation !== "ALWAYS").map((c) => c.column_name);
}

function lotes(filas) {
  const salida = [];
  let actual = [];
  let tam = 0;
  for (const f of filas) {
    const t = JSON.stringify(f).length;
    if (actual.length > 0 && tam + t > TAM_LOTE_BYTES) {
      salida.push(actual);
      actual = [];
      tam = 0;
    }
    actual.push(f);
    tam += t;
  }
  if (actual.length > 0) salida.push(actual);
  return salida;
}

/**
 * Lee metadatos de los dos lados y arma el plan. No escribe.
 * @param leerProd (sql) => filas — solo SELECT
 * @param consultarDev (sql) => filas
 */
export async function planificar({ leerProd, consultarDev }) {
  const prod = (sql) => leerProd(soloLectura(sql));
  const [colsProd, colsDev, pkProd] = [await r(prod, SQL_COLUMNAS), await r(consultarDev, SQL_COLUMNAS), await r(prod, SQL_PK)];
  const tProd = porTabla(colsProd, "public");
  const tDev = porTabla(colsDev, "public");
  const pk = new Map(pkProd.map((x) => [x.tabla, x.pk]));

  const tablas = [];
  const omitidas = [];
  const columnasSoloProd = [];
  const columnas = {};
  for (const { nombre, opcional } of TABLAS) {
    if (!tProd.has(nombre)) {
      if (!opcional) throw new Error(`replica: la tabla ${nombre} no existe en producción.`);
      omitidas.push(nombre);
      continue;
    }
    if (!tDev.has(nombre)) throw new Error(`replica: la tabla ${nombre} no existe en dev; aplicá las migraciones primero.`);
    if (!pk.get(nombre)) throw new Error(`replica: la tabla ${nombre} no tiene PK en producción.`);
    const enDev = new Set(insertables(tDev.get(nombre)));
    const deProd = tProd.get(nombre).map((c) => c.column_name);
    columnas[nombre] = deProd.filter((c) => enDev.has(c));
    columnasSoloProd.push(...deProd.filter((c) => !enDev.has(c) && !tDev.get(nombre).some((d) => d.column_name === c)).map((c) => `${nombre}.${c}`));
    tablas.push(nombre);
  }

  const faltan = columnasSinClasificar(colsProd, tablas);
  if (faltan.length > 0) {
    throw new Error(`replica: columnas sin clasificar (agregalas a ANONIMIZAR o CONSERVAR): ${faltan.join(", ")}`);
  }

  const authProd = new Set(colsProd.filter((c) => c.table_schema === "auth").map((c) => c.column_name));
  const authDev = new Set(insertables(colsDev.filter((c) => c.table_schema === "auth")));
  const columnasAuth = Object.keys(AUTH_COLUMNAS).filter((c) => authProd.has(c) && authDev.has(c));
  if (!columnasAuth.includes("id") || !columnasAuth.includes("email")) {
    throw new Error("replica: auth.users sin id/email en alguno de los dos proyectos.");
  }

  const conteosProd = await r(prod, sqlConteos(tablas));
  // Se vacía todo lo que existe en dev, también las tablas que prod todavía no tiene (GOZS-1763):
  // si no, el TRUNCATE de perfiles choca con la FK de organizacion_miembros.
  // GOZS-1764: si prod todavía no tiene organizaciones, dev conserva su org GOZS (y su feature):
  // las filas replicadas sin organizacion_id toman GOZS por el DEFAULT de la columna (NOT NULL).
  const conservarOrgDev = new Set(omitidas.includes("organizaciones") ? ["organizaciones", "organizacion_features"] : []);
  const vaciar = TABLAS.map((t) => t.nombre).filter((t) => tDev.has(t) && !conservarOrgDev.has(t));
  return { tablas, vaciar, omitidas, columnas, columnasSoloProd, columnasAuth, pk: Object.fromEntries(pk), conteosProd };
}

async function leerTodo(prod, sqlPagina) {
  const todas = [];
  for (let offset = 0; ; offset += TAM_PAGINA) {
    const pagina = await r(prod, sqlPagina(offset));
    todas.push(...pagina);
    if (pagina.length < TAM_PAGINA) return todas;
  }
}

/** Replica prod → dev con anonimización. Devuelve el resumen de la verificación. */
export async function replicar({ leerProd, consultarDev, passwordDev, log = () => {} }) {
  const plan = await planificar({ leerProd, consultarDev });
  const prod = (sql) => leerProd(soloLectura(sql));

  await consultarDev(sqlVaciarDev(plan.vaciar));
  log("dev vaciado");

  const usuarios = await leerTodo(prod, (o) => sqlLeerAuth(plan.columnasAuth, o));
  for (const lote of lotes(usuarios.map(anonimizarUsuarioAuth))) {
    await consultarDev(sqlInsertarLote("auth.users", plan.columnasAuth, lote));
  }
  log(`auth.users: ${usuarios.length}`);
  if (passwordDev) await consultarDev(sqlFijarPassword(passwordDev));

  for (const tabla of plan.tablas) {
    const filas = await leerTodo(prod, (o) => sqlLeerPagina(tabla, plan.pk[tabla], o));
    for (const lote of lotes(filas.map((f) => anonimizarFila(tabla, f)))) {
      await consultarDev(sqlInsertarLote(`public.${ident(tabla)}`, plan.columnas[tabla], lote));
    }
    log(`${tabla}: ${filas.length}`);
  }
  await consultarDev(sqlReconciliarDerivados());
  log("proyecciones derivadas recalculadas");
  return verificar({ leerProd, consultarDev, plan });
}

/**
 * Verifica: conteos prod = dev, FK sin huérfanas en dev y ningún valor
 * anonimizado de dev igual a un valor de prod en la misma columna.
 */
export async function verificar({ leerProd, consultarDev, plan: planPrevio }) {
  const plan = planPrevio ?? (await planificar({ leerProd, consultarDev }));
  const prod = (sql) => leerProd(soloLectura(sql));

  const conteosDev = await r(consultarDev, sqlConteos(plan.tablas));
  const nDev = new Map(conteosDev.map((c) => [c.tabla, Number(c.n)]));
  const conteos = plan.conteosProd.map((c) => ({ tabla: c.tabla, prod: Number(c.n), dev: nDev.get(c.tabla) ?? -1 }));
  const conteosDistintos = conteos.filter((c) => c.prod !== c.dev);

  const fks = (await r(consultarDev, SQL_FKS)).filter((fk) => fk.cols && fk.pcols);
  const huerfanas = (await r(consultarDev, sqlFkHuerfanas(fks))).filter((x) => Number(x.n) > 0);

  const coincidenciasPii = [];
  const comparar = async (etiqueta, sqlProd, sqlDev, columnas) => {
    const vistos = new Map(columnas.map((c) => [c, new Set()]));
    for (const f of await leerTodo(prod, sqlProd)) {
      for (const c of columnas) if (f[c] !== null && f[c] !== undefined && f[c] !== "") vistos.get(c).add(JSON.stringify(f[c]));
    }
    for (const f of await leerTodo(consultarDev, sqlDev)) {
      for (const c of columnas) {
        if (f[c] !== null && f[c] !== undefined && f[c] !== "" && vistos.get(c).has(JSON.stringify(f[c]))) {
          coincidenciasPii.push(`${etiqueta}.${c}`);
        }
      }
    }
  };
  for (const tabla of plan.tablas) {
    const cols = Object.keys(ANONIMIZAR[tabla] ?? {}).filter(
      (c) => plan.columnas[tabla].includes(c) && ANONIMIZAR[tabla][c] !== "json",
    );
    if (cols.length === 0) continue;
    const sql = (o) => sqlLeerPagina(tabla, plan.pk[tabla], o);
    await comparar(tabla, sql, sql, cols);
  }
  const authPii = plan.columnasAuth.filter((c) => AUTH_COLUMNAS[c] === "email" || AUTH_COLUMNAS[c] === "telefono");
  await comparar("auth.users", (o) => sqlLeerAuth(authPii, o), (o) => sqlLeerAuth(authPii, o), authPii);

  const huellas = await r(consultarDev, sqlHuellas(plan.tablas, plan.columnasAuth));
  const ok = conteosDistintos.length === 0 && huerfanas.length === 0 && coincidenciasPii.length === 0;
  return {
    ok,
    conteos,
    conteosDistintos,
    huerfanas,
    coincidenciasPii: [...new Set(coincidenciasPii)],
    huellas,
    omitidas: plan.omitidas,
    columnasSoloProd: plan.columnasSoloProd,
  };
}

// ---------------------------------------------------------------------------
// Clientes Management API y CLI
// ---------------------------------------------------------------------------

/** Mensaje de error sin datos: primera línea y sin el contenido entre paréntesis (filas, claves). */
export function errorSinDatos(texto) {
  return String(texto).split(/\\n|\n/)[0].replace(/\([^)]*\)/g, "(…)").slice(0, 300);
}

export function crearClientes({ accessToken, fetchImpl = fetch }) {
  if (!accessToken) throw new Error("replica: falta SUPABASE_ACCESS_TOKEN.");
  const consultar = (ref, soloLecturaApi) => async (sql) => {
    const res = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(soloLecturaApi ? { query: sql, read_only: true } : { query: sql }),
    });
    const cuerpo = await res.text();
    if (!res.ok) throw new Error(`replica: Management API ${res.status} en ${ref}: ${errorSinDatos(cuerpo)}`);
    return JSON.parse(cuerpo);
  };
  const leerProdCrudo = consultar(PROYECTO_PRODUCCION, true);
  return {
    leerProd: async (sql) => leerProdCrudo(soloLectura(sql)),
    consultarDev: consultar(validarProyectoDev(PROYECTO_DEV), false),
  };
}

export function parsearArgs(argv) {
  let modo = "plan";
  for (const arg of argv) {
    if (arg === "--execute") modo = "execute";
    else if (arg === "--verify") modo = "verify";
    else throw new Error(`replica: argumento desconocido ${arg}`);
  }
  return { modo };
}

function imprimirVerificacion(v) {
  console.log(`verificación: ${v.ok ? "OK" : "FALLA"}`);
  for (const c of v.conteos) console.log(`  ${c.tabla}: prod ${c.prod} / dev ${c.dev}${c.prod === c.dev ? "" : "  ← distinto"}`);
  console.log(`  FK huérfanas: ${v.huerfanas.length === 0 ? "0" : v.huerfanas.map((h) => `${h.fk}=${h.n}`).join(", ")}`);
  console.log(`  columnas con valores iguales a prod: ${v.coincidenciasPii.length === 0 ? "0" : v.coincidenciasPii.join(", ")}`);
  if (v.omitidas.length) console.log(`  tablas opcionales ausentes en prod: ${v.omitidas.join(", ")}`);
  if (v.columnasSoloProd.length) console.log(`  columnas de prod que dev ya no tiene (no se copian): ${v.columnasSoloProd.join(", ")}`);
  const huella = createHash("sha256").update(JSON.stringify(v.huellas)).digest("hex").slice(0, 16);
  console.log(`  huella de dev: ${huella} (igual en dos corridas = idempotente)`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { modo } = parsearArgs(argv);
  const clientes = crearClientes({ accessToken: env.SUPABASE_ACCESS_TOKEN });
  if (modo === "plan") {
    const plan = await planificar(clientes);
    console.log(`replica ${PROYECTO_PRODUCCION} → ${PROYECTO_DEV}: PLAN (sin cambios; --execute para replicar)`);
    for (const c of plan.conteosProd) console.log(`  ${c.tabla}: ${c.n}`);
    if (plan.omitidas.length) console.log(`  tablas opcionales ausentes en prod: ${plan.omitidas.join(", ")}`);
    if (plan.columnasSoloProd.length) console.log(`  columnas de prod que dev ya no tiene: ${plan.columnasSoloProd.join(", ")}`);
    return plan;
  }
  const v =
    modo === "execute"
      ? await replicar({ ...clientes, passwordDev: env.REPLICA_DEV_PASSWORD, log: (m) => console.log(`  ${m}`) })
      : await verificar(clientes);
  imprimirVerificacion(v);
  if (!v.ok) process.exitCode = 1;
  return v;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? errorSinDatos(error.message) : "replica: error");
    process.exit(1);
  });
}
