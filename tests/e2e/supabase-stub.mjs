// Stub de Supabase para E2E: Auth, PostgREST (tablas, filtros, joins y RPCs), Storage y registro de llamadas.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __stubDir = path.dirname(fileURLToPath(import.meta.url));
// GOZS-1520: sustitutos y avisos con la taxonomía de 9 bloques (mismos datos que la migración 20261226120000).
const TAXONOMIA_JSON_PATH = path.resolve(
  __stubDir,
  "../../supabase/seed_data/taxonomia-9-bloques-gozs-1520.json",
);

let defaultSustitutosMolestia = [];
let defaultAvisosBloque = [];
try {
  const taxonomia = JSON.parse(fs.readFileSync(TAXONOMIA_JSON_PATH, "utf8"));
  defaultSustitutosMolestia = (taxonomia.sustitutos_por_molestia || []).map((s, idx) => ({
    id: `00000000-0000-4000-9000-${String(idx + 1).padStart(12, "0")}`,
    bloque_num: s.bloque_num,
    bloque: s.bloque,
    zona_molestia: s.zona_molestia,
    opciones_codigos: s.opciones_codigos,
  }));
  defaultAvisosBloque = (taxonomia.avisos_por_bloque || []).map((a, idx) => ({
    id: `00000000-0000-4000-9100-${String(idx + 1).padStart(12, "0")}`,
    bloque_num: a.bloque_num,
    bloque: a.bloque,
    aviso: a.aviso,
  }));
} catch {
  // Si el archivo no existe en un entorno parcial, se devuelven listas vacías.
}

const PORT = Number(process.env.STUB_PORT || 54321);
const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "coach-e2e@gozster.test",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};

// Fixtures opcionales por tabla (GOZS-297 / GOZS-580): PUT /__e2e/fixtures, DELETE /__e2e/fixtures.
let fixtures = {};
let llamadas = [];
// GOZS-1299: toda petición a PostgREST (lecturas incluidas), para contar pedidos de datos por navegación.
let peticiones = [];
let forceStorageErrorStatus = null;
// Fallos forzados de lectura por tabla (GOZS-897): PUT /__e2e/fallos {tabla: status}; GET /rest/v1/<tabla> responde ese status.
let fallosTabla = {};
const storageUploads = new Map();

function readRawBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function tryParseJson(buf) {
  const txt = buf.toString("utf8").trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return txt;
  }
}

function getNestedValue(row, colPath) {
  const parts = colPath.split(".");
  let cur = row;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

function splitTopLevelCommas(str) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (ch === "," && depth === 0) {
      parts.push(str.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(str.slice(start));
  return parts.map((s) => s.trim()).filter(Boolean);
}

function getHoyArgentinaIso() {
  if (typeof fixtures.fecha_referencia === "string" && /^\d{4}-\d{2}-\d{2}/.test(fixtures.fecha_referencia)) {
    return fixtures.fecha_referencia.slice(0, 10);
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function parseListCondition(inner) {
  return inner
    .split(",")
    .map((s) => s.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
}

// OPT-12: `max_rows = 1000` de supabase/config.toml. Una lectura `from()` nunca trae más filas.
const POSTGREST_MAX_ROWS = 1000;
// registro_sesiones_motivo_cambio_dia_check (migración 20261231220000, GOZS-1710).
const MOTIVOS_CAMBIO_DIA = new Set(["CANSANCIO_DEPORTE", "MOLESTIA", "POCO_TIEMPO", "EQUIPO_OCUPADO", "ORDEN_ENTRENADOR"]);

/** OPT-12: categoría de un pago, como `categorizarActividad` y 20261231101200_opt12_kpi_ingresos_mensuales.sql. */
function categoriaIngreso(actividad, servicioNombre) {
  const act = String(actividad ?? "").trim().toUpperCase();
  const serv = String(servicioNombre ?? "").trim().toUpperCase();
  if (act === "BOXEO" || act === "BOX" || serv.includes("BOX")) return "BOXEO";
  if (act === "FUNCIONAL" || serv.includes("FUNCIONAL")) return "FUNCIONAL";
  return "RUTINAS";
}

/** OPT-12: día civil AR (UTC-3, sin horario de verano) de un timestamp. */
function diaCivilAr(ts) {
  const t = Date.parse(ts);
  if (Number.isNaN(t)) return null;
  return new Date(t - 3 * 3_600_000).toISOString().slice(0, 10);
}

function matchesCondition(actual, cond) {
  // PostgREST admite valores entre comillas dobles en `or`/`and` (p. ej. timestamps del keyset de GOZS-1439).
  cond = cond.replace(/^((?:not\.)?\w+)\."(.*)"$/, "$1.$2");
  if (cond === "is.null") return actual === null || actual === undefined;
  if (cond === "not.is.null") return actual !== null && actual !== undefined;
  if (cond.startsWith("eq.")) return String(actual) === cond.slice(3);
  if (cond.startsWith("neq.")) return String(actual) !== cond.slice(4);
  if (cond.startsWith("gte.")) {
    const target = cond.slice(4);
    const numA = Number(actual);
    const numT = Number(target);
    if (!Number.isNaN(numA) && !Number.isNaN(numT) && target !== "") return numA >= numT;
    if (target.includes("T")) {
      const tsA = Date.parse(String(actual ?? ""));
      const tsT = Date.parse(target);
      if (!Number.isNaN(tsA) && !Number.isNaN(tsT)) return tsA >= tsT;
    }
    return String(actual ?? "") >= target;
  }
  if (cond.startsWith("lte.")) {
    const target = cond.slice(4);
    const numA = Number(actual);
    const numT = Number(target);
    if (!Number.isNaN(numA) && !Number.isNaN(numT) && target !== "") return numA <= numT;
    if (target.includes("T")) {
      const tsA = Date.parse(String(actual ?? ""));
      const tsT = Date.parse(target);
      if (!Number.isNaN(tsA) && !Number.isNaN(tsT)) return tsA <= tsT;
    }
    return String(actual ?? "") <= target;
  }
  if (cond.startsWith("lt.")) {
    const target = cond.slice(3);
    const tsA = Date.parse(String(actual ?? ""));
    const tsT = Date.parse(target);
    if (!Number.isNaN(tsA) && !Number.isNaN(tsT)) return tsA < tsT;
    const numA = Number(actual);
    const numT = Number(target);
    if (!Number.isNaN(numA) && !Number.isNaN(numT)) return numA < numT;
    return String(actual ?? "") < target;
  }
  if (cond.startsWith("gt.")) {
    const target = cond.slice(3);
    const tsA = Date.parse(String(actual ?? ""));
    const tsT = Date.parse(target);
    if (!Number.isNaN(tsA) && !Number.isNaN(tsT)) return tsA > tsT;
    return String(actual ?? "") > target;
  }
  if (cond.startsWith("in.(") && cond.endsWith(")")) {
    const list = parseListCondition(cond.slice(4, -1));
    return list.includes(String(actual));
  }
  if (cond.startsWith("not.in.(") && cond.endsWith(")")) {
    const list = parseListCondition(cond.slice(8, -1));
    return !list.includes(String(actual));
  }
  if (cond.startsWith("ilike.") || cond.startsWith("like.")) {
    const caseInsensitive = cond.startsWith("ilike.");
    const pattern = cond.slice(caseInsensitive ? 6 : 5);
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
    const re = new RegExp(`^${escaped}$`, caseInsensitive ? "i" : "");
    return re.test(String(actual ?? ""));
  }
  return true;
}

const esAlumnoRow = (p) => p?.rol === "ALUMNO" || p?.tambien_entrena === true;

function buildActivePerfilRow(activeUser) {
  return {
    id: activeUser.id,
    email: activeUser.email ?? USER.email,
    nombre_completo: "Coach E2E",
    rol: fixtures.rol || "ENTRENADOR",
    // GOZS-1412: el coach por defecto de los fixtures tiene el permiso financiero que da el ADMIN;
    // un fixture lo apaga con `perfil: { acceso_financiero: false }`.
    acceso_financiero: true,
    ...(fixtures.perfil || {}),
  };
}

function getAllPerfiles(activeUser) {
  const byId = new Map();
  const activeRow = buildActivePerfilRow(activeUser);
  const addRow = (r) => {
    if (!r || !r.id) return;
    const prev = byId.get(r.id);
    byId.set(r.id, prev ? { ...prev, ...r } : { ...r });
  };
  if (Array.isArray(fixtures.perfiles)) {
    for (const p of fixtures.perfiles) addRow(p);
  }
  if (Array.isArray(fixtures.staff)) {
    for (const s of fixtures.staff) addRow(s);
  }
  if (Array.isArray(fixtures.alumnos)) {
    for (const a of fixtures.alumnos) addRow({ rol: "ALUMNO", ...a });
  }
  // El perfil del usuario autenticado mantiene prioridad sobre overrides explícitos de fixtures.perfil/rol.
  const existingActive = byId.get(activeRow.id);
  byId.set(activeRow.id, existingActive ? { ...existingActive, ...activeRow } : activeRow);
  return Array.from(byId.values());
}

function deriveDolorActivo(activeUser) {
  if (Array.isArray(fixtures.v_dolor_activo)) return fixtures.v_dolor_activo;
  if (!Array.isArray(fixtures.alumno_historial_dolor)) return null;
  const perfilesMap = new Map(getAllPerfiles(activeUser).map((p) => [p.id, p]));
  const ejerciciosMap = new Map(
    (Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : []).map((e) => [e.id, e]),
  );
  return fixtures.alumno_historial_dolor
    .filter((h) => String(h.estado || "PENDIENTE").toUpperCase() !== "RESUELTO")
    .map((h) => {
      const p = perfilesMap.get(h.alumno_id);
      const ej = ejerciciosMap.get(h.ejercicio_id);
      const eva = Number(h.eva ?? 5);
      const esAlarma = Boolean(h.es_sintoma_alarma) || h.severidad === "CRITICA";
      const nivel = esAlarma || eva >= 7 ? "alto" : eva >= 4 ? "medio" : "bajo";
      return {
        id: h.id,
        alumno_id: h.alumno_id,
        alumno_nombre: h.alumno_nombre ?? p?.nombre_completo ?? null,
        alumno_email: h.alumno_email ?? p?.email ?? null,
        ejercicio_id: h.ejercicio_id ?? null,
        ejercicio_nombre: h.ejercicio_nombre ?? ej?.nombre ?? null,
        zona_articular: h.zona_articular,
        eva,
        severidad: h.severidad ?? (eva >= 7 ? "AGUDO" : eva >= 4 ? "MODERADO" : "LEVE"),
        nivel: h.nivel ?? nivel,
        estado: h.estado ?? "PENDIENTE",
        estado_recuperacion: h.estado_recuperacion ?? "ACTIVO",
        momento_aparicion: h.momento_aparicion ?? null,
        es_sintoma_alarma: Boolean(h.es_sintoma_alarma),
        sintomas_alarma: Array.isArray(h.sintomas_alarma) ? h.sintomas_alarma : [],
        notas_alumno: h.notas_alumno ?? null,
        notas_profesor: h.notas_profesor ?? null,
        fecha_reporte: h.fecha_reporte ?? getHoyArgentinaIso(),
        created_at: h.created_at ?? new Date().toISOString(),
        updated_at: h.updated_at ?? new Date().toISOString(),
      };
    });
}

function deriveEstadoAlumno() {
  if (Array.isArray(fixtures.v_estado_alumno)) return fixtures.v_estado_alumno;
  if (!Array.isArray(fixtures.alumnos) || !Array.isArray(fixtures.contrataciones)) return null;

  const hoy = getHoyArgentinaIso();
  const hoyMs = Date.parse(`${hoy}T00:00:00Z`);
  const cobros = Array.isArray(fixtures.cobros) ? fixtures.cobros : [];

  const refPorAlumno = new Map();
  const contratacionesOrdenadas = [...fixtures.contrataciones].sort((a, b) => {
    const byFin = String(b.fecha_fin ?? "").localeCompare(String(a.fecha_fin ?? ""));
    if (byFin !== 0) return byFin;
    return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  });
  for (const c of contratacionesOrdenadas) {
    if (c?.alumno_id && !refPorAlumno.has(c.alumno_id)) {
      refPorAlumno.set(c.alumno_id, c);
    }
  }

  const deudaPorAlumno = new Map();
  for (const cb of cobros) {
    if (!cb?.alumno_id || cb.estado === "PAGADO") continue;
    const venc = String(cb.fecha_vencimiento ?? "").slice(0, 10);
    if (venc && venc < hoy) {
      const prev = deudaPorAlumno.get(cb.alumno_id) ?? { count: 0, min: venc };
      prev.count += 1;
      if (venc < prev.min) prev.min = venc;
      deudaPorAlumno.set(cb.alumno_id, prev);
    }
  }

  return fixtures.alumnos.map((p) => {
    const r = refPorAlumno.get(p.id) ?? null;
    const d = deudaPorAlumno.get(p.id) ?? null;
    const cobrosVencidos = d?.count ?? 0;
    const fechaFin = r?.fecha_fin ? String(r.fecha_fin).slice(0, 10) : null;
    const diasAviso = Number(r?.dias_aviso_previo ?? 5);
    let estado = "AL_DIA";
    if (!r) {
      estado = "SIN_CONTRATACION";
    } else if (r.estado === "EN_PAUSA") {
      estado = "EN_PAUSA";
    } else if (cobrosVencidos > 0 || r.estado === "VENCIDA" || (fechaFin && fechaFin < hoy)) {
      estado = "VENCIDA";
    } else if (r.estado === "PENDIENTE_RENOVACION") {
      estado = "PENDIENTE";
    } else if (fechaFin) {
      const diffDias = Math.round((Date.parse(`${fechaFin}T00:00:00Z`) - hoyMs) / 86_400_000);
      if (diffDias <= diasAviso) estado = "POR_VENCER";
    }
    return {
      alumno_id: p.id,
      profesor_asignado_id: p.profesor_asignado_id ?? null,
      contratacion_id: r?.id ?? null,
      estado_contratacion: r?.estado ?? null,
      fecha_vencimiento: fechaFin,
      cobros_vencidos: cobrosVencidos,
      primer_vencimiento_impago: d?.min ?? null,
      estado,
      al_dia: estado === "AL_DIA" || estado === "POR_VENCER",
    };
  });
}

// GOZS-1653 (OPT-13): mismas reglas que public.mi_progreso_alumno (zona de Buenos Aires, 90 días, 4 ejercicios, 12 puntos).
function miProgresoStub(sesiones, series, idsSesion, nombreDe, esAprox, ms, pVersion) {
  const ZONA = "America/Argentina/Buenos_Aires";
  const anioMes = (f) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit" }).format(new Date(f));
  const ahora = new Date();
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(ahora);
  const maxUpd = sesiones.reduce((m, x) => (String(x.updated_at ?? "") > m ? String(x.updated_at ?? "") : m), "-");
  const version = `${hoy}|${sesiones.length}|${maxUpd}`;
  if (pVersion && pVersion === version) return { version, sinCambios: true };
  const actual = anioMes(ahora);
  const [a, m] = actual.split("-").map(Number);
  const anterior = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
  const delMes = sesiones.filter((x) => anioMes(x.fecha) === actual);
  const validas = series
    .filter((x) => x.completada && Number(x.reps_hechas) >= 1 && !esAprox(x.set_type))
    .map((x) => ({ ...x, fecha: idsSesion.get(x.sesion_id).fecha, peso: Number(x.peso_kg ?? 0), reps: Number(x.reps_hechas) }));
  const corte = ahora.getTime() - 2160 * 3600 * 1000;
  const recientes = validas.filter((x) => ms(x.fecha) >= corte);
  const base = recientes.length > 0 ? recientes : validas;
  const porEj = new Map();
  for (const x of base) {
    const e = porEj.get(x.ejercicio_id) ?? { ses: new Set(), max: 0 };
    e.ses.add(x.sesion_id);
    e.max = Math.max(e.max, x.peso);
    porEj.set(x.ejercicio_id, e);
  }
  const top = [...porEj.entries()]
    .sort((p, q) => q[1].ses.size - p[1].ses.size || q[1].max - p[1].max || (p[0] < q[0] ? -1 : 1))
    .slice(0, 4)
    .map(([id]) => id);
  const ejercicios = top.map((id) => {
    const grupos = new Map();
    for (const x of validas.filter((v) => v.ejercicio_id === id)) grupos.set(x.sesion_id, [...(grupos.get(x.sesion_id) ?? []), x]);
    const puntos = [...grupos.values()]
      .map((g) => {
        const ep = g.filter((x) => x.reps <= 12 && x.peso > 0).map((x) => x.peso * (1 + x.reps / 30));
        return { fecha: g[0].fecha, peso_max_kg: Math.max(...g.map((x) => x.peso)), reps_max: Math.max(...g.map((x) => x.reps)), epley_max_kg: ep.length ? Math.max(...ep) : 0 };
      })
      .sort((p, q) => ms(p.fecha) - ms(q.fecha))
      .slice(-12);
    return { ejercicio_id: id, nombre: nombreDe.get(id) ?? "Ejercicio", a_peso_corporal: puntos.length > 0 && puntos.every((p) => p.peso_max_kg === 0), puntos };
  });
  return {
    version,
    sesiones_mes: delMes.length,
    sesiones_mes_anterior: sesiones.filter((x) => anioMes(x.fecha) === anterior).length,
    volumen_mes_kg: delMes.reduce((t, x) => t + Number(x.effective_volume_kg ?? 0), 0),
    ejercicios,
  };
}

// GOZS-1653 (OPT-13): mismas reglas que public.historial_sesiones_alumno (cursor fecha DESC, id DESC; records contra todo el historial).
function historialStub(sesiones, series, nombreDe, esAprox, ms, body) {
  const limite = Math.min(Math.max(Number(body?.p_limite) || 20, 1), 50);
  const desc = (p, q) => ms(q.fecha) - ms(p.fecha) || (p.id < q.id ? 1 : p.id > q.id ? -1 : 0);
  const cron = [...sesiones].sort((p, q) => desc(q, p));
  const records = new Map();
  const maxPrevio = new Map();
  for (const ses of cron) {
    const mejores = new Map();
    for (const x of series.filter((y) => y.sesion_id === ses.id && !esAprox(y.set_type))) {
      mejores.set(x.ejercicio_id, Math.max(mejores.get(x.ejercicio_id) ?? -Infinity, Number(x.peso_kg ?? 0)));
    }
    let n = 0;
    for (const [ej, mejor] of mejores) {
      const previo = maxPrevio.get(ej);
      if (previo !== undefined && mejor > previo) n += 1;
      maxPrevio.set(ej, Math.max(previo ?? -Infinity, mejor));
    }
    records.set(ses.id, n);
  }
  let orden = [...sesiones].sort(desc);
  if (body?.p_antes_fecha) {
    const cf = ms(body.p_antes_fecha);
    const cid = body.p_antes_id ?? "ffffffff-ffff-ffff-ffff-ffffffffffff";
    orden = orden.filter((x) => ms(x.fecha) < cf || (ms(x.fecha) === cf && x.id < cid));
  }
  const pagina = orden.slice(0, limite);
  const ultima = pagina[pagina.length - 1];
  return {
    sesiones: pagina.map((ses) => ({
      id: ses.id, alumno_id: ses.alumno_id, dia_id: ses.dia_id ?? null, fecha: ses.fecha, estado: ses.estado ?? null,
      duracion_minutos: ses.duracion_minutos ?? null, volumen_total_kg: ses.volumen_total_kg ?? null,
      effective_volume_kg: ses.effective_volume_kg ?? null, motivo_cambio_dia: ses.motivo_cambio_dia ?? null,
      dia_sugerido_id: ses.dia_sugerido_id ?? null, records: records.get(ses.id) ?? 0,
      series: series
        .filter((x) => x.sesion_id === ses.id)
        .map(({ alumno_id: _a, notas: _n, ...x }) => ({ ...x, ejercicio_nombre: nombreDe.get(x.ejercicio_id) ?? null })),
    })),
    siguiente: orden.length > limite && ultima ? { fecha: ultima.fecha, id: ultima.id } : null,
  };
}

function derivePrs() {
  if (Array.isArray(fixtures.v_prs)) return fixtures.v_prs;
  if (!Array.isArray(fixtures.registro_series) || !Array.isArray(fixtures.registro_sesiones)) return null;
  const sesionesMap = new Map(fixtures.registro_sesiones.map((s) => [s.id, s]));
  const bestByKey = new Map();
  for (const rs of fixtures.registro_series) {
    if (!rs?.completada) continue;
    const peso = Number(rs.peso_kg ?? 0);
    const reps = Number(rs.reps_hechas ?? 0);
    if (peso <= 0 || reps <= 0) continue;
    if (rs.set_type === "WARMUP" || rs.set_type === "W") continue;
    const ses = sesionesMap.get(rs.sesion_id);
    if (!ses?.alumno_id) continue;
    const fecha = String(ses.fecha ?? "").slice(0, 10);
    const key = `${ses.alumno_id}::${rs.ejercicio_id}`;
    const candidate = {
      alumno_id: ses.alumno_id,
      ejercicio_id: rs.ejercicio_id,
      peso_kg: peso,
      reps,
      fecha,
      serie_id: rs.id,
    };
    const prev = bestByKey.get(key);
    if (
      !prev ||
      candidate.peso_kg > prev.peso_kg ||
      (candidate.peso_kg === prev.peso_kg && candidate.reps > prev.reps) ||
      (candidate.peso_kg === prev.peso_kg && candidate.reps === prev.reps && candidate.fecha < prev.fecha)
    ) {
      bestByKey.set(key, candidate);
    }
  }
  return Array.from(bestByKey.values());
}

// Árbol `dias_rutina(*, ejercicios_en_rutina(*, ejercicios(*)))` que pide fetchPlanAlumno (GOZS-1255).
function anidarDiasRutina(dias) {
  const eers = Array.isArray(fixtures.ejercicios_en_rutina) ? fixtures.ejercicios_en_rutina : [];
  const ejercicios = Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : [];
  return dias.map((d) => ({
    ...d,
    ejercicios_en_rutina: eers
      .filter((er) => er.dia_id === d.id)
      .map((er) => ({ ...er, ejercicios: ejercicios.find((e) => e.id === er.ejercicio_id) ?? null })),
  }));
}

// Embeds `planes:planes_entrenamiento!alumno_id(*)` y `activo:...(id, dias_rutina(...))` de PLAN_ALUMNO_SELECT,
// con el filtro `activo.estado=eq.ACTIVO`, orden created_at desc y límite 1 en `activo` (GOZS-1255).
function anidarPlanesEnPerfil(perfil, select, searchParams) {
  if (!select.includes("planes_entrenamiento!alumno_id")) return perfil;
  const planes = (Array.isArray(fixtures.planes_entrenamiento) ? fixtures.planes_entrenamiento : [])
    .filter((p) => p.alumno_id === perfil.id)
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  const out = { ...perfil, planes: planes.map((p) => ({ ...p })) };
  if (select.includes("activo:planes_entrenamiento")) {
    const estado = searchParams.get("activo.estado");
    const dias = Array.isArray(fixtures.dias_rutina) ? fixtures.dias_rutina : [];
    out.activo = planes
      .filter((p) => !estado || matchesCondition(p.estado, estado))
      .slice(0, 1)
      .map((p) => ({ id: p.id, dias_rutina: anidarDiasRutina(dias.filter((d) => d.plan_id === p.id)) }));
  }
  return out;
}

function applyPostgrestQuery(tabla, rawRows, searchParams, activeUser, rangeHeader) {
  let rows = rawRows.map((r) => ({ ...r }));
  const select = searchParams.get("select") || "*";
  const allPerfiles = activeUser ? getAllPerfiles(activeUser) : [];
  const perfilesMap = new Map(allPerfiles.map((p) => [p.id, p]));

  // Joins usados por Coach Studio y la app del alumno
  if (tabla === "perfiles") {
    rows = rows.map((p) => anidarPlanesEnPerfil(p, select, searchParams));
  } else if (tabla === "dias_rutina" && select.includes("ejercicios_en_rutina(")) {
    rows = anidarDiasRutina(rows);
  } else if (tabla === "registro_series") {
    const sesiones = Array.isArray(fixtures.registro_sesiones) ? fixtures.registro_sesiones : [];
    const ejercicios = Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : [];
    const innerSesiones = select.includes("registro_sesiones!inner");
    const joinSesiones = innerSesiones || select.includes("registro_sesiones(");
    const joinEjercicios = select.includes("ejercicios(");

    if (joinSesiones) {
      rows = rows
        .map((r) => {
          const ses = sesiones.find((s) => s.id === r.sesion_id) || null;
          return { ...r, registro_sesiones: ses ? { fecha: ses.fecha, alumno_id: ses.alumno_id } : null };
        })
        .filter((r) => !innerSesiones || r.registro_sesiones !== null);
    }
    if (joinEjercicios) {
      rows = rows.map((r) => {
        const ej = ejercicios.find((e) => e.id === r.ejercicio_id) || null;
        return { ...r, ejercicios: ej ? { id: ej.id, nombre: ej.nombre } : null };
      });
    }
  } else if (tabla === "registro_sesiones" && select.includes("registro_series")) {
    const series = Array.isArray(fixtures.registro_series) ? fixtures.registro_series : [];
    const ejercicios = Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : [];
    const joinEjercicios = select.includes("ejercicios(");
    rows = rows.map((ses) => {
      const sesSeries = series
        .filter((s) => s.sesion_id === ses.id)
        .map((s) => {
          if (!joinEjercicios) return { ...s };
          const ej = ejercicios.find((e) => e.id === s.ejercicio_id) || null;
          return { ...s, ejercicios: ej ? { id: ej.id, nombre: ej.nombre } : null };
        });
      return { ...ses, registro_series: sesSeries };
    });
  } else if (tabla === "conversaciones" && select.includes("mensajes")) {
    const mensajes = Array.isArray(fixtures.mensajes) ? fixtures.mensajes : [];
    // GOZS-1439: cada embed (`mensajes` o `alias:mensajes`) aplica sus filtros, `alias.order` y `alias.limit`.
    const alias = [...select.matchAll(/(?:(\w+):)?mensajes\s*\(/g)].map((m) => m[1] || "mensajes");
    const embed = (c, nombre) => {
      let ms = mensajes.filter((m) => m.conversacion_id === c.id);
      for (const [key, value] of searchParams.entries()) {
        if (!key.startsWith(`${nombre}.`)) continue;
        const col = key.slice(nombre.length + 1);
        if (col !== "order" && col !== "limit") ms = ms.filter((m) => matchesCondition(m[col], value));
      }
      const orden = searchParams.get(`${nombre}.order`);
      if (orden) {
        const [col, dir] = orden.split(".");
        ms = [...ms].sort((a, b) => String(a[col] ?? "").localeCompare(String(b[col] ?? "")) * (dir === "desc" ? -1 : 1));
      }
      const limite = Number(searchParams.get(`${nombre}.limit`));
      return limite > 0 ? ms.slice(0, limite) : ms;
    };
    rows = rows.map((c) => ({ ...c, ...Object.fromEntries(alias.map((a) => [a, embed(c, a)])) }));
  } else if (tabla === "clases" && select.includes("reservas(")) {
    const reservas = Array.isArray(fixtures.reservas) ? fixtures.reservas : [];
    rows = rows.map((c) => ({
      ...c,
      reservas: reservas.filter((r) => r.clase_id === c.id),
    }));
  } else if (tabla === "reservas" && /clases(!inner)?\(/.test(select)) {
    // GOZS-1408: Ranking acota las reservas por la fecha de su clase (`clases!inner(inicio)` + `clases.inicio=gte/lte`).
    // GOZS-1671: la Athlete App usa el mismo filtro (solo `gte`), igual que el bloque `clases` de `sync_alumno`.
    const clases = Array.isArray(fixtures.clases) ? fixtures.clases : [];
    const inner = select.includes("clases!inner(");
    rows = rows
      .map((r) => {
        const c = clases.find((x) => x.id === r.clase_id) || null;
        return { ...r, clases: c ? { inicio: c.inicio } : null };
      })
      .filter((r) => !inner || r.clases !== null);
  } else if (tabla === "reservas" && select.includes("perfiles")) {
    rows = rows.map((r) => {
      const p = perfilesMap.get(r.alumno_id) || null;
      const nombre = p?.nombre_completo ?? r.alumno_nombre ?? null;
      return {
        ...r,
        perfiles: nombre ? { id: p?.id ?? r.alumno_id, nombre_completo: nombre } : null,
      };
    });
  } else if (tabla === "clases_profesores" && select.includes("perfiles")) {
    rows = rows.map((cp) => {
      const p = perfilesMap.get(cp.profesor_id) || null;
      const nombre = p?.nombre_completo ?? cp.profesor_nombre ?? null;
      return {
        ...cp,
        perfiles: nombre ? { id: p?.id ?? cp.profesor_id, nombre_completo: nombre } : null,
      };
    });
  } else if (tabla === "auditoria_cambios" && select.includes("perfiles")) {
    rows = rows.map((row) => {
      const p = perfilesMap.get(row.autorizado_por) || null;
      const autor = p ? { nombre_completo: p.nombre_completo ?? null } : row.autor ?? null;
      return { ...row, autor, perfiles: autor };
    });
  } else if (tabla === "alumno_historial_dolor") {
    const ejercicios = Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : [];
    if (select.includes("perfiles")) {
      rows = rows.map((h) => {
        const p = perfilesMap.get(h.alumno_id) || null;
        return {
          ...h,
          perfiles: p ? { id: p.id, nombre_completo: p.nombre_completo } : null,
        };
      });
    }
    if (select.includes("ejercicios(")) {
      rows = rows.map((h) => {
        const ej = ejercicios.find((e) => e.id === h.ejercicio_id) || null;
        return {
          ...h,
          ejercicios: ej ? { id: ej.id, nombre: ej.nombre } : null,
        };
      });
    }
  }

  // Filtros
  for (const [key, value] of searchParams.entries()) {
    if (key === "select" || key === "order" || key === "limit" || key === "offset" || key === "on_conflict") {
      continue;
    }
    if (key === "or" && value.startsWith("(") && value.endsWith(")")) {
      const clauses = splitTopLevelCommas(value.slice(1, -1));
      const cumple = (row, clause) => {
        // GOZS-1408: `and(a.gte.x,a.lte.y)` dentro de `or` (Ranking: clases del rango o la pedida por id).
        if (clause.startsWith("and(") && clause.endsWith(")")) {
          return splitTopLevelCommas(clause.slice(4, -1)).every((c) => cumple(row, c));
        }
        const dotIdx = clause.indexOf(".");
        if (dotIdx < 0) return true;
        return matchesCondition(getNestedValue(row, clause.slice(0, dotIdx)), clause.slice(dotIdx + 1));
      };
      rows = rows.filter((row) =>
        clauses.some((clause) => {
          if (clause.startsWith("and(")) return cumple(row, clause);
          const dotIdx = clause.indexOf(".");
          if (dotIdx < 0) return true;
          const col = clause.slice(0, dotIdx);
          const cond = clause.slice(dotIdx + 1);
          return matchesCondition(getNestedValue(row, col), cond);
        }),
      );
      continue;
    }
    // En PostgREST, `alias.col=...` sobre un embed 1:N filtra el embed, no la fila padre (ya resuelto al anidar).
    const prefijo = key.split(".")[0];
    if (key.includes(".") && rows.some((row) => Array.isArray(row[prefijo]))) continue;
    rows = rows.filter((row) => matchesCondition(getNestedValue(row, key), value));
  }

  // Ordenamiento (soporta múltiples columnas separadas por coma)
  const orderParam = searchParams.get("order");
  if (orderParam) {
    const specs = orderParam
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const parts = item.split(".");
        const dirToken = parts[parts.length - 1];
        const hasDir = dirToken === "asc" || dirToken === "desc";
        const dir = dirToken === "desc" ? -1 : 1;
        const colRaw = (hasDir ? parts.slice(0, -1) : parts).join(".");
        const col = colRaw.replace(/^(\w+)\((\w+)\)$/, "$1.$2");
        return { col, dir };
      });
    rows.sort((a, b) => {
      for (const { col, dir } of specs) {
        const va = getNestedValue(a, col);
        const vb = getNestedValue(b, col);
        if (va == null && vb == null) continue;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (typeof va === "number" && typeof vb === "number") {
          if (va !== vb) return (va - vb) * dir;
          continue;
        }
        const cmp = String(va).localeCompare(String(vb)) * dir;
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }

  const offsetParam = Number(searchParams.get("offset"));
  if (!Number.isNaN(offsetParam) && offsetParam > 0) {
    rows = rows.slice(offsetParam);
  }

  const limitParam = Number(searchParams.get("limit"));
  if (!Number.isNaN(limitParam) && limitParam > 0) {
    rows = rows.slice(0, limitParam);
  }

  if (typeof rangeHeader === "string") {
    const match = rangeHeader.match(/^(\d+)-(\d+)$/);
    if (match) {
      const from = Number(match[1]);
      const to = Number(match[2]);
      if (!Number.isNaN(from) && !Number.isNaN(to) && to >= from) {
        rows = rows.slice(from, to + 1);
      }
    }
  }

  return rows;
}

http
  .createServer(async (req, res) => {
    const reqUrl = req.url || "/";
    const parsedUrl = new URL(reqUrl, `http://localhost:${PORT}`);
    const pathname = parsedUrl.pathname;

    const send = (code, body) => {
      res.writeHead(code, {
        "content-type": "application/json",
        "access-control-allow-origin": req.headers.origin || "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      });
      res.end(JSON.stringify(body));
    };

    if (req.method === "OPTIONS") return send(204, {});
    if (pathname === "/health") return send(200, { ok: true });

    if (pathname === "/__e2e/fixtures") {
      if (req.method === "DELETE") {
        fixtures = {};
        llamadas = [];
        forceStorageErrorStatus = null;
        fallosTabla = {};
        storageUploads.clear();
        return send(200, {});
      }
      const rawBuf = await readRawBody(req);
      fixtures = JSON.parse(rawBuf.toString("utf8") || "{}");
      llamadas = [];
      forceStorageErrorStatus = fixtures.forceStorageErrorStatus ?? null;
      fallosTabla = {};
      storageUploads.clear();
      return send(200, {});
    }

    if (pathname === "/__e2e/fallos") {
      const rawBuf = await readRawBody(req);
      fallosTabla = tryParseJson(rawBuf) || {};
      return send(200, fallosTabla);
    }

    if (pathname === "/__e2e/storage-error") {
      const rawBuf = await readRawBody(req);
      const body = tryParseJson(rawBuf) || {};
      forceStorageErrorStatus = body.status ?? null;
      return send(200, { forceStorageErrorStatus });
    }

    if (pathname === "/__e2e/storage") {
      return send(200, {
        keys: Array.from(storageUploads.keys()),
        entries: Object.fromEntries(storageUploads.entries()),
      });
    }

    if (pathname === "/__peticiones") {
      if (req.method === "DELETE") peticiones = [];
      return send(200, { peticiones });
    }
    if (pathname.startsWith("/rest/v1/")) {
      peticiones.push({ method: req.method, path: pathname, query: parsedUrl.search, ts: new Date().toISOString() });
    }

    if (pathname === "/__llamadas") {
      if (req.method === "DELETE") {
        llamadas = [];
        return send(200, { llamadas: [] });
      }
      return send(200, { llamadas });
    }

    const activeUser = { ...USER, ...(fixtures.user || {}) };

    if (pathname.startsWith("/auth/v1/user")) {
      return send(200, activeUser);
    }

    if (pathname.startsWith("/auth/v1/token")) {
      // Login (GOZS-206): solo la clave "e2e-ok" entra; cualquier otra devuelve invalid_grant como GoTrue.
      // Refresh (GOZS-1067): `refreshSession()` envía grant_type=refresh_token con refresh_token="e2e-refresh".
      const grantType = parsedUrl.searchParams.get("grant_type");
      const rawBuf = await readRawBody(req);
      const body = tryParseJson(rawBuf) || {};
      const ok =
        grantType === "refresh_token"
          ? body.refresh_token === "e2e-refresh"
          : body.password === "e2e-ok";
      if (!ok) {
        return send(400, {
          error: "invalid_grant",
          error_description:
            grantType === "refresh_token" ? "Invalid Refresh Token" : "Invalid login credentials",
        });
      }
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: activeUser.id, exp: 4102444800, role: "authenticated" })}.sig`;
      return send(200, {
        access_token,
        refresh_token: "e2e-refresh",
        expires_in: 3600,
        expires_at: 4102444800,
        token_type: "bearer",
        user: activeUser,
      });
    }

    // Storage: POST / PUT /storage/v1/object/videos-series/*
    if (pathname.startsWith("/storage/v1/object/")) {
      const buf = await readRawBody(req);
      const objectPath = pathname.replace(/^\/storage\/v1\/object\//, "");
      llamadas.push({
        method: req.method,
        path: pathname,
        query: parsedUrl.search,
        body: { bytes: buf.length, contentType: req.headers["content-type"] || null },
        ts: new Date().toISOString(),
      });
      if (forceStorageErrorStatus) {
        return send(forceStorageErrorStatus, {
          statusCode: String(forceStorageErrorStatus),
          error: "StorageError",
          message: "Forced stub storage error",
        });
      }
      storageUploads.set(objectPath, { bytes: buf.length, contentType: req.headers["content-type"] || "video/mp4" });
      return send(200, { Key: objectPath, Id: crypto.randomUUID() });
    }

    // RPCs
    if (pathname.startsWith("/rest/v1/rpc/")) {
      const rpcName = pathname.replace(/^\/rest\/v1\/rpc\//, "");
      const rawBuf = await readRawBody(req);
      const body = tryParseJson(rawBuf) || {};
      llamadas.push({
        method: req.method,
        path: pathname,
        query: parsedUrl.search,
        body,
        ts: new Date().toISOString(),
      });

      // GOZS-1447: «Historial de cambios» por keyset (created_at DESC, id DESC), mismo contrato que
      // `public.vista_auditoria`: { filas, siguiente }. Un fallo forzado en auditoria_cambios la hace fallar.
      if (rpcName === "vista_auditoria") {
        if (fallosTabla.auditoria_cambios) {
          return send(fallosTabla.auditoria_cambios, { code: "PGRST000", message: "Fallo forzado en auditoria_cambios" });
        }
        const limite = Math.min(Math.max(Number(body?.p_limite) || 50, 1), 100);
        const cursor = body?.p_cursor && typeof body.p_cursor === "object" ? body.p_cursor : null;
        const nombreDe = new Map(getAllPerfiles(activeUser).map((p) => [p.id, p.nombre_completo ?? null]));
        const clave = (r) => `${new Date(r.created_at).toISOString()}|${r.id}`;
        const ordenadas = (Array.isArray(fixtures.auditoria_cambios) ? fixtures.auditoria_cambios : [])
          .filter((r) => (!body?.p_entidad || r.entidad === body.p_entidad) && (!body?.p_accion || r.accion === body.p_accion))
          .sort((a, b) => (clave(a) < clave(b) ? 1 : clave(a) > clave(b) ? -1 : 0))
          .filter((r) => !cursor || clave(r) < clave(cursor));
        const filas = ordenadas.slice(0, limite).map((r) => ({
          id: r.id,
          entidad: r.entidad,
          entidad_id: r.entidad_id,
          accion: r.accion,
          motivo: r.motivo ?? null,
          valores_anteriores: r.valores_anteriores ?? null,
          valores_nuevos: r.valores_nuevos ?? null,
          created_at: r.created_at,
          autor_nombre: nombreDe.get(r.autorizado_por) ?? r.autor?.nombre_completo ?? null,
        }));
        const ultima = filas.at(-1);
        const siguiente = ordenadas.length > limite && ultima ? { created_at: ultima.created_at, id: ultima.id } : null;
        return send(200, { filas, siguiente });
      }

      // GOZS-1658 (OPT-15): lista de Rutinas con conteos, mismo contrato que `public.vista_planes_rutinas()`:
      // { planes: [...14 columnas, dias_count, ejercicios_count] } por created_at desc, id desc. Alcance como
      // la lectura que reemplaza: el alumno ve lo suyo (conteos en 0); el entrenador, plantillas, lo suyo y
      // lo de sus alumnos; el admin, todo. Un fallo forzado en planes_entrenamiento la hace fallar.
      if (rpcName === "vista_planes_rutinas") {
        if (fallosTabla.planes_entrenamiento) {
          return send(fallosTabla.planes_entrenamiento, { code: "PGRST000", message: "Fallo forzado en planes_entrenamiento" });
        }
        const uid = activeUser?.id;
        const yo = buildActivePerfilRow(activeUser);
        const rol = yo.rol ?? null;
        const misAlumnos = new Set(
          getAllPerfiles(activeUser)
            .filter((p) => p.profesor_asignado_id === uid || p.profesor_apoyo_id === uid)
            .map((p) => p.id),
        );
        const visible = (p) =>
          rol === "ADMIN" ||
          (rol === "ALUMNO"
            ? p.alumno_id === uid
            : p.alumno_id == null || p.profesor_id === uid || misAlumnos.has(p.alumno_id));
        const dias = Array.isArray(fixtures.dias_rutina) ? fixtures.dias_rutina : [];
        const eers = Array.isArray(fixtures.ejercicios_en_rutina) ? fixtures.ejercicios_en_rutina : [];
        const staff = rol === "ADMIN" || rol === "ENTRENADOR";
        const clave = (p) => `${new Date(p.created_at ?? 0).toISOString()}|${p.id}`;
        const planes = (Array.isArray(fixtures.planes_entrenamiento) ? fixtures.planes_entrenamiento : [])
          .filter(visible)
          .sort((a, b) => (clave(a) < clave(b) ? 1 : clave(a) > clave(b) ? -1 : 0))
          .map((p) => {
            const idsDias = new Set(dias.filter((d) => d.plan_id === p.id).map((d) => d.id));
            return {
              id: p.id, profesor_id: p.profesor_id ?? null, alumno_id: p.alumno_id ?? null, nombre: p.nombre,
              estado: p.estado, comentarios: p.comentarios ?? null, created_at: p.created_at ?? null,
              updated_at: p.updated_at ?? null, fecha_inicio: p.fecha_inicio ?? null, fecha_fin: p.fecha_fin ?? null,
              tipo: p.tipo ?? null, etiqueta: p.etiqueta ?? null, plan_origen_id: p.plan_origen_id ?? null,
              tags: p.tags ?? [],
              dias_count: staff ? idsDias.size : 0,
              ejercicios_count: staff ? eers.filter((e) => idsDias.has(e.dia_id)).length : 0,
            };
          });
        return send(200, { planes });
      }

      // GOZS-1565 (OPT-10): versión del catálogo desde la fila de versión (texto opaco), sin conteo.
      if (rpcName === "version_catalogo_ejercicios" || rpcName === "version_catalogo_global") {
        const ejercicios = Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : [];
        const ultima = ejercicios.reduce((m, e) => (String(e.updated_at ?? "") > m ? String(e.updated_at ?? "") : m), "");
        const global = `g${ejercicios.length}-${ultima}`;
        return send(200, rpcName === "version_catalogo_global" ? global : `${global}:p0:`);
      }

      // GOZS-1501: Biblioteca de ejercicios paginada, mismo contrato que `public.buscar_ejercicios_biblioteca`:
      // { total, items, facetas }. Filtros, ranking (exacto, empieza con, contiene) y página de 1..100.
      if (rpcName === "buscar_ejercicios_biblioteca") {
        const norm = (s) =>
          String(s ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
        const q = norm(body?.p_busqueda);
        const palabras = q.split(" ").filter(Boolean);
        const activos = (Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : []).filter((e) => e.archivado !== true);
        const enfoques = Array.isArray(body?.p_enfoques) && body.p_enfoques.length > 0 ? body.p_enfoques : null;
        const rango = (e) => {
          const n = norm(e.nombre);
          if (!q) return 3;
          if (n === q) return 0;
          if (n.startsWith(q)) return 1;
          return n.includes(q) ? 2 : 3;
        };
        const filtrados = activos
          .filter((e) => body?.p_bloque_num == null || e.bloque_num === Number(body.p_bloque_num))
          .filter((e) => !body?.p_patron || e.patron_movimiento === body.p_patron)
          .filter((e) => !enfoques || enfoques.includes(e.enfoque))
          .filter((e) => !body?.p_grupo || (e.grupo_muscular_macro ?? []).includes(body.p_grupo))
          .filter((e) => !body?.p_equipamiento || (e.equipamiento_tags ?? []).includes(body.p_equipamiento))
          .filter((e) => {
            const texto = norm(
              [e.codigo, e.nombre, ...(e.alias_busqueda ?? []), ...(e.musculos_principales ?? []), ...(e.grupo_muscular_macro ?? []), e.familia]
                .filter(Boolean)
                .join(" "),
            );
            return palabras.every((p) => texto.includes(p));
          })
          .sort((a, b) => rango(a) - rango(b) || String(a.nombre).localeCompare(String(b.nombre)));
        const limite = Math.min(Math.max(Number(body?.p_limite) || 48, 1), 100);
        const offset = Math.max(Number(body?.p_offset) || 0, 0);
        const facetas = new Map();
        for (const e of activos) {
          if (e.bloque_num == null) continue;
          const k = `${e.bloque_num}|${e.bloque ?? ""}|${e.patron_movimiento ?? ""}`;
          const f = facetas.get(k) ?? { bloque_num: e.bloque_num, bloque: e.bloque ?? null, patron_movimiento: e.patron_movimiento ?? null, total: 0 };
          f.total += 1;
          facetas.set(k, f);
        }
        return send(200, {
          total: filtrados.length,
          items: filtrados.slice(offset, offset + limite),
          facetas: [...facetas.values()],
        });
      }

      // GOZS-1442: `sync_alumno` se responde como RPC no desplegada (PGRST202): la Athlete App cae a
      // sus lecturas de siempre, que son las que estos E2E siembran y verifican. El camino nuevo lo
      // cubren `sync-alumno-db.spec.ts` (base migrada) y `athlete-sync-por-version.spec.ts` (cliente).
      // GOZS-1494: cupo mensual de clases del ciclo (sin días fijos / pase libre), mismo contrato que
      // `public.cupo_clases_alumno`. Sin fixture, ningún alumno tiene cupo y la ficha no muestra el bloque.
      if (rpcName === "cupo_clases_alumno") {
        const filas = Array.isArray(fixtures.cupo_clases_alumno) ? fixtures.cupo_clases_alumno : [];
        return send(200, filas.filter((f) => !f.alumno_id || f.alumno_id === body?.p_alumno_id));
      }

      // OPT-03 (GOZS-1654): la ficha del alumno en 1 RPC, armada con los mismos fixtures de tabla que leían
      // los pedidos sueltos. Historial paginado por (fecha, id) desc; con `solo_historial` solo ese bloque.
      if (rpcName === "ficha_alumno") {
        const alumnoId = body?.p_alumno_id;
        const opciones = body?.p_sesiones ?? {};
        const limite = Math.min(Math.max(Number(opciones.limite ?? 10) || 10, 1), 50);
        const cursor = opciones.cursor ?? null;
        const lista = (t) => (Array.isArray(fixtures[t]) ? fixtures[t] : []);
        const clave = (s) => `${s.fecha}|${s.id}`;
        const sesiones = lista("registro_sesiones")
          .filter((s) => s.alumno_id === alumnoId)
          .sort((a, b) => (clave(a) < clave(b) ? 1 : clave(a) > clave(b) ? -1 : 0));
        const restantes = cursor ? sesiones.filter((s) => clave(s) < `${cursor.fecha}|${cursor.id}`) : sesiones;
        const pagina = restantes.slice(0, limite);
        const nombres = new Map(lista("ejercicios").map((e) => [e.id, e.nombre]));
        const filas = pagina.map((sesion) => ({
          sesion,
          series: lista("registro_series")
            .filter((r) => r.sesion_id === sesion.id)
            .sort((a, b) => a.numero_serie - b.numero_serie)
            .map((r) => ({ ...r, ejercicioNombre: nombres.get(r.ejercicio_id) ?? "Ejercicio" })),
        }));
        const ultima = pagina[pagina.length - 1];
        const historial = {
          filas,
          siguiente: restantes.length > limite && ultima ? { fecha: ultima.fecha, id: ultima.id } : null,
        };
        if (opciones.solo_historial) return send(200, { historial });
        const planes = new Set(lista("planes_entrenamiento").filter((p) => p.alumno_id === alumnoId).map((p) => p.id));
        const dias = lista("dias_rutina").filter((d) => planes.has(d.plan_id));
        const diasIds = new Set(dias.map((d) => d.id));
        const fechas = sesiones.map((s) => s.fecha);
        const perfil = lista("perfiles").find((p) => p.id === alumnoId);
        // Marcas sobre todo el historial (mismo contrato que la RPC): mejor peso por (ejercicio, reps) y PR.
        const idsSesiones = new Set(sesiones.map((x) => x.id));
        const seriesAlumno = lista("registro_series").filter((r) => idsSesiones.has(r.sesion_id) && Number(r.peso_kg) > 0);
        const mejoresMap = new Map();
        for (const r of seriesAlumno) {
          if (!(Number(r.reps_hechas) > 0)) continue;
          const k = `${r.ejercicio_id}|${r.reps_hechas}`;
          if (!mejoresMap.has(k) || Number(r.peso_kg) > mejoresMap.get(k).peso_kg) {
            mejoresMap.set(k, { ejercicio_id: r.ejercicio_id, ejercicioNombre: nombres.get(r.ejercicio_id) ?? "Ejercicio", reps: Number(r.reps_hechas), peso_kg: Number(r.peso_kg) });
          }
        }
        const fechaDe = new Map(sesiones.map((x) => [x.id, clave(x)]));
        const porSesionEj = new Map();
        for (const r of seriesAlumno) {
          const k = `${r.sesion_id}|${r.ejercicio_id}`;
          porSesionEj.set(k, Math.max(porSesionEj.get(k) ?? 0, Number(r.peso_kg)));
        }
        const prs = [];
        const mejorPrevio = new Map();
        [...porSesionEj.entries()]
          .map(([k, peso]) => ({ sesion_id: k.split("|")[0], ejercicio_id: k.split("|")[1], peso_kg: peso }))
          .sort((a, b) => (fechaDe.get(a.sesion_id) < fechaDe.get(b.sesion_id) ? -1 : 1))
          .forEach((x) => {
            const previo = mejorPrevio.get(x.ejercicio_id) ?? 0;
            if (previo > 0 && x.peso_kg > previo) prs.push(x);
            if (x.peso_kg > previo) mejorPrevio.set(x.ejercicio_id, x.peso_kg);
          });
        return send(200, {
          total_sesiones: sesiones.length,
          marcas: { mejores: [...mejoresMap.values()], prs },
          historial,
          adherencia: { fechas, primera: fechas[fechas.length - 1] ?? null },
          cuestionario: lista("alumno_cuestionario_inicial").find((c) => c.alumno_id === alumnoId) ?? null,
          cuestionario_requerido: perfil?.cuestionario_requerido ?? null,
          rutinas: { dias, ejercicios_en_rutina: lista("ejercicios_en_rutina").filter((e) => diasIds.has(e.dia_id)) },
        });
      }

      // OPT-03: clases fijas (con su horario) y cupo del ciclo del alumno en 1 RPC.
      if (rpcName === "clases_fijas_alumno") {
        const alumnoId = body?.p_alumno_id;
        const horarios = new Map((Array.isArray(fixtures.clases_horario) ? fixtures.clases_horario : []).map((h) => [h.id, h]));
        const fijas = (Array.isArray(fixtures.clases_fijas) ? fixtures.clases_fijas : [])
          .filter((f) => f.alumno_id === alumnoId && horarios.has(f.horario_id))
          .map((f) => {
            const h = horarios.get(f.horario_id);
            return { id: f.id, horario_id: f.horario_id, actividad: h.actividad, dia_semana: h.dia_semana, hora_inicio: h.hora_inicio };
          });
        const cupo = (Array.isArray(fixtures.cupo_clases_alumno) ? fixtures.cupo_clases_alumno : []).filter(
          (f) => !f.alumno_id || f.alumno_id === alumnoId,
        );
        return send(200, { fijas, cupo });
      }

      // OPT-01 (GOZS-1652): `sync_alumno` devuelve solo los bloques `consentimiento`, `dolor` y `chat`
      // (mismo contrato que la migración 20261231170000) cuando el cliente pide su clave. Sin `plan`,
      // `sesiones`, `racha` ni `clases`, la app cae a sus lecturas de siempre para esos bloques, que
      // son las que estos E2E siembran (las reservas, acotadas a `rango.desde` como en 20261231232000).
      // Un cliente que no pide ningún bloque nuevo sigue recibiendo PGRST202.
      if (rpcName === "sync_alumno") {
        const pv = body?.p_versiones && typeof body.p_versiones === "object" ? body.p_versiones : {};
        const md5 = (v) => crypto.createHash("md5").update(String(v)).digest("hex");
        const uid = activeUser.id;
        const salida = {};
        const bloque = (nombre, contenido, version) => {
          salida[nombre] = pv[nombre] === version ? { version, sinCambios: true } : { version, ...contenido };
        };
        const texto = typeof pv.consentimientoTexto === "string" ? pv.consentimientoTexto.slice(0, 40) : "";
        if ("consentimiento" in pv && texto) {
          const fila = (Array.isArray(fixtures.consentimientos_datos) ? fixtures.consentimientos_datos : [])
            .filter((c) => (c.user_id ?? uid) === uid && c.version === texto && !c.revocado_at)
            .sort((a, b) => String(b.aceptado_at ?? "").localeCompare(String(a.aceptado_at ?? "")))[0];
          const vigente = fila
            ? {
                version: fila.version,
                acepta_tratamiento: fila.acepta_tratamiento,
                acepta_datos_salud: fila.acepta_datos_salud,
                aceptado_at: fila.aceptado_at,
                revocado_at: fila.revocado_at ?? null,
              }
            : null;
          bloque("consentimiento", { vigente }, md5(JSON.stringify([texto, vigente])));
        }
        const sesionId = typeof pv.dolorSesionId === "string" && /^[0-9a-f-]{36}$/i.test(pv.dolorSesionId) ? pv.dolorSesionId : null;
        if ("dolor" in pv && sesionId) {
          const columnas = ["id", "sesion_id", "ejercicio_en_rutina_id", "ejercicio_id", "numero_serie", "zona_articular", "eva", "sintomas_alarma", "momento_aparicion", "notas_alumno", "created_at"];
          const filas = (Array.isArray(fixtures.alumno_historial_dolor) ? fixtures.alumno_historial_dolor : [])
            .filter((d) => d.sesion_id === sesionId && (d.alumno_id ?? uid) === uid)
            .map((d) => Object.fromEntries(columnas.map((c) => [c, d[c] ?? null])));
          bloque("dolor", { sesionId, filas }, `${sesionId}:${filas.length}:${md5(JSON.stringify(filas))}`);
        }
        if ("chat" in pv) {
          const conv = (Array.isArray(fixtures.conversaciones) ? fixtures.conversaciones : []).find((c) => c.alumno_id === uid);
          let contenido = { conversacion: null, mensajes: [], noLeidos: 0 };
          if (conv) {
            const columnas = ["id", "conversacion_id", "remitente_id", "contenido", "leido", "requiere_lectura_inicio", "created_at"];
            const recientes = (Array.isArray(fixtures.mensajes) ? fixtures.mensajes : [])
              .filter((m) => m.conversacion_id === conv.id)
              .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")) || String(b.id).localeCompare(String(a.id)));
            const noLeidos = recientes.filter((m) => m.leido === false && m.remitente_id !== uid);
            const elegidos = new Map([...recientes.slice(0, 5), ...noLeidos.slice(0, 50)].map((m) => [m.id, m]));
            contenido = {
              conversacion: {
                id: conv.id,
                alumno_id: conv.alumno_id,
                responsable_id: conv.responsable_id ?? null,
                estado: conv.estado ?? null,
                created_at: conv.created_at,
                updated_at: conv.updated_at,
              },
              mensajes: [...elegidos.values()]
                .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))
                .map((m) => Object.fromEntries(columnas.map((c) => [c, m[c] ?? null]))),
              noLeidos: noLeidos.length,
            };
          }
          bloque("chat", contenido, md5(JSON.stringify(contenido)));
        }
        // GOZS-1854: bloque `diasEntreno` (migración 20261231272000), solo si el cliente pide la clave.
        if ("diasEntreno" in pv) {
          const fila = (Array.isArray(fixtures.alumno_dias_entreno) ? fixtures.alumno_dias_entreno : []).find(
            (d) => (d.alumno_id ?? uid) === uid,
          );
          const elegidos = fila ? { dias: fila.dias, hora: String(fila.hora).slice(0, 5) } : null;
          bloque("diasEntreno", { elegidos }, md5(JSON.stringify(elegidos)));
        }
        if (Object.keys(salida).length === 0) {
          return send(404, { code: "PGRST202", message: "Could not find the function public.sync_alumno(p_versiones) in the schema cache" });
        }
        return send(200, salida);
      }

      // Helpers compartidos entre `vista_alumnos`, `contar_alumnos` y `sync_studio` (ADR-007).
      const calcularDirectorioAlumnos = (filtroRaw, { cursorRaw = null, limiteRaw = 50 } = {}) => {
        if (fallosTabla.perfiles) {
          return { error: { status: fallosTabla.perfiles, body: { code: "PGRST000", message: "Fallo forzado en perfiles" } } };
        }
        const filtro = filtroRaw && typeof filtroRaw === "object" ? filtroRaw : {};
        // GOZS-1502 (20261222120000_gestion_alumnos_filtros.sql): pestaña `inactivos` y cuota `debe`.
        if (filtro.pestana && !["activos", "baja", "inactivos"].includes(filtro.pestana)) {
          return { error: { status: 400, body: { code: "22023", message: "filtro inválido: pestana" } } };
        }
        if (filtro.cuota && !["al_dia", "pendiente", "nuevos", "debe"].includes(filtro.cuota)) {
          return { error: { status: 400, body: { code: "22023", message: "filtro inválido: cuota" } } };
        }
        if (filtro.actividad && !["FUNCIONAL", "BOXEO", "RUTINAS"].includes(filtro.actividad)) {
          return { error: { status: 400, body: { code: "22023", message: "filtro inválido: actividad" } } };
        }

        const uid = activeUser.id;
        const perfilYo = buildActivePerfilRow(activeUser);
        const rol = perfilYo.rol ?? null;
        const financiero = rol === "ADMIN" || (rol !== "ALUMNO" && perfilYo.acceso_financiero === true);
        const alumnos = getAllPerfiles(activeUser)
          .filter((p) =>
            rol === "ALUMNO"
              ? p.id === uid
              : rol === "ENTRENADOR"
                ? (p.profesor_asignado_id === uid || p.profesor_apoyo_id === uid) && esAlumnoRow(p)
                : esAlumnoRow(p),
          );
        const ids = new Set(alumnos.map((a) => a.id));
        const deAlumnos = (t) => (Array.isArray(fixtures[t]) ? fixtures[t] : []).filter((r) => ids.has(r.alumno_id));
        const planes = deAlumnos("planes_entrenamiento")
          .filter((p) => p.estado === "ACTIVO")
          .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
        const actividadesExplicitas = deAlumnos("alumno_actividades");
        const contrataciones = deAlumnos("contrataciones");
        const cobros = financiero ? deAlumnos("cobros") : [];
        const estados = new Map(((financiero ? deriveEstadoAlumno() : null) ?? []).map((e) => [e.alumno_id, e]));
        const hoy = getHoyArgentinaIso();
        const ahora = Date.now();

        const cuotaDe = (a) => {
          const propios = cobros.filter((c) => c.alumno_id === a.id);
          if (propios.some((c) => c.estado === "VENCIDO" || (c.estado !== "PAGADO" && String(c.fecha_vencimiento ?? "").slice(0, 10) < hoy && c.fecha_vencimiento))) return "VENCIDA";
          if (propios.some((c) => c.estado === "PENDIENTE")) return "PENDIENTE";
          const e = estados.get(a.id);
          if (e?.al_dia === true) return "AL_DIA";
          if (["PENDIENTE", "VENCIDA", "EN_PAUSA"].includes(e?.estado)) return e.estado;
          return "SIN_PLAN";
        };
        const actividadesDe = (a) => {
          const directas = actividadesExplicitas.filter((x) => x.alumno_id === a.id).map((x) => x.actividad);
          if (directas.length > 0) return new Set(directas);
          const set = new Set();
          for (const c of contrataciones.filter((x) => x.alumno_id === a.id)) {
            if (c.actividad === "FUNCIONAL" || c.actividad === "BOXEO") set.add(c.actividad);
            const plan = String(c.plan_membresia_id ?? "").toLowerCase();
            if (plan.includes("libre") || (c.plan_membresia_id && !c.actividad && c.tipo_servicio === "PRESENCIAL")) {
              set.add("FUNCIONAL");
              set.add("BOXEO");
            }
            if (c.tipo_servicio === "ASESORIA_ONLINE") set.add("RUTINAS");
          }
          if (planes.some((p) => p.alumno_id === a.id)) set.add("RUTINAS");
          return set;
        };
        const deBaja = (a) => (a.estado_cuenta ? a.estado_cuenta === "BAJA_ADMINISTRATIVA" : a.estado_membresia === "BAJA");
        const nuevo = (a) => Boolean(a.created_at) && ahora - Date.parse(a.created_at) <= 90 * 86_400_000;
        // GOZS-1570: días desde max(última sesión, alta), como `GREATEST(ultimo_entreno_at, created_at)` en SQL.
        const instante = (iso) => (iso && !Number.isNaN(Date.parse(iso)) ? Date.parse(iso) : -Infinity);
        const sinEntrenar7d = (a) => Math.max(instante(a.ultimo_entreno_at), instante(a.created_at)) < ahora - 7 * 86_400_000;
        const q = String(filtro.q ?? "").trim().toLowerCase();
        const base = alumnos.filter((a) => {
          const plan = planes.find((p) => p.alumno_id === a.id);
          const matchQ =
            !q ||
            String(a.nombre_completo ?? "").toLowerCase().includes(q) ||
            String(a.email ?? "").toLowerCase().includes(q) ||
            String(plan?.nombre ?? "").toLowerCase().includes(q);
          const matchSin =
            !filtro.sin_entrenar ||
            (esAlumnoRow(a) && (a.estado_membresia ?? "ACTIVA") === "ACTIVA" &&
              sinEntrenar7d(a));
          return matchQ && matchSin && (!filtro.actividad || actividadesDe(a).has(filtro.actividad));
        });
        const enCuota = (a) =>
          !filtro.cuota ||
          (filtro.cuota === "nuevos" && nuevo(a)) ||
          (filtro.cuota === "al_dia" && financiero && cuotaDe(a) === "AL_DIA") ||
          (filtro.cuota === "pendiente" && financiero && ["PENDIENTE", "VENCIDA"].includes(cuotaDe(a))) ||
          (filtro.cuota === "debe" && financiero && cuotaDe(a) === "VENCIDA");
        const inactivo = (a) =>
          !deBaja(a) &&
          ((a.estado_membresia ?? "ACTIVA") !== "ACTIVA" || sinEntrenar7d(a));
        const enPestana = (a) =>
          !filtro.pestana || (filtro.pestana === "inactivos" ? inactivo(a) : (filtro.pestana === "baja") === deBaja(a));

        const conPestana = base.filter(enPestana);
        const contadores = {
          todos: conPestana.length,
          al_dia: financiero ? conPestana.filter((a) => cuotaDe(a) === "AL_DIA").length : 0,
          pendiente: financiero ? conPestana.filter((a) => ["PENDIENTE", "VENCIDA"].includes(cuotaDe(a))).length : 0,
          debe: financiero ? conPestana.filter((a) => cuotaDe(a) === "VENCIDA").length : 0,
          nuevos: conPestana.filter(nuevo).length,
          // 20261231241000: membresía activa sin rutina activa.
          sin_rutina: conPestana.filter((a) => (a.estado_membresia ?? "ACTIVA") === "ACTIVA" && !planes.some((p) => p.alumno_id === a.id)).length,
          // GOZS-1672: las pestañas cuentan el total, sin el chip de cuota.
          activos: base.filter((a) => !deBaja(a)).length,
          inactivos: base.filter(inactivo).length,
          baja: base.filter(deBaja).length,
        };

        const baja = filtro.pestana === "baja";
        const claveBaja = (a) => a.fecha_baja ?? "";
        const comparar = baja
          ? (a, b) => claveBaja(b).localeCompare(claveBaja(a)) || String(b.id).localeCompare(String(a.id))
          : (a, b) => String(a.nombre_completo ?? "").localeCompare(String(b.nombre_completo ?? "")) || String(a.id).localeCompare(String(b.id));
        const cursor = cursorRaw && typeof cursorRaw === "object" ? cursorRaw : null;
        if (cursor && (cursor.orden ?? "nombre") !== (baja ? "baja" : "nombre")) {
          return { error: { status: 400, body: { code: "22023", message: "vista_alumnos: cursor inválido (es de otro orden)" } } };
        }
        const despues = (a) => {
          if (!cursor) return true;
          const ref = baja
            ? { fecha_baja: cursor.fecha_baja === "-infinity" ? null : cursor.fecha_baja, id: cursor.id, nombre_completo: "" }
            : { nombre_completo: cursor.nombre, id: cursor.id, fecha_baja: null };
          return comparar(ref, a) < 0;
        };
        const limite = Math.min(Math.max(Number(limiteRaw) || 50, 1), 100);
        const candidatas = base.filter((a) => enCuota(a) && enPestana(a) && despues(a)).sort(comparar);
        const filas = candidatas.slice(0, limite).map((a) => {
          const plan = planes.find((p) => p.alumno_id === a.id);
          return {
            ...a,
            plan_activo: plan ? { id: plan.id, nombre: plan.nombre } : null,
            cuota: financiero ? cuotaDe(a) : null,
            actividades: [...actividadesDe(a)],
          };
        });
        const ultima = filas[filas.length - 1];
        const siguiente =
          candidatas.length > limite && ultima
            ? baja
              ? { orden: "baja", fecha_baja: ultima.fecha_baja ?? "-infinity", id: ultima.id }
              : { orden: "nombre", nombre: ultima.nombre_completo, id: ultima.id }
            : null;
        return { pagina: { filas, siguiente }, contadores };
      };

      // ADR-007 T05b (GOZS-1543): funciones monolíticas retiradas de la base (PostgREST devuelve 404 PGRST202).
      if (rpcName === "obtener_dataset_studio" || rpcName === "bootstrap_studio") {
        return send(404, {
          code: "PGRST202",
          message: `Could not find the function public.${rpcName} in the schema cache`,
        });
      }

      // ADR-007 T05a/T05b (GOZS-1542 / GOZS-1543): protocolo delta incremental `sync_studio(p_versiones DEFAULT NULL)`.
      // Devuelve solo los bloques cuya versión difiere; sin cambios responde `sin_cambios: true, bloques: {}`.
      // GOZS-1769: contexto multi-org de Studio (después del arranque). Por defecto, sin organización:
      // Studio queda como antes del backfill. Un spec puede fijar `fixtures.contexto_org` para otro rol.
      // GOZS-1883: Equipo de la organización (`listar_equipo_org`) y sus listas auxiliares. Sin `fixtures.equipo_org`
      // la RPC responde como base sin desplegar (PGRST202) y la app cae a la lectura por tablas (total_alumnos = null).
      // `fixtures.equipo_org` = { [organizacion_id]: { total_alumnos, miembros[] } }. El stub NO calcula el total:
      // la regla «activos en la org, sin BAJA» vive en SQL y la cubren los specs db.
      if (rpcName === "listar_equipo_org") {
        const orgId = body?.p_organizacion_id ?? fixtures.contexto_org?.organizacion_id ?? null;
        const equipo = fixtures.equipo_org && typeof fixtures.equipo_org === "object" ? fixtures.equipo_org[orgId] : null;
        if (!equipo) return send(404, { code: "PGRST202", message: "Could not find the function public.listar_equipo_org in the schema cache" });
        return send(200, equipo);
      }
      if (rpcName === "listar_invitaciones_org" || rpcName === "listar_pedidos_baja" || rpcName === "listar_avisos_alta_alumno") {
        return send(200, Array.isArray(fixtures[rpcName]) ? fixtures[rpcName] : []);
      }
      if (rpcName === "es_superadmin" || rpcName === "mi_rol_org" || rpcName === "mi_organizacion") {
        const c = fixtures.contexto_org || {};
        const valor = rpcName === "es_superadmin" ? c.es_superadmin === true : rpcName === "mi_rol_org" ? c.rol ?? null : c.organizacion_id ?? null;
        return send(200, valor);
      }
      // GOZS-1841: panel «Plataforma». Mismas reglas que la base: solo el superadmin (`es_superadmin()`).
      if (
        rpcName === "crear_organizacion" ||
        rpcName === "fijar_organizacion_activa" ||
        rpcName === "mover_persona_org" ||
        rpcName === "listar_invitaciones_org"
      ) {
        const c = fixtures.contexto_org || {};
        const args = body && typeof body === "object" ? body : {};
        if (rpcName === "listar_invitaciones_org") {
          const todas = Array.isArray(fixtures.invitaciones_org) ? fixtures.invitaciones_org : [];
          return send(200, todas.filter((i) => i.organizacion_id === args.p_organizacion_id));
        }
        if (c.es_superadmin !== true) {
          return send(403, { code: "42501", message: "Solo el superadmin puede hacer esto" });
        }
        if (!Array.isArray(fixtures.organizaciones)) fixtures.organizaciones = [];
        if (!Array.isArray(fixtures.organizacion_miembros)) fixtures.organizacion_miembros = [];
        if (rpcName === "crear_organizacion") {
          const nombre = String(args.p_nombre || "").trim();
          const slug = String(args.p_slug || "").trim();
          if (!nombre || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
            return send(400, { code: "22023", message: "Slug inválido" });
          }
          if (fixtures.organizaciones.some((o) => o.slug === slug)) {
            return send(409, { code: "23505", message: 'duplicate key value violates unique constraint "organizaciones_slug_key"' });
          }
          const id = crypto.randomUUID();
          fixtures.organizaciones.push({ id, nombre, slug, deleted_at: null, created_at: new Date().toISOString() });
          return send(200, id);
        }
        if (rpcName === "fijar_organizacion_activa") {
          if (!fixtures.organizaciones.some((o) => o.id === args.p_organizacion_id)) {
            return send(400, { code: "22023", message: "Organización inexistente" });
          }
          fixtures.contexto_org = { ...c, organizacion_id: args.p_organizacion_id };
          return send(200, null);
        }
        // mover_persona_org
        const fila = fixtures.organizacion_miembros.find((m) => m.perfil_id === args.p_perfil_id && m.estado === "ACTIVO");
        if (!fila) return send(404, { code: "P0002", message: "Persona inexistente" });
        if (fila.organizacion_id === args.p_organizacion_id) {
          return send(400, { code: "22023", message: "La persona ya está en esa organización" });
        }
        fila.organizacion_id = args.p_organizacion_id;
        fila.updated_at = new Date().toISOString();
        return send(200, null);
      }
      if (rpcName === "sync_studio") {
        for (const tabla of ["perfiles", "planes_membresia", "ejercicios"]) {
          if (fallosTabla[tabla]) {
            return send(fallosTabla[tabla], { code: "PGRST000", message: `Fallo forzado en ${tabla}` });
          }
        }

        const md5 = (s) => crypto.createHash("md5").update(String(s)).digest("hex");
        const perfiles = getAllPerfiles(activeUser);
        const perfilYo = buildActivePerfilRow(activeUser);
        const rol = perfilYo.rol ?? null;
        const esAdmin = rol === "ADMIN";
        const accesoFinanciero = esAdmin || (rol !== "ALUMNO" && perfilYo.acceso_financiero === true);

        const perfilBloque = {
          user_id: activeUser.id,
          rol: rol ?? "ENTRENADOR",
          nombre_completo: perfilYo.nombre_completo ?? "",
          acceso_financiero: accesoFinanciero,
          // GOZS-1560 (20261229070000_sync_studio_bloques_inicio.sql).
          tambien_entrena: perfilYo.tambien_entrena === true,
        };
        const verPerfil = md5(
          [rol ?? "", perfilBloque.nombre_completo, String(accesoFinanciero), String(perfilBloque.tambien_entrena), perfilYo.updated_at ?? ""].join("|"),
        );

        const staffData =
          rol !== "ALUMNO"
            ? (Array.isArray(fixtures.entrenadores_staff)
                ? fixtures.entrenadores_staff
                : perfiles
                    .filter((p) => (p.rol === "ADMIN" || p.rol === "ENTRENADOR") && (p.estado_cuenta ?? "ACTIVO") === "ACTIVO" && !p.fecha_baja)
                    .map((p) => ({ id: p.id, nombre_completo: p.nombre_completo ?? "Entrenador", rol: p.rol }))
                    .sort((a, b) => String(a.nombre_completo).localeCompare(String(b.nombre_completo)) || String(a.id).localeCompare(String(b.id))))
            : [];
        const verStaff = rol !== "ALUMNO" ? md5(`${rol ?? ""}|${JSON.stringify(staffData)}`) : md5("ALUMNO|[]");

        const planesRaw = Array.isArray(fixtures.planes_membresia) ? fixtures.planes_membresia : [];
        const planesOrdenados = [...planesRaw]
          .sort((a, b) => Number(a.precio ?? 0) - Number(b.precio ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? "")))
          .map((pm) => ({
            id: pm.id,
            nombre: pm.nombre,
            limite_semanal: pm.limite_semanal ?? null,
            cantidad_actividades: pm.cantidad_actividades ?? 1,
            duracion_meses: pm.duracion_meses ?? 1,
            precio: accesoFinanciero ? pm.precio : null,
            activo: pm.activo ?? true,
            notas: pm.notas ?? null,
          }));
        const verPlanesMembresia = md5(
          [rol ?? "", String(accesoFinanciero), JSON.stringify(planesOrdenados), planesRaw.map((pm) => pm.updated_at ?? "").join(",")].join("|"),
        );

        const dirRes = calcularDirectorioAlumnos({ pestana: "activos" }, { cursorRaw: null, limiteRaw: 50 });
        if (dirRes.error) return send(dirRes.error.status, dirRes.error.body);
        const verDirectorio = md5(
          [
            String(esAdmin),
            rol ?? "",
            String(accesoFinanciero),
            JSON.stringify(dirRes.contadores),
            JSON.stringify(dirRes.pagina),
          ].join("|"),
        );

        const ejercicios = Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : [];
        const maxEjUpdated = ejercicios.reduce(
          (max, e) => (String(e.updated_at ?? "") > max ? String(e.updated_at ?? "") : max),
          "",
        );
        const verCatalogo = md5(`${ejercicios.length}|${maxEjUpdated}|${ejercicios.map((e) => e.id ?? "").join(",")}`);

        const vIn = body?.p_versiones && typeof body.p_versiones === "object" ? body.p_versiones : {};
        const bloques = {};
        let cambios = false;

        if (vIn.perfil !== verPerfil) {
          cambios = true;
          bloques.perfil = perfilBloque;
        }
        if (vIn.staff !== verStaff && rol !== "ALUMNO") {
          cambios = true;
          bloques.staff = staffData;
        }
        if (vIn.planes_membresia !== verPlanesMembresia) {
          cambios = true;
          bloques.planes_membresia = planesOrdenados;
        }
        if (vIn.directorio !== verDirectorio) {
          cambios = true;
          bloques.contadores = dirRes.contadores;
          bloques.directorio_p1 = dirRes.pagina;
        }

        const versiones = {
          perfil: verPerfil,
          staff: verStaff,
          planes_membresia: verPlanesMembresia,
          directorio: verDirectorio,
          catalogo: verCatalogo,
        };

        // GOZS-1560 (OPT-02): bloques del Inicio, solo si su clave viene en `p_versiones` y el rol es
        // staff. Salen de las mismas fuentes que las lecturas sueltas (`v_dolor_activo`,
        // `obtener_kpis_negocio`), así un E2E que muta fixtures ve lo mismo por los dos caminos. Un
        // bloque sin fuente en las fixtures no se devuelve (clave ausente): el cliente hace su lectura.
        if (rol !== "ALUMNO") {
          const bloqueInicio = (clave, contenido) => {
            if (!(clave in vIn) || contenido === undefined) return;
            const ver = md5(JSON.stringify(contenido));
            versiones[clave] = ver;
            if (vIn[clave] !== ver) {
              cambios = true;
              bloques[clave] = contenido;
            }
          };
          const dolor = deriveDolorActivo(activeUser);
          bloqueInicio(
            "dolor_activo",
            Array.isArray(dolor)
              ? [...dolor]
                  .map(({ alumno_email: _email, ...fila }) => fila)
                  .sort((a, b) => Number(b.eva ?? -1) - Number(a.eva ?? -1))
              : undefined,
          );
          if (fixtures.kpis_negocio) {
            const hoyIso = getHoyArgentinaIso();
            const filaKpis = Array.isArray(fixtures.kpis_negocio) ? fixtures.kpis_negocio[0] : fixtures.kpis_negocio;
            let fila = filaKpis ? { ...filaKpis } : null;
            if (fila && rol === "ENTRENADOR" && perfilYo.acceso_financiero !== true) {
              for (const k of [
                "ingresos", "ingresos_6m", "ingresos_periodo_anterior", "cobranza_esperada", "cobranza_pendiente_monto",
                "ingresos_presencial", "ingresos_online", "cobranza_vencida_monto", "cobranza_por_vencer_monto",
              ]) if (k in fila) fila[k] = null;
            }
            // Como la función: el rango que manda el cliente o, si falta, del día 1 a hoy.
            const rango = vIn.kpis_rango ?? { desde: `${hoyIso.slice(0, 7)}-01`, hasta: hoyIso };
            bloqueInicio("kpis_mes", { desde: rango.desde, hasta: rango.hasta, fila });
          }
          // Clases del día de Buenos Aires (como `private.studio_bloque_clases_hoy`), canceladas incluidas (GOZS-1703).
          const hoyClases = getHoyArgentinaIso();
          const diaBA = (iso) =>
            new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(iso));
          const clasesHoy = (Array.isArray(fixtures.clases) ? fixtures.clases : [])
            .filter((c) => c.inicio && diaBA(c.inicio) === hoyClases)
            .sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)) || String(a.id).localeCompare(String(b.id)));
          const idsHoy = new Set(clasesHoy.map((c) => c.id));
          const reservasHoy = (Array.isArray(fixtures.reservas) ? fixtures.reservas : [])
            .filter((r) => idsHoy.has(r.clase_id) && r.estado !== "CANCELADO")
            .map((r) => ({
              id: r.id,
              clase_id: r.clase_id,
              alumno_id: r.alumno_id,
              estado: r.estado,
              created_at: r.created_at ?? null,
              updated_at: r.updated_at ?? null,
            }));
          bloqueInicio("clases_hoy", { dia: hoyClases, clases: clasesHoy, reservas: reservasHoy });
          // El stub no calcula marcas: igual que `obtener_alumnos_estancados` sin fixtures, sin estancados.
          bloqueInicio(
            "estancados",
            Array.isArray(fixtures.alumnos_estancados) ? fixtures.alumnos_estancados : [],
          );
        }

        return send(200, {
          sin_cambios: !cambios,
          versiones,
          bloques,
        });
      }

      // GOZS-1445 (T-21a): el directorio de Alumnos pide páginas (`vista_alumnos`) y contadores
      // (`contar_alumnos`) a la base. Mismo alcance que el dataset y los mismos predicados que
      // 20261218160000_vista_alumnos_keyset.sql: búsqueda, pestaña, cuota, actividad y sin entrenar.
      if (rpcName === "vista_alumnos" || rpcName === "contar_alumnos") {
        const dirRes = calcularDirectorioAlumnos(body?.p_filtro, {
          cursorRaw: rpcName === "vista_alumnos" ? body?.p_cursor : null,
          limiteRaw: body?.p_limite ?? 50,
        });
        if (dirRes.error) return send(dirRes.error.status, dirRes.error.body);
        return send(200, rpcName === "contar_alumnos" ? dirRes.contadores : dirRes.pagina);
      }

      if (rpcName === "obtener_agenda_rango") {
        const tablasRpc = ["clases", "reservas", "clases_profesores", "feedback_clase"];
        const forzada = tablasRpc.find((t) => fallosTabla[t]);
        if (forzada) return send(fallosTabla[forzada], { code: "PGRST000", message: `Fallo forzado en ${forzada}` });

        const perfiles = getAllPerfiles(activeUser);
        const consultar = (t, params) => {
          let rows = t === "perfiles" ? perfiles : Array.isArray(fixtures[t]) ? fixtures[t] : null;
          if (rows === null && t === "v_estado_alumno") rows = deriveEstadoAlumno();
          if (!Array.isArray(rows)) return [];
          return applyPostgrestQuery(t, rows, new URLSearchParams(params), activeUser, null);
        };
        const nombreDe = new Map(perfiles.map((p) => [p.id, p.nombre_completo ?? null]));

        const clases = consultar("clases", [
          ["select", "*"],
          ["inicio", `gte.${body?.p_desde}`],
          ["inicio", `lt.${body?.p_hasta}`],
          ["order", "inicio.asc"],
        ]);
        const idsClases = new Set(clases.map((c) => c.id));
        const reservas = consultar("reservas", [["select", "*"], ["order", "created_at.asc"]])
          .filter((r) => idsClases.has(r.clase_id) && r.estado !== "CANCELADO")
          .map((r) => {
            const nombre = nombreDe.get(r.alumno_id) ?? r.alumno_nombre ?? null;
            return { ...r, perfiles: nombre ? { nombre_completo: nombre } : null };
          });
        const idsReservas = new Set(reservas.map((r) => r.id));
        const profesores = (Array.isArray(fixtures.clases_profesores) ? fixtures.clases_profesores : [])
          .filter((cp) => idsClases.has(cp.clase_id))
          .map((cp) => ({ clase_id: cp.clase_id, profesor_id: cp.profesor_id, nombre_completo: nombreDe.get(cp.profesor_id) ?? cp.profesor_nombre ?? null }));
        const feedbacks = (Array.isArray(fixtures.feedback_clase) ? fixtures.feedback_clase : [])
          .filter((f) => idsReservas.has(f.reserva_id))
          .map((f) => ({ reserva_id: f.reserva_id, sensacion: f.sensacion }));
        // GOZS-1670: sin detalle (vista Mes) viaja el conteo por clase, como `ocupaCupo`.
        if (body?.p_detalle === false) {
          const ocupados = new Map();
          for (const r of reservas) {
            if (r.estado === "ANOTADO" || r.estado === "AUSENTE") ocupados.set(r.clase_id, (ocupados.get(r.clase_id) ?? 0) + 1);
          }
          const ocupacion = [...ocupados].map(([clase_id, n]) => ({ clase_id, ocupados: n }));
          return send(200, { clases, reservas: [], profesores, feedbacks: [], ocupacion });
        }
        return send(200, { clases, reservas, profesores, feedbacks });
      }

      // GOZS-1446 (T-21b): página de pagos del período con keyset (created_at, id) DESC, como
      // 20261217140000_vista_pagos_keyset.sql. Sin permiso financiero no viajan filas (RLS de pagos).
      if (rpcName === "vista_pagos") {
        if (fallosTabla.pagos) return send(fallosTabla.pagos, { code: "PGRST000", message: "Fallo forzado en pagos" });
        const perfilPagos = buildActivePerfilRow(activeUser);
        const conPermiso =
          perfilPagos.rol === "ADMIN" || (perfilPagos.rol === "ENTRENADOR" && perfilPagos.acceso_financiero === true);
        const limite = Math.min(Math.max(Number(body.p_limite) || 50, 1), 500);
        const desde = body.p_desde ? Date.parse(body.p_desde) : -Infinity;
        const hasta = body.p_hasta ? Date.parse(body.p_hasta) : Infinity;
        const cursor = body.p_cursor && typeof body.p_cursor === "object" ? body.p_cursor : null;
        const ahoraPagos = new Date().toISOString();
        const comparar = (a, b) => {
          const ta = Date.parse(a.created_at ?? ahoraPagos);
          const tb = Date.parse(b.created_at ?? ahoraPagos);
          return ta !== tb ? tb - ta : String(b.id).localeCompare(String(a.id));
        };
        const candidatas = (conPermiso && Array.isArray(fixtures.pagos) ? fixtures.pagos : [])
          .filter((p) => {
            const t = Date.parse(p.created_at ?? ahoraPagos);
            return t >= desde && t < hasta;
          })
          .filter((p) => !cursor || comparar(cursor, p) > 0)
          .sort(comparar);
        const filas = candidatas.slice(0, limite);
        const ultima = filas[filas.length - 1];
        return send(200, {
          filas,
          cursor: candidatas.length > limite && ultima ? { created_at: ultima.created_at, id: ultima.id } : null,
        });
      }

      // OPT-12 (GOZS-1657): ingresos confirmados por (mes, categoría) y por día, como
      // 20261231101200_opt12_kpi_ingresos_mensuales.sql. Sin permiso financiero no hay pagos (RLS).
      if (rpcName === "kpi_ingresos_mensuales") {
        if (fallosTabla.pagos) return send(fallosTabla.pagos, { code: "PGRST000", message: "Fallo forzado en pagos" });
        const perfilPagos = buildActivePerfilRow(activeUser);
        const conPermiso =
          perfilPagos.rol === "ADMIN" || (perfilPagos.rol === "ENTRENADOR" && perfilPagos.acceso_financiero === true);
        const contrataciones = new Map(
          (Array.isArray(fixtures.contrataciones) ? fixtures.contrataciones : []).map((c) => [c.id, c]),
        );
        const planes = new Map(
          (Array.isArray(fixtures.planes_membresia) ? fixtures.planes_membresia : []).map((pm) => [pm.id, pm]),
        );
        const ahoraIngresos = new Date().toISOString();
        const filas = (conPermiso && Array.isArray(fixtures.pagos) ? fixtures.pagos : [])
          .filter((p) => (p.estado ?? "CONFIRMADO") === "CONFIRMADO")
          .map((p) => {
            const c = contrataciones.get(p.contratacion_id);
            const plan = c?.plan_membresia_id ? planes.get(c.plan_membresia_id) : undefined;
            const actividad = c?.actividad ?? (c?.tipo_servicio === "ASESORIA_ONLINE" ? "RUTINAS" : null);
            return {
              id: p.id,
              created_at: p.created_at ?? ahoraIngresos,
              dia: diaCivilAr(p.confirmado_at ?? p.created_at ?? ahoraIngresos),
              monto: Number(p.monto_cobrado ?? p.monto ?? 0),
              categoria: categoriaIngreso(actividad, plan?.nombre ?? "Membresía"),
            };
          })
          .filter((f) => f.dia && f.dia >= body.p_desde && f.dia <= body.p_hasta);
        const meses = new Map();
        const dias = new Map();
        for (const f of filas) {
          const clave = `${f.dia.slice(0, 7)}-01|${f.categoria}`;
          const g = meses.get(clave) ?? { mes: `${f.dia.slice(0, 7)}-01`, categoria: f.categoria, total: 0, cantidad: 0, cantidad_positivos: 0 };
          g.total += f.monto;
          g.cantidad += 1;
          if (f.monto > 0) g.cantidad_positivos += 1;
          meses.set(clave, g);
          if (body.p_detalle_dias_desde && f.dia >= body.p_detalle_dias_desde) {
            const d = dias.get(f.dia) ?? { dia: f.dia, total: 0, cantidad: 0 };
            d.total += f.monto;
            d.cantidad += 1;
            dias.set(f.dia, d);
          }
        }
        const ultimo = [...filas].sort((a, b) =>
          a.created_at !== b.created_at ? b.created_at.localeCompare(a.created_at) : String(b.id).localeCompare(String(a.id)),
        )[0];
        return send(200, {
          desde: body.p_desde,
          hasta: body.p_hasta,
          anio_ultimo_pago: ultimo ? Number(ultimo.dia.slice(0, 4)) : null,
          meses: [...meses.values()].sort((a, b) => a.mes.localeCompare(b.mes) || a.categoria.localeCompare(b.categoria)),
          dias: [...dias.values()].sort((a, b) => a.dia.localeCompare(b.dia)),
        });
      }

      // GOZS-1448 (T-21d): ranking de una clase (sus inscriptos) o general, sobre las mejores marcas,
      // con keyset (peso_kg, alumno_id) DESC, como 20261218120000_vista_ranking.sql.
      if (rpcName === "vista_ranking") {
        const falloRanking = fallosTabla.vista_ranking ?? fallosTabla.v_prs;
        if (falloRanking) return send(falloRanking, { code: "PGRST000", message: "Fallo forzado en vista_ranking" });
        const perfilYo = buildActivePerfilRow(activeUser);
        const yo = esAlumnoRow(perfilYo) ? null : perfilYo.id;
        const limite = Math.min(Math.max(Number(body.p_limite) || 50, 1), 500);
        const cursor = body.p_cursor && typeof body.p_cursor === "object" ? body.p_cursor : null;
        const reservas = (Array.isArray(fixtures.reservas) ? fixtures.reservas : [])
          .filter((r) => body.p_clase_id && r.clase_id === body.p_clase_id && (r.estado === "ANOTADO" || r.estado === "AUSENTE"))
          .map((r) => ({ id: r.id, clase_id: r.clase_id, alumno_id: r.alumno_id, estado: r.estado, created_at: r.created_at ?? null, updated_at: r.updated_at ?? null }));
        const inscriptos = new Set(reservas.map((r) => r.alumno_id));
        // Compiten alumnos y staff con `tambien_entrena = true` (GOZS-1530).
        const staff = new Set(getAllPerfiles(activeUser).filter((p) => !esAlumnoRow(p)).map((p) => p.id));
        const aLaVista = (derivePrs() ?? []).filter(
          (p) => p.alumno_id !== yo && !staff.has(p.alumno_id) && (inscriptos.size === 0 || inscriptos.has(p.alumno_id)),
        );
        let ejercicio = body.p_ejercicio_id ?? null;
        if (!ejercicio) {
          const cuenta = new Map();
          for (const p of aLaVista) cuenta.set(p.ejercicio_id, (cuenta.get(p.ejercicio_id) ?? 0) + 1);
          ejercicio = [...cuenta.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0] ?? null;
        }
        const comparar = (a, b) =>
          Number(b.peso_kg) !== Number(a.peso_kg) ? Number(b.peso_kg) - Number(a.peso_kg) : String(b.alumno_id).localeCompare(String(a.alumno_id));
        const candidatas = aLaVista
          .filter((p) => p.ejercicio_id === ejercicio)
          .filter((p) => !cursor || comparar(cursor, p) > 0)
          .sort(comparar);
        const filas = candidatas.slice(0, limite);
        const ultima = filas[filas.length - 1];
        return send(200, {
          modo: inscriptos.size > 0 ? "clase" : "general",
          ejercicio_id: ejercicio,
          reservas,
          filas,
          cursor: candidatas.length > limite && ultima ? { peso_kg: ultima.peso_kg, alumno_id: ultima.alumno_id } : null,
        });
      }

      if (rpcName === "obtener_kpis_negocio" && fixtures.kpis_negocio) {
        // GOZS-1412: como la RPC real, un ENTRENADOR sin permiso financiero recibe NULL en cada monto.
        const perfilKpis = buildActivePerfilRow(activeUser);
        if (perfilKpis.rol === "ENTRENADOR" && perfilKpis.acceso_financiero !== true) {
          const MONETARIOS = [
            "ingresos", "ingresos_6m", "ingresos_periodo_anterior", "cobranza_esperada", "cobranza_pendiente_monto",
            "ingresos_presencial", "ingresos_online", "cobranza_vencida_monto", "cobranza_por_vencer_monto",
          ];
          const filas = (Array.isArray(fixtures.kpis_negocio) ? fixtures.kpis_negocio : [fixtures.kpis_negocio]).map((fila) => {
            const copia = { ...fila };
            for (const k of MONETARIOS) if (k in copia) copia[k] = null;
            return copia;
          });
          return send(200, Array.isArray(fixtures.kpis_negocio) ? filas : filas[0]);
        }
        return send(200, fixtures.kpis_negocio);
      }
      // Reserva del alumno activo (20261120200000_agenda_online_rpc_reactivar_recurrencia.sql), reducida a lo
      // que usa la app: cupo, límite semanal por veces_por_semana y RETURNS TABLE (reserva_id, aviso).
      if (rpcName === "reservar_clase") {
        const clase = (Array.isArray(fixtures.clases) ? fixtures.clases : []).find((c) => c.id === body?.p_clase_id);
        if (!clase) return send(400, { code: "P0002", message: "La clase no existe" });
        if (!Array.isArray(fixtures.reservas)) fixtures.reservas = [];
        const activas = fixtures.reservas.filter((r) => r.estado !== "CANCELADO");
        if (clase.capacidad != null && activas.filter((r) => r.clase_id === clase.id).length >= clase.capacidad) {
          return send(400, { code: "GZ003", message: "La clase no tiene cupo" });
        }
        const act = (Array.isArray(fixtures.alumno_actividades) ? fixtures.alumno_actividades : []).find(
          (a) => a.alumno_id === activeUser.id && a.actividad === clase.actividad,
        );
        const limite = act && !act.pase_libre ? (act.veces_por_semana ?? null) : null;
        const usadas = activas.filter((r) => r.alumno_id === activeUser.id).length;
        if (limite != null && usadas >= limite) {
          return send(400, { code: "GZ006", message: `Alcanzaste el límite semanal de ${limite} clases` });
        }
        const ahoraIso = new Date().toISOString();
        const reserva = {
          id: crypto.randomUUID(),
          clase_id: clase.id,
          alumno_id: activeUser.id,
          estado: "ANOTADO",
          created_at: ahoraIso,
          updated_at: ahoraIso,
        };
        fixtures.reservas.push(reserva);
        return send(200, [{ reserva_id: reserva.id, aviso: null }]);
      }
      // Misma semántica que la migración OPT-20 (GOZS-1643): sin p_alumno_id devuelve las series del usuario del token.
      if (rpcName === "series_recientes_por_ejercicio") {
        const ids = new Set(Array.isArray(body?.p_ejercicio_ids) ? body.p_ejercicio_ids : []);
        const alumnoId = body?.p_alumno_id ?? activeUser?.id ?? null;
        if (!alumnoId) return send(200, []);
        const limite = Math.min(Math.max(Number(body?.p_limite ?? 50) || 50, 1), 200);
        const sesiones = new Map(
          (Array.isArray(fixtures.registro_sesiones) ? fixtures.registro_sesiones : []).map((s) => [s.id, s]),
        );
        const filas = (Array.isArray(fixtures.registro_series) ? fixtures.registro_series : [])
          .filter((rs) => ids.has(rs.ejercicio_id) && rs.completada && Number(rs.reps_hechas) >= 1)
          .filter((rs) => rs.set_type == null || rs.set_type !== "WARMUP")
          .map((rs) => ({ rs, ses: sesiones.get(rs.sesion_id) }))
          .filter(({ ses }) => ses && (!alumnoId || ses.alumno_id === alumnoId))
          .map(({ rs, ses }) => ({
            ejercicio_id: rs.ejercicio_id,
            sesion_id: rs.sesion_id,
            numero_serie: rs.numero_serie,
            peso_kg: rs.peso_kg,
            reps_hechas: rs.reps_hechas,
            rpe_real: rs.rpe_real ?? null,
            completada: rs.completada,
            set_type: rs.set_type ?? null,
            fecha: ses.fecha,
          }))
          .sort((a, b) =>
            a.ejercicio_id === b.ejercicio_id
              ? String(b.fecha).localeCompare(String(a.fecha))
              : String(a.ejercicio_id).localeCompare(String(b.ejercicio_id)),
          );
        const porEjercicio = new Map();
        return send(
          200,
          filas.filter((f) => {
            const n = (porEjercicio.get(f.ejercicio_id) ?? 0) + 1;
            porEjercicio.set(f.ejercicio_id, n);
            return n <= limite;
          }),
        );
      }
      if (rpcName === "actualizar_estado_dolor") {
        const reporteId = body?.p_reporte_id;
        const nuevoEstado = typeof body?.p_nuevo_estado === "string" ? body.p_nuevo_estado.trim().toUpperCase() : null;
        const nota = typeof body?.p_nota === "string" && body.p_nota.trim() ? body.p_nota.trim() : null;
        const ahoraIso = new Date().toISOString();
        let updatedRow = null;
        if (Array.isArray(fixtures.alumno_historial_dolor) && reporteId) {
          for (const h of fixtures.alumno_historial_dolor) {
            if (h.id === reporteId) {
              if (nuevoEstado) h.estado = nuevoEstado;
              if (nota !== null) h.notas_profesor = nota;
              h.updated_at = ahoraIso;
              updatedRow = { ...h };
            }
          }
        }
        if (Array.isArray(fixtures.v_dolor_activo) && reporteId) {
          for (const d of fixtures.v_dolor_activo) {
            if (d.id === reporteId) {
              if (nuevoEstado) d.estado = nuevoEstado;
              if (nota !== null) d.notas_profesor = nota;
              d.updated_at = ahoraIso;
              if (!updatedRow) updatedRow = { ...d };
            }
          }
        }
        return send(200, fixtures.actualizar_estado_dolor ?? updatedRow ?? { ok: true });
      }
      if (rpcName === "registrar_pago") {
        const cobroId = body?.p_cobro_id;
        const monto = Number(body?.p_monto ?? 0);
        const metodoRaw = String(body?.p_metodo ?? "").toUpperCase();
        const metodo = metodoRaw === "MERCADO_PAGO" ? "PASARELA_ONLINE" : metodoRaw;
        if (!["TRANSFERENCIA", "EFECTIVO", "PASARELA_ONLINE", "OTRO"].includes(metodo)) {
          return send(400, { code: "22023", message: "Método de pago inválido" });
        }
        if (!(monto > 0)) {
          return send(400, { code: "22023", message: "El monto debe ser mayor a 0" });
        }
        const fechaPago = body?.p_fecha_pago ?? null;
        if (fechaPago && fechaPago > getHoyArgentinaIso()) {
          return send(400, { code: "22023", message: "La fecha de cobro no puede ser futura" });
        }
        const ahoraIso = new Date().toISOString();
        const confirmadoAt = fechaPago && fechaPago !== getHoyArgentinaIso() ? `${fechaPago}T15:00:00.000Z` : ahoraIso;
        const nota = typeof body?.p_nota === "string" && body.p_nota.trim() ? body.p_nota.trim() : null;
        if (!Array.isArray(fixtures.cobros)) fixtures.cobros = [];
        const cobro = fixtures.cobros.find((c) => c.id === cobroId);
        if (!cobro) {
          return send(404, { code: "P0002", message: "Cobro no encontrado" });
        }
        const montoLista = Number(cobro.monto ?? monto);
        cobro.estado = "PAGADO";
        cobro.monto = monto;
        if (nota !== null) cobro.notas = nota;
        cobro.updated_at = ahoraIso;
        if (!Array.isArray(fixtures.pagos)) fixtures.pagos = [];
        fixtures.pagos.unshift({
          id: crypto.randomUUID(),
          contratacion_id: cobro.contratacion_id,
          alumno_id: cobro.alumno_id,
          monto,
          monto_lista: montoLista,
          monto_cobrado: monto,
          medio_pago: metodo,
          estado: "CONFIRMADO",
          nota,
          confirmado_at: confirmadoAt,
          created_at: ahoraIso,
          updated_at: ahoraIso,
        });
        return send(200, cobro);
      }
      if (
        rpcName === "asignar_suscripcion_y_cobro" &&
        (Array.isArray(fixtures.cobros) || Array.isArray(fixtures.planes_membresia))
      ) {
        const ahoraIso = new Date().toISOString();
        // GOZS-1493: el ciclo arranca en la fecha de pago (hoy si no viene); futura → 22023.
        const hoy = body?.p_fecha_pago ?? getHoyArgentinaIso();
        if (hoy > getHoyArgentinaIso()) {
          return send(400, { code: "22023", message: "La fecha de pago no puede ser futura" });
        }
        const alumnoId = body?.p_alumno_id;
        const planId = body?.p_plan_id ?? null;
        const plan = (Array.isArray(fixtures.planes_membresia) ? fixtures.planes_membresia : []).find(
          (p) => p.id === planId,
        );
        const monto = Number(body?.p_monto ?? plan?.precio ?? 25000);
        const pagado = Boolean(body?.p_pagado);
        const medio = String(body?.p_medio_pago ?? "TRANSFERENCIA").toUpperCase();
        const concepto = body?.p_concepto ?? plan?.nombre ?? "Membresía";
        const contratacionId = crypto.randomUUID();
        const cobroId = crypto.randomUUID();
        const pagoId = pagado ? crypto.randomUUID() : null;
        const finDate = new Date(`${hoy}T12:00:00Z`);
        finDate.setUTCMonth(finDate.getUTCMonth() + Number(plan?.duracion_meses ?? 1));
        const fechaFin = finDate.toISOString().slice(0, 10);

        if (!Array.isArray(fixtures.contrataciones)) fixtures.contrataciones = [];
        fixtures.contrataciones.unshift({
          id: contratacionId,
          alumno_id: alumnoId,
          tipo_servicio: body?.p_actividad === "RUTINAS" ? "ASESORIA_ONLINE" : "PRESENCIAL",
          plan_membresia_id: planId,
          actividad: body?.p_actividad ?? null,
          dia_vencimiento: Number(hoy.slice(8, 10)) || 10,
          fecha_inicio: hoy,
          fecha_fin: fechaFin,
          estado: "VIGENTE",
          dias_aviso_previo: 5,
          precio_pactado: monto,
          created_at: ahoraIso,
          updated_at: ahoraIso,
        });
        if (!Array.isArray(fixtures.cobros)) fixtures.cobros = [];
        fixtures.cobros.unshift({
          id: cobroId,
          contratacion_id: contratacionId,
          alumno_id: alumnoId,
          monto,
          fecha_vencimiento: fechaFin,
          estado: pagado ? "PAGADO" : "PENDIENTE",
          concepto,
          notas: body?.p_nota ?? null,
          created_at: ahoraIso,
          updated_at: ahoraIso,
        });
        if (pagado) {
          if (!Array.isArray(fixtures.pagos)) fixtures.pagos = [];
          fixtures.pagos.unshift({
            id: pagoId,
            contratacion_id: contratacionId,
            alumno_id: alumnoId,
            monto,
            monto_lista: monto,
            monto_cobrado: monto,
            medio_pago: medio === "MERCADO_PAGO" ? "PASARELA_ONLINE" : medio,
            estado: "CONFIRMADO",
            nota: body?.p_nota ?? null,
            confirmado_at: ahoraIso,
            created_at: ahoraIso,
            updated_at: ahoraIso,
          });
        }
        return send(200, [
          {
            contratacion_id: contratacionId,
            cobro_id: cobroId,
            pago_id: pagoId,
            estado_cobro: pagado ? "PAGADO" : "PENDIENTE",
            monto,
            concepto,
          },
        ]);
      }
      if (rpcName === "cancelar_clase_con_aviso") {
        const claseId = body?.p_clase_id;
        const motivo = typeof body?.p_motivo === "string" && body.p_motivo.trim() ? body.p_motivo.trim() : null;
        const ahoraIso = new Date().toISOString();
        if (!Array.isArray(fixtures.clases)) fixtures.clases = [];
        const clase = fixtures.clases.find((c) => c.id === claseId);
        if (!clase) return send(404, { code: "P0002", message: "Clase no encontrada" });
        clase.estado = "CANCELADA";
        clase.motivo_cancelacion = motivo;
        clase.updated_at = ahoraIso;
        return send(200, clase);
      }
      if (rpcName === "reactivar_clase") {
        const claseId = body?.p_clase_id;
        const ahoraIso = new Date().toISOString();
        if (!Array.isArray(fixtures.clases)) fixtures.clases = [];
        const clase = fixtures.clases.find((c) => c.id === claseId);
        if (!clase) return send(404, { code: "P0002", message: "Clase no encontrada" });
        clase.estado = "PROGRAMADA";
        clase.motivo_cancelacion = null;
        clase.updated_at = ahoraIso;
        return send(200, clase);
      }
      if (rpcName === "eliminar_clase_vacia") {
        const claseId = body?.p_clase_id;
        if (Array.isArray(fixtures.clases)) {
          fixtures.clases = fixtures.clases.filter((c) => c.id !== claseId);
        }
        return send(200, { ok: true });
      }
      if (rpcName === "anotar_alumno_coach") {
        const ahoraIso = new Date().toISOString();
        const reservaId = crypto.randomUUID();
        if (!Array.isArray(fixtures.reservas)) fixtures.reservas = [];
        fixtures.reservas.push({
          id: reservaId,
          clase_id: body?.p_clase_id,
          alumno_id: body?.p_alumno_id,
          estado: "ANOTADO",
          created_at: ahoraIso,
          updated_at: ahoraIso,
        });
        return send(200, [{ reserva_id: reservaId, requiere_confirmacion: false, advertencia: null }]);
      }
      if (rpcName === "quitar_reserva_coach") {
        const reservaId = body?.p_reserva_id;
        if (Array.isArray(fixtures.reservas)) {
          fixtures.reservas = fixtures.reservas.filter((r) => r.id !== reservaId);
        }
        return send(200, { ok: true });
      }
      if (rpcName === "marcar_ausente") {
        const reservaId = body?.p_reserva_id;
        const ahoraIso = new Date().toISOString();
        if (Array.isArray(fixtures.reservas)) {
          const r = fixtures.reservas.find((item) => item.id === reservaId);
          if (r) {
            r.estado = "AUSENTE";
            r.updated_at = ahoraIso;
            return send(200, r);
          }
        }
        return send(200, { ok: true });
      }
      if (rpcName === "crear_clases_agenda") {
        const ahoraIso = new Date().toISOString();
        const entradas = Array.isArray(body?.p_clases) ? body.p_clases : body ? [body] : [];
        if (!Array.isArray(fixtures.clases)) fixtures.clases = [];
        const creadas = entradas.map((c) => ({
          id: crypto.randomUUID(),
          horario_id: c.horario_id ?? null,
          actividad: c.actividad ?? "FUNCIONAL",
          inicio: c.inicio ?? ahoraIso,
          duracion_minutos: Number(c.duracion_minutos ?? 60),
          capacidad: c.capacidad ?? null,
          estado: "PROGRAMADA",
          motivo_cancelacion: null,
          created_at: ahoraIso,
          updated_at: ahoraIso,
        }));
        fixtures.clases.push(...creadas);
        return send(200, creadas);
      }
      // GOZS-1381: la base migrada siembra las 3 plantillas genéricas; una fixture puede simular que faltan.
      if (rpcName === "plantillas_genericas_disponibles") {
        if (Array.isArray(fixtures.plantillas_genericas_disponibles)) {
          return send(200, fixtures.plantillas_genericas_disponibles);
        }
        return send(200, [
          "22222222-2222-4222-8222-2222222222a1",
          "22222222-2222-4222-8222-2222222222b2",
          "22222222-2222-4222-8222-2222222222c3",
        ]);
      }
      // GOZS-1659 (OPT-04): bandeja del chat con límite, cursor y versión (mismo contrato que la RPC).
      if (rpcName === "bandeja_chat") {
        const convs = Array.isArray(fixtures.conversaciones) ? fixtures.conversaciones : [];
        const msgs = Array.isArray(fixtures.mensajes) ? fixtures.mensajes : [];
        const base = convs.map((c) => {
          const propios = msgs.filter((m) => m.conversacion_id === c.id);
          return {
            c,
            propios,
            no_leidos: propios.filter((m) => !m.leido && m.remitente_id === c.alumno_id).length,
            total: propios.filter((m) => !m.leido).length,
          };
        });
        const staffBaja = getAllPerfiles(activeUser)
          .filter((p) => (p.rol === "ADMIN" || p.rol === "ENTRENADOR") && !((p.estado_cuenta ?? "ACTIVO") === "ACTIVO" && !p.fecha_baja))
          .map((p) => ({ id: p.id, nombre_completo: p.nombre_completo ?? "Entrenador", rol: p.rol }));
        const version = crypto
          .createHash("md5")
          .update([
            base.length,
            base.reduce((max, b) => (String(b.c.updated_at ?? "") > max ? String(b.c.updated_at ?? "") : max), ""),
            base.reduce((n, b) => n + b.no_leidos, 0),
            base.reduce((n, b) => n + b.total, 0),
            JSON.stringify(staffBaja),
          ].join("|"))
          .digest("hex");
        if (body?.p_version && body.p_version === version && !body?.p_cursor) {
          return send(200, { version, sin_cambios: true });
        }
        const limite = Math.min(Math.max(Number(body?.p_limite ?? 30) || 30, 1), 100);
        const clave = (b) => [b.no_leidos > 0 ? 1 : 0, String(b.c.updated_at ?? ""), String(b.c.id)];
        const ordenadas = [...base].sort((a, b) => {
          const [ca, ua, ia] = clave(a);
          const [cb, ub, ib] = clave(b);
          return cb - ca || ub.localeCompare(ua) || ia.localeCompare(ib);
        });
        const cur = body?.p_cursor;
        const desde = cur
          ? ordenadas.findIndex((b) => {
              const [cnl, u, id] = clave(b);
              const ccnl = cur.con_no_leidos ? 1 : 0;
              return cnl < ccnl || (cnl === ccnl && (u < cur.updated_at || (u === cur.updated_at && id > cur.id)));
            })
          : 0;
        const resto = desde < 0 ? [] : ordenadas.slice(desde);
        const pagina = resto.slice(0, limite);
        const ultimaFila = pagina[pagina.length - 1];
        return send(200, {
          version,
          total: base.length,
          no_leidos_total: base.reduce((n, b) => n + b.no_leidos, 0),
          siguiente:
            resto.length > limite && ultimaFila
              ? { con_no_leidos: ultimaFila.no_leidos > 0, updated_at: ultimaFila.c.updated_at, id: ultimaFila.c.id }
              : null,
          conversaciones: pagina.map(({ c, propios, no_leidos }) => {
            const u = [...propios].sort((a, b) =>
              String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)),
            )[0];
            const contenido = u ? String(u.contenido ?? "") : null;
            return {
              id: c.id,
              alumno_id: c.alumno_id,
              responsable_id: c.responsable_id ?? null,
              estado: c.estado ?? "ABIERTA",
              created_at: c.created_at,
              updated_at: c.updated_at,
              ultimo_mensaje_id: u?.id ?? null,
              ultimo_remitente_id: u?.remitente_id ?? null,
              ultimo_contenido: contenido === null ? null : contenido.slice(0, 280),
              ultimo_truncado: contenido !== null && contenido.length > 280,
              ultimo_leido: u ? Boolean(u.leido) : null,
              ultimo_requiere_lectura_inicio: u ? Boolean(u.requiere_lectura_inicio) : null,
              ultimo_created_at: u?.created_at ?? null,
              no_leidos,
            };
          }),
          staff_baja: staffBaja,
        });
      }
      if (rpcName === "listar_entrenadores_staff") {
        if (Array.isArray(fixtures.entrenadores_staff)) {
          return send(200, fixtures.entrenadores_staff);
        }
        const staffRows = getAllPerfiles(activeUser)
          .filter((p) => p.rol === "ADMIN" || p.rol === "ENTRENADOR")
          .map((p) => ({ id: p.id, nombre_completo: p.nombre_completo ?? "Entrenador", rol: p.rol }));
        return send(200, staffRows);
      }
      if (rpcName === "feriados_en_rango" && Array.isArray(fixtures.feriados)) {
        const desde = typeof body?.p_desde === "string" ? body.p_desde : null;
        const hasta = typeof body?.p_hasta === "string" ? body.p_hasta : null;
        const filtrados = fixtures.feriados.filter((f) => {
          const fecha = typeof f?.fecha === "string" ? f.fecha : "";
          if (desde && fecha < desde) return false;
          if (hasta && fecha > hasta) return false;
          return true;
        });
        return send(200, filtrados);
      }
      // OPT-07 (GOZS-1655): escrituras de Rutinas en un viaje, mismo contrato que
      // 20261230211655_opt07_rutinas_escrituras_que_devuelven.sql (plan + árbol en la respuesta).
      if (rpcName === "guardar_rutina_con_arbol" || rpcName === "activar_rutina" || rpcName === "copiar_dia_a_rutina") {
        for (const t of ["planes_entrenamiento", "dias_rutina", "ejercicios_en_rutina"]) {
          if (!Array.isArray(fixtures[t])) fixtures[t] = [];
        }
        const ahora = () => new Date().toISOString();
        const negocio = (code, message) => send(400, { code, message, details: null, hint: null });
        const planConArbol = (id) => {
          const dias = fixtures.dias_rutina.filter((d) => d.plan_id === id).sort((a, b) => a.orden - b.orden);
          const diaIds = new Set(dias.map((d) => d.id));
          return {
            plan: fixtures.planes_entrenamiento.find((p) => p.id === id),
            dias,
            ejercicios_en_rutina: fixtures.ejercicios_en_rutina.filter((e) => diaIds.has(e.dia_id)),
          };
        };
        const reemplazarDias = (planId, dias) => {
          // GOZS-1711: sin la clave `repetible` se conserva la marca del día existente (igual que guardar_rutina).
          const marcas = new Map(fixtures.dias_rutina.filter((d) => d.plan_id === planId).map((d) => [d.id, d.repetible]));
          const viejos = new Set(marcas.keys());
          fixtures.dias_rutina = fixtures.dias_rutina.filter((d) => !viejos.has(d.id));
          fixtures.ejercicios_en_rutina = fixtures.ejercicios_en_rutina.filter((e) => !viejos.has(e.dia_id));
          (Array.isArray(dias) ? dias : []).forEach((d, i) => {
            const diaId = crypto.randomUUID();
            fixtures.dias_rutina.push({ id: diaId, plan_id: planId, nombre: d.nombre, orden: i + 1, repetible: d.repetible ?? marcas.get(d.id) ?? false });
            (Array.isArray(d.ejercicios) ? d.ejercicios : []).forEach((e, j) => {
              const { id: _id, dia_id: _dia, nombre: _nombre, ...resto } = e;
              fixtures.ejercicios_en_rutina.push({ ...resto, id: crypto.randomUUID(), dia_id: diaId, orden: j + 1 });
            });
          });
        };
        const nuevoPlan = (base) => {
          const plan = { id: crypto.randomUUID(), created_at: ahora(), updated_at: ahora(), fecha_inicio: ahora(), fecha_fin: null, ...base };
          fixtures.planes_entrenamiento.unshift(plan);
          return plan;
        };

        if (rpcName === "activar_rutina") {
          const plan = fixtures.planes_entrenamiento.find((p) => p.id === body?.p_plan_id);
          if (!plan) return negocio("GZ010", "La rutina que intentas activar ya no existe");
          if (!plan.alumno_id) return negocio("GZ010", "Solo se puede activar una rutina asignada a un alumno");
          const cambiados = [];
          for (const p of fixtures.planes_entrenamiento) {
            if (p.alumno_id === plan.alumno_id && p.estado === "ACTIVO" && p.id !== plan.id) {
              Object.assign(p, { estado: "INACTIVO", fecha_fin: ahora(), updated_at: ahora() });
              cambiados.push(p);
            }
          }
          if (plan.estado !== "ACTIVO" || plan.fecha_fin) {
            Object.assign(plan, { estado: "ACTIVO", fecha_fin: null, updated_at: ahora() });
            cambiados.push(plan);
          }
          return send(200, { plan_id: plan.id, planes: cambiados });
        }

        if (rpcName === "copiar_dia_a_rutina") {
          const plan = fixtures.planes_entrenamiento.find((p) => p.id === body?.p_plan_destino_id);
          if (!plan) return negocio("GZ010", "La rutina que intentas guardar ya no existe");
          if (body?.p_version && body.p_version !== plan.updated_at) {
            return negocio("GZ011", "Esta rutina cambió en otra pestaña o dispositivo. Recarga para ver la última versión");
          }
          const actual = planConArbol(plan.id);
          const dias = actual.dias.map((d) => ({
            nombre: d.nombre,
            repetible: d.repetible,
            ejercicios: actual.ejercicios_en_rutina.filter((e) => e.dia_id === d.id).sort((a, b) => a.orden - b.orden),
          }));
          reemplazarDias(plan.id, [...dias, body?.p_dia ?? { nombre: "Día", ejercicios: [] }]);
          plan.updated_at = ahora();
          return send(200, planConArbol(plan.id));
        }

        // guardar_rutina_con_arbol
        const p = body?.p_payload ?? {};
        if (!String(p.nombre ?? "").trim()) return negocio("GZ010", "La rutina necesita un nombre");
        const origen = p.plan_id ? fixtures.planes_entrenamiento.find((x) => x.id === p.plan_id) : null;
        if (p.plan_id && !origen) return negocio("GZ010", "La rutina que intentas guardar ya no existe");
        const otros = [];
        let plan;
        if (origen && !p.como_nueva && !p.como_plantilla) {
          if (p.version && p.version !== origen.updated_at) {
            return negocio("GZ011", "Esta rutina cambió en otra pestaña o dispositivo. Recarga para ver la última versión");
          }
          Object.assign(origen, { nombre: p.nombre, comentarios: p.comentarios ?? null, updated_at: ahora() });
          if (Array.isArray(p.tags)) origen.tags = p.tags;
          if (origen.alumno_id == null && p.estado) origen.estado = p.estado;
          reemplazarDias(origen.id, p.dias);
          plan = origen;
        } else {
          const alumnoId = p.como_plantilla ? null : (p.alumno_id ?? origen?.alumno_id ?? null);
          if (origen && alumnoId && origen.alumno_id === alumnoId && origen.estado === "ACTIVO") {
            Object.assign(origen, { estado: "INACTIVO", fecha_fin: ahora(), updated_at: ahora() });
            otros.push({ id: origen.id, estado: origen.estado, fecha_fin: origen.fecha_fin, updated_at: origen.updated_at });
          }
          plan = nuevoPlan({
            profesor_id: activeUser.id,
            alumno_id: alumnoId,
            nombre: p.nombre,
            comentarios: p.comentarios ?? null,
            etiqueta: p.etiqueta ?? origen?.etiqueta ?? null,
            tags: Array.isArray(p.tags) ? p.tags : [],
            tipo: alumnoId ? "DE_ALUMNO" : "PLANTILLA",
            plan_origen_id: origen?.id ?? null,
            estado: alumnoId ? (origen?.estado ?? "ACTIVO") : (p.estado ?? "BORRADOR"),
          });
          if (p.como_plantilla && origen && !Array.isArray(p.dias)) {
            const arbol = planConArbol(origen.id);
            reemplazarDias(plan.id, arbol.dias.map((d) => ({
              nombre: d.nombre,
              repetible: d.repetible,
              ejercicios: arbol.ejercicios_en_rutina.filter((e) => e.dia_id === d.id),
            })));
          } else {
            reemplazarDias(plan.id, p.dias);
          }
        }
        const respuesta = { ...planConArbol(plan.id), otros_planes: otros };
        const plantilla = body?.p_plantilla;
        if (plantilla && typeof plantilla === "object") {
          if (!String(plantilla.nombre ?? "").trim()) {
            respuesta.plantilla = null;
            respuesta.plantilla_error = { code: "GZ010", message: "La rutina necesita un nombre" };
          } else {
            const arbol = planConArbol(plan.id);
            const clon = nuevoPlan({
              ...plan,
              id: crypto.randomUUID(),
              alumno_id: null,
              tipo: "PLANTILLA",
              nombre: plantilla.nombre,
              estado: plantilla.estado ?? "ACTIVO",
              plan_origen_id: plan.id,
            });
            reemplazarDias(clon.id, arbol.dias.map((d) => ({
              nombre: d.nombre,
              repetible: d.repetible,
              ejercicios: arbol.ejercicios_en_rutina.filter((e) => e.dia_id === d.id),
            })));
            respuesta.plantilla = planConArbol(clon.id);
          }
        }
        return send(200, respuesta);
      }

      if (rpcName === "registrar_marca_funcional") {
        const ahoraIso = new Date().toISOString();
        if (!Array.isArray(fixtures.v_prs)) fixtures.v_prs = [];
        const entry = {
          alumno_id: body?.p_alumno_id,
          ejercicio_id: body?.p_ejercicio_id,
          peso_kg: Number(body?.p_peso_kg ?? 0),
          reps: Number(body?.p_reps ?? 1),
          fecha: body?.p_fecha ?? getHoyArgentinaIso(),
          serie_id: crypto.randomUUID(),
        };
        fixtures.v_prs.push(entry);
        return send(200, { ...entry, created_at: ahoraIso });
      }
      // GOZS-1588: récord del ranking de una actividad; si el alumno no la tiene, se lo inscribe (beca).
      if (rpcName === "registrar_marca_ranking") {
        if (!Array.isArray(fixtures.v_prs)) fixtures.v_prs = [];
        if (!Array.isArray(fixtures.alumno_actividades)) fixtures.alumno_actividades = [];
        const alumnoId = body?.p_alumno_id;
        const actividad = String(body?.p_actividad ?? "").toUpperCase();
        if (!["FUNCIONAL", "BOXEO", "RUTINAS"].includes(actividad)) {
          return send(400, { code: "22023", message: "Actividad inválida: debe ser FUNCIONAL, BOXEO o RUTINAS" });
        }
        const inscripto = !fixtures.alumno_actividades.some((a) => a.alumno_id === alumnoId && a.actividad === actividad);
        if (inscripto) {
          fixtures.alumno_actividades.push({ alumno_id: alumnoId, actividad, veces_por_semana: 1, pase_libre: false });
        }
        fixtures.v_prs.push({
          alumno_id: alumnoId,
          ejercicio_id: body?.p_ejercicio_id,
          peso_kg: Number(body?.p_peso_kg ?? 0),
          reps: Number(body?.p_reps ?? 1),
          fecha: body?.p_fecha ?? getHoyArgentinaIso(),
          serie_id: crypto.randomUUID(),
        });
        return send(200, { sesion_id: crypto.randomUUID(), inscripto, contratacion_id: inscripto ? crypto.randomUUID() : null, plan_nombre: null });
      }
      // GOZS-1656 (OPT-08): clases fijas del alta en lote; éxito por horario.
      if (rpcName === "asignar_clases_fijas") {
        const ids = [...new Set(Array.isArray(body?.p_horario_ids) ? body.p_horario_ids : [])];
        const ahora = new Date().toISOString();
        return send(200, {
          asignadas: ids.map((horarioId) => ({
            id: crypto.randomUUID(),
            alumno_id: body?.p_alumno_id ?? null,
            horario_id: horarioId,
            created_at: ahora,
            ya_estaba: false,
          })),
          fallidas: [],
        });
      }
      // GOZS-1656 (OPT-08): perfil, actividades y arancel en una transacción; devuelve solo lo pedido.
      if (rpcName === "actualizar_perfil_alumno") {
        const alumnoId = body?.p_alumno_id ?? null;
        const cambios = body?.p_cambios ?? {};
        const ahora = new Date().toISOString();
        const res = {};
        if (cambios.perfil) {
          const alumno = Array.isArray(fixtures.alumnos) ? fixtures.alumnos.find((a) => a.id === alumnoId) : null;
          if (alumno) Object.assign(alumno, cambios.perfil, { updated_at: ahora });
          res.perfil = { id: alumnoId, ...(alumno ?? {}), ...cambios.perfil, updated_at: ahora };
        }
        if (Array.isArray(cambios.actividades)) {
          res.actividades = cambios.actividades.map((a) => ({
            id: crypto.randomUUID(),
            alumno_id: alumnoId,
            pase_libre: false,
            sin_dias_fijos: false,
            ...a,
            created_at: ahora,
            updated_at: ahora,
          }));
        }
        if (cambios.arancel) {
          res.contratacion = {
            id: cambios.arancel.contratacion_id,
            alumno_id: alumnoId,
            precio_pactado: Number(cambios.arancel.precio),
            updated_at: ahora,
          };
        }
        return send(200, res);
      }
      if (rpcName === "actualizar_nombre_preferido") {
        const rawNombre = typeof body?.p_nombre === "string" ? body.p_nombre.trim() : "";
        if (rawNombre.length > 30) {
          return send(400, { code: "22001", message: "El nombre tiene más de 30 caracteres" });
        }
        const normalized = rawNombre.length > 0 ? rawNombre : null;
        if (fixtures.perfil) fixtures.perfil.nombre_preferido = normalized;
        if (Array.isArray(fixtures.alumnos) && fixtures.alumnos[0]) {
          fixtures.alumnos[0].nombre_preferido = normalized;
        }
        return send(200, normalized);
      }
      if (rpcName === "registrar_molestia") {
        const id = body?.p_id || crypto.randomUUID();
        const sesionId = body?.p_sesion_id;
        if (!Array.isArray(fixtures.registro_sesiones)) fixtures.registro_sesiones = [];
        if (sesionId && !fixtures.registro_sesiones.some((s) => s.id === sesionId)) {
          fixtures.registro_sesiones.unshift({
            id: sesionId,
            alumno_id: activeUser.id,
            dia_id: body?.p_dia_id ?? null,
            fecha: new Date().toISOString(),
            duracion_minutos: null,
            volumen_total_kg: 0,
            effective_volume_kg: 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
        }
        if (!Array.isArray(fixtures.alumno_historial_dolor)) fixtures.alumno_historial_dolor = [];
        if (!fixtures.alumno_historial_dolor.some((d) => d.id === id)) {
          const eva = Number(body?.p_eva ?? 5);
          const sintomas = Array.isArray(body?.p_sintomas) ? body.p_sintomas : [];
          fixtures.alumno_historial_dolor.push({
            id,
            alumno_id: activeUser.id,
            ejercicio_id: body?.p_ejercicio_id,
            zona_articular: body?.p_zona,
            eva,
            severidad: eva >= 7 ? "AGUDO" : eva >= 4 ? "MODERADO" : "LEVE",
            notas_alumno: body?.p_notas ?? null,
            notas_profesor: null,
            fecha_reporte: new Date().toISOString().slice(0, 10),
            momento_aparicion: body?.p_momento ?? null,
            es_sintoma_alarma: sintomas.length > 0 || eva >= 10,
            sintomas_alarma: sintomas,
            estado: "PENDIENTE",
            sesion_id: sesionId ?? null,
            ejercicio_en_rutina_id: body?.p_ejercicio_en_rutina_id ?? null,
            numero_serie: body?.p_numero_serie ?? null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
          if (sintomas.length > 0 || eva >= 7) {
            if (!Array.isArray(fixtures.alertas_entrenador)) fixtures.alertas_entrenador = [];
            fixtures.alertas_entrenador.push({
              id: crypto.randomUUID(),
              profesor_id: fixtures.perfil?.profesor_asignado_id ?? USER.id,
              alumno_id: activeUser.id,
              ejercicio_id: body?.p_ejercicio_id ?? null,
              reporte_dolor_id: id,
              tipo_alerta: sintomas.length > 0 || eva >= 10 ? "SINTOMA_ALARMA" : "DOLOR_AGUDO",
              severidad: sintomas.length > 0 || eva >= 10 ? "CRITICA" : "ALTA",
              estado: "PENDIENTE",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }
        }
        if (body?.p_numero_serie != null && Array.isArray(fixtures.registro_series)) {
          for (const s of fixtures.registro_series) {
            if (
              s.sesion_id === sesionId &&
              s.ejercicio_id === body.p_ejercicio_id &&
              s.numero_serie === body.p_numero_serie
            ) {
              s.pain_reported = true;
              s.pain_notes = [body.p_zona, `${body.p_eva}/10`, body.p_notas].filter(Boolean).join(" · ");
            }
          }
        }
        return send(200, id);
      }

      // GOZS-1653 (OPT-13): Mi progreso agregado y el historial paginado, calculados desde las mismas
      // tablas en memoria con las reglas de las funciones reales (filtran por el usuario autenticado).
      if (rpcName === "mi_progreso_alumno" || rpcName === "historial_sesiones_alumno") {
        const forzada = ["registro_sesiones", "registro_series"].find((t) => fallosTabla[t]);
        if (forzada) return send(fallosTabla[forzada], { code: "PGRST000", message: `Fallo forzado en ${forzada}` });
        const uid = activeUser.id;
        const sesiones = (Array.isArray(fixtures.registro_sesiones) ? fixtures.registro_sesiones : []).filter(
          (x) => x.alumno_id === uid,
        );
        const idsSesion = new Map(sesiones.map((x) => [x.id, x]));
        const series = (Array.isArray(fixtures.registro_series) ? fixtures.registro_series : []).filter((x) =>
          idsSesion.has(x.sesion_id),
        );
        const nombreDe = new Map((Array.isArray(fixtures.ejercicios) ? fixtures.ejercicios : []).map((e) => [e.id, e.nombre]));
        const esAprox = (t) => ["W", "WARMUP"].includes(String(t ?? "").trim().toUpperCase());
        const ms = (f) => new Date(f).getTime();
        return send(200, rpcName === "mi_progreso_alumno" ? miProgresoStub(sesiones, series, idsSesion, nombreDe, esAprox, ms, body?.p_version) : historialStub(sesiones, series, nombreDe, esAprox, ms, body));
      }

      // GOZS-1651 (OPT-06): cabecera y series en una escritura, con las reglas de la función real.
      if (rpcName === "registrar_entrenamiento_lote") {
        const lote = body?.p_lote ?? {};
        const ses = lote.sesion ?? {};
        const series = Array.isArray(lote.series) ? lote.series : [];
        const parciales = Array.isArray(lote.series_parciales) ? lote.series_parciales : [];
        if (!ses.id || series.length + parciales.length > 500) {
          return send(400, { code: "22023", message: "Lote invalido" });
        }
        // Mismo CHECK que registro_sesiones_motivo_cambio_dia_check (GOZS-1710).
        if (ses.motivo_cambio_dia != null && !MOTIVOS_CAMBIO_DIA.has(ses.motivo_cambio_dia)) {
          return send(400, {
            code: "23514",
            message: 'new row for relation "registro_sesiones" violates check constraint "registro_sesiones_motivo_cambio_dia_check"',
          });
        }
        if (!Array.isArray(fixtures.registro_sesiones)) fixtures.registro_sesiones = [];
        if (!Array.isArray(fixtures.registro_series)) fixtures.registro_series = [];
        const ahora = new Date().toISOString();
        const cierra = ses.estado === "COMPLETADA";
        let sesion = fixtures.registro_sesiones.find((s) => s.id === ses.id);
        if (!sesion) {
          // Sin cierre: INSERT .. ON CONFLICT DO NOTHING con EN_CURSO.
          sesion = {
            created_at: ahora,
            fecha: ahora,
            ...ses,
            alumno_id: ses.alumno_id ?? activeUser.id,
            estado: cierra ? "COMPLETADA" : "EN_CURSO",
            updated_at: ahora,
          };
          fixtures.registro_sesiones.push(sesion);
        } else if (cierra) {
          // Cierre: solo las claves presentes; una serie tardía (sin cierre) no reabre la sesión.
          Object.assign(sesion, ses, { estado: "COMPLETADA", updated_at: ahora });
        }
        const cambiadas = [];
        let sinCambios = 0;
        const aplicar = (item, parcial) => {
          const nuevo = parcial
            ? { peso_kg: item.peso_kg ?? 0, reps_hechas: item.reps_hechas ?? 0 }
            : { ...item, sesion_id: ses.id, completada: true };
          const idx = fixtures.registro_series.findIndex(
            (s) =>
              s.sesion_id === ses.id &&
              s.ejercicio_id === item.ejercicio_id &&
              Number(s.numero_serie) === Number(item.numero_serie),
          );
          if (idx >= 0) {
            const previa = fixtures.registro_series[idx];
            // WHERE .. IS DISTINCT FROM: una fila igual no se reescribe.
            if (Object.keys(nuevo).every((k) => String(previa[k]) === String(nuevo[k]))) {
              sinCambios += 1;
              return;
            }
            fixtures.registro_series[idx] = { ...previa, ...nuevo, updated_at: ahora };
            cambiadas.push(fixtures.registro_series[idx]);
            return;
          }
          const fila = {
            id: crypto.randomUUID(),
            created_at: ahora,
            updated_at: ahora,
            completada: false,
            ...nuevo,
            sesion_id: ses.id,
            ejercicio_id: item.ejercicio_id,
            numero_serie: item.numero_serie,
          };
          fixtures.registro_series.push(fila);
          cambiadas.push(fila);
        };
        for (const item of series) aplicar(item, false);
        for (const item of parciales) aplicar(item, true);
        return send(200, {
          sesion,
          series: cambiadas.map(({ id, ejercicio_id, numero_serie, updated_at }) => ({ id, ejercicio_id, numero_serie, updated_at })),
          sin_cambios: sinCambios,
          rechazadas: [],
          dia_descartado: false,
        });
      }

      return send(200, {});
    }

    const single = String(req.headers.accept || "").includes("pgrst.object");
    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;

    // Perfiles (soporta id del stub coach, staff y alumnos bajo filtrado PostgREST completo)
    if (pathname === "/rest/v1/perfiles") {
      if (req.method === "GET" && fallosTabla.perfiles) {
        return send(fallosTabla.perfiles, { code: "PGRST000", message: "Fallo forzado en perfiles" });
      }
      if (req.method === "PATCH") {
        const rawBuf = await readRawBody(req);
        const body = tryParseJson(rawBuf) || {};
        llamadas.push({ method: req.method, path: pathname, query: parsedUrl.search, body, ts: new Date().toISOString() });
        const hasFilter = Array.from(parsedUrl.searchParams.keys()).some(
          (k) => !["select", "order", "limit", "offset", "on_conflict"].includes(k),
        );
        if (hasFilter) {
          const allRows = getAllPerfiles(activeUser);
          const matches = applyPostgrestQuery("perfiles", allRows, parsedUrl.searchParams, activeUser, rangeHeader);
          const matchIds = new Set(matches.map((m) => m.id));
          const updated = [];
          if (matchIds.has(activeUser.id)) {
            fixtures.perfil = { ...(fixtures.perfil || {}), ...body };
          }
          if (Array.isArray(fixtures.alumnos)) {
            fixtures.alumnos = fixtures.alumnos.map((a) => {
              if (!matchIds.has(a.id)) return a;
              const next = { ...a, ...body, updated_at: new Date().toISOString() };
              updated.push(next);
              return next;
            });
          }
          if (Array.isArray(fixtures.staff)) {
            fixtures.staff = fixtures.staff.map((s) => {
              if (!matchIds.has(s.id)) return s;
              const next = { ...s, ...body, updated_at: new Date().toISOString() };
              updated.push(next);
              return next;
            });
          }
          if (updated.length === 0 && matchIds.has(activeUser.id)) {
            updated.push(buildActivePerfilRow(activeUser));
          }
          return send(200, single ? updated[0] ?? {} : updated);
        }
        if (fixtures.perfil) Object.assign(fixtures.perfil, body);
        if (Array.isArray(fixtures.alumnos) && fixtures.alumnos[0]) Object.assign(fixtures.alumnos[0], body);
        return send(200, fixtures.perfil ? [fixtures.perfil] : []);
      }

      const activeRow = buildActivePerfilRow(activeUser);
      if (
        (reqUrl.includes(`id=eq.${activeRow.id}`) || reqUrl.includes(`id=eq.${USER.id}`)) &&
        !parsedUrl.searchParams.has("rol") &&
        !parsedUrl.searchParams.has("or")
      ) {
        const merged = anidarPlanesEnPerfil(
          getAllPerfiles(activeUser).find((p) => p.id === activeRow.id) ?? activeRow,
          parsedUrl.searchParams.get("select") || "*",
          parsedUrl.searchParams,
        );
        return send(200, single ? merged : [merged]);
      }

      const allRows = getAllPerfiles(activeUser);
      const result = applyPostgrestQuery("perfiles", allRows, parsedUrl.searchParams, activeUser, rangeHeader).slice(
        0,
        POSTGREST_MAX_ROWS,
      );
      if (single) {
        if (result.length === 0) {
          return send(406, { code: "PGRST116", details: "The result contains 0 rows", message: "no rows" });
        }
        return send(200, result[0]);
      }
      return send(200, result);
    }

    // Tablas PostgREST genéricas y vistas derivadas
    const tabla = pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];

    if (req.method === "GET" && tabla && fallosTabla[tabla]) {
      return send(fallosTabla[tabla], { code: "PGRST000", message: `Fallo forzado en ${tabla}` });
    }

    // GOZS-1885: «Cobros por confirmar» lee los pedidos informados (pagos PENDIENTE con informado_at). Los pagos
    // de los fixtures no son pedidos: sin este corte el filtro `not.is.null` no aplica y aparecerían todos.
    if (req.method === "GET" && tabla === "pagos" && parsedUrl.searchParams.has("informado_at")) {
      const pedidos = (Array.isArray(fixtures.pagos) ? fixtures.pagos : []).filter(
        (p) => p.informado_at && p.estado === "PENDIENTE",
      );
      return send(200, pedidos);
    }

    if (req.method === "GET" && tabla) {
      let sourceRows = Array.isArray(fixtures[tabla]) ? fixtures[tabla] : null;
      if (sourceRows === null) {
        if (tabla === "v_dolor_activo") sourceRows = deriveDolorActivo(activeUser);
        else if (tabla === "v_estado_alumno") sourceRows = deriveEstadoAlumno();
        else if (tabla === "v_prs") sourceRows = derivePrs();
        else if (tabla === "ejercicios_sustitutos_molestia") sourceRows = defaultSustitutosMolestia;
        else if (tabla === "ejercicios_avisos_bloque") sourceRows = defaultAvisosBloque;
        // GOZS-1705: sin fixture, PostgREST devuelve [] (no `{}`): el panel de sparring muestra vacío.
        else if (tabla === "sparring_box") sourceRows = [];
      }
      if (Array.isArray(sourceRows)) {
        // OPT-12: PostgREST corta en `max_rows` (supabase/config.toml) sin error; el stub también.
        const result = applyPostgrestQuery(tabla, sourceRows, parsedUrl.searchParams, activeUser, rangeHeader).slice(
          0,
          POSTGREST_MAX_ROWS,
        );
        if (single) {
          if (result.length === 0) {
            return send(406, { code: "PGRST116", details: "The result contains 0 rows", message: "no rows" });
          }
          return send(200, result[0]);
        }
        return send(200, result);
      }
    }

    // `select(..., { count: "exact", head: true })`: HEAD sin cuerpo y el total en Content-Range, como
    // PostgREST. Lo usa el conteo de uso de un ejercicio al pedir su borrado (OPT-15, GOZS-1667).
    if (req.method === "HEAD" && tabla) {
      const filas = Array.isArray(fixtures[tabla]) ? fixtures[tabla] : [];
      const total = applyPostgrestQuery(tabla, filas, parsedUrl.searchParams, activeUser, undefined).length;
      res.writeHead(200, {
        "content-type": "application/json",
        "content-range": `*/${total}`,
        "access-control-allow-origin": req.headers.origin || "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
        "access-control-expose-headers": "content-range",
      });
      return res.end();
    }

    if ((req.method === "POST" || req.method === "PATCH" || req.method === "PUT" || req.method === "DELETE") && pathname.startsWith("/rest/v1/")) {
      const rawBuf = await readRawBody(req);
      const body = tryParseJson(rawBuf);
      llamadas.push({
        method: req.method,
        path: pathname,
        query: parsedUrl.search,
        body,
        ts: new Date().toISOString(),
      });

      if (tabla && (req.method === "POST" || req.method === "PUT") && body != null) {
        if (!Array.isArray(fixtures[tabla])) fixtures[tabla] = [];
        const onConflictCols = (parsedUrl.searchParams.get("on_conflict") || "")
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        const items = Array.isArray(body) ? body : [body];
        // GOZS-1495: `upsert(..., { ignoreDuplicates: true })` = ON CONFLICT DO NOTHING (no pisa la fila existente).
        const ignorarDuplicados = /resolution=ignore-duplicates/.test(String(req.headers.prefer || ""));
        const inserted = items.flatMap((item) => {
          const idx = fixtures[tabla].findIndex((existing) => {
            if (item.id && existing.id === item.id) return true;
            if (onConflictCols.length > 0) {
              return onConflictCols.every(
                (col) => existing[col] !== undefined && item[col] !== undefined && String(existing[col]) === String(item[col]),
              );
            }
            return false;
          });
          if (idx >= 0 && ignorarDuplicados) return [];
          const row = {
            id: item.id || (idx >= 0 ? fixtures[tabla][idx].id : undefined) || crypto.randomUUID(),
            created_at: item.created_at || (idx >= 0 ? fixtures[tabla][idx].created_at : undefined) || new Date().toISOString(),
            updated_at: item.updated_at || new Date().toISOString(),
            ...item,
          };
          if (idx >= 0) fixtures[tabla][idx] = { ...fixtures[tabla][idx], ...row };
          else fixtures[tabla].push(row);
          return [idx >= 0 ? fixtures[tabla][idx] : row];
        });
        return send(201, single ? inserted[0] : inserted);
      }

      if (tabla && req.method === "PATCH" && body && typeof body === "object" && Array.isArray(fixtures[tabla])) {
        const matches = applyPostgrestQuery(tabla, fixtures[tabla], parsedUrl.searchParams, activeUser, rangeHeader);
        const matchIds = new Set(matches.map((m) => m.id));
        const updated = [];
        fixtures[tabla] = fixtures[tabla].map((row) => {
          if (matchIds.has(row.id)) {
            const next = { ...row, ...body, updated_at: new Date().toISOString() };
            updated.push(next);
            return next;
          }
          return row;
        });
        return send(200, single ? updated[0] ?? {} : updated);
      }

      if (tabla && req.method === "DELETE" && Array.isArray(fixtures[tabla])) {
        const matches = applyPostgrestQuery(tabla, fixtures[tabla], parsedUrl.searchParams, activeUser, rangeHeader);
        const matchIds = new Set(matches.map((m) => m.id));
        fixtures[tabla] = fixtures[tabla].filter((row) => !matchIds.has(row.id));
        return send(200, matches);
      }
    }

    if (pathname.startsWith("/rest/v1/")) {
      return send(
        single ? 406 : 200,
        single ? { code: "PGRST116", details: "The result contains 0 rows", message: "no rows" } : [],
      );
    }

    return send(200, {});
  })
  .listen(PORT, () => console.log(`supabase-stub en :${PORT}`));
