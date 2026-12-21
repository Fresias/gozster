import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { getStorageUser, userScopedStorage } from "@/lib/user-storage";
import { idUsuarioValidado } from "@/lib/identidad-alumno";
import { registerScopedStore } from "@/lib/session-store-registry";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import {
  toRegistroSerieRow,
  toRegistroSeriePartialUpdateRow,
  type RegistroSerieRow,
  type RegistroSeriePartialUpdateRow,
} from "@/lib/athlete/registro-series-mapper";
import { crearBackoff } from "@/lib/sync-backoff";
import { reportarErrorAppDiferido as reportarErrorApp } from "@/lib/reportar-error-app-diferido";
import { acotarDuracionParaPersistir } from "@/lib/athlete/sesion-vigencia";
import {
  claveSerieLote,
  clasificarRespuestaLote,
  CODIGOS_RECHAZO_LOTE,
  RPC_REGISTRAR_ENTRENAMIENTO_LOTE,
  type LoteEntrenamiento,
} from "@/lib/athlete/registrar-entrenamiento-lote";
import type { AlumnoCuestionarioInicial, EstadoConversacion } from "@/types/database.types";

export interface OfflineSyncEvent {
  id: string;
  action: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface OfflineQueueState {
  isOnline: boolean;
  pendingEvents: OfflineSyncEvent[];
  /**
   * Aviso de fallo DEFINITIVO de sincronización (p. ej. 401 por sesión
   * vencida). Es la única excepción que la app del alumno muestra: un aviso
   * discreto y no bloqueante. Nunca exponemos el contador de la cola.
   */
  syncError: string | null;
  /** Efímero (no se persiste): hay una corrida de la cola en curso. */
  isFlushing: boolean;
  /** Efímero: series que viajan en la corrida actual (indicador "Enviando N series…"). */
  syncingSeriesCount: number;
  setOnlineStatus: (isOnline: boolean) => void;
  enqueueEvent: (event: Omit<OfflineSyncEvent, "createdAt">) => void;
  removeEvent: (id: string) => void;
  /** Quita varios eventos en un único `set()` (0 escrituras si ninguno existe). */
  removeEvents: (ids: string[]) => void;
  clearQueue: () => void;
  /**
   * Envía la cola a Supabase de forma silenciosa al recuperar la señal. Solo
   * quita los eventos confirmados por el servidor; ante un fallo (red/RLS) el
   * resto queda en cola para reintentar. El alumno nunca ve el proceso.
   */
  flushQueue: () => Promise<void>;
  setSyncError: (message: string) => void;
  clearSyncError: () => void;
}

export const SET_ACTIONS = ["WORKOUT_SET_COMPLETED", "WORKOUT_SET_UPDATED"];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DUMMY_ATHLETE_ID = "00000000-0000-4000-8000-000000000001";
const esAlumnoIdReal = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.trim() !== DUMMY_ATHLETE_ID;

export type SendResult = "ok" | "retry" | "rejected";

// Errores permanentes de Postgres: CHECK (23514), FK (23503) y RLS (42501).
// Reintentarlos no sirve y bloquearía la cola; los de red no traen código.
const PERMANENT_CODES = ["23514", "23503", "42501"];
const toResult = (error: { code?: string } | null): SendResult =>
  !error ? "ok" : PERMANENT_CODES.includes(error.code ?? "") ? "rejected" : "retry";

/** Acciones de entrenamiento que se agrupan por `sessionId` en un único envío. */
export const SESSION_COMPLETED_ACTION = "WORKOUT_SESSION_COMPLETED";
export const CAMBIO_DIA_ACTION = "CAMBIO_DIA_REGISTRADO";
export const HISTORIAL_SERIE_ACTION = "HISTORIAL_SERIE_UPDATED";
export const SESSION_ACTIONS = [...SET_ACTIONS, SESSION_COMPLETED_ACTION, CAMBIO_DIA_ACTION];

const ON_CONFLICT_SERIE = "sesion_id,ejercicio_id,numero_serie";
const FK_VIOLATION_CODE = "23503";
export const SERIE_RECHAZADA_MSG = "No pudimos guardar una serie. Avisá a tu coach.";
const OFFLINE_RECHAZO_FALLBACK_MSG = "No pudimos sincronizar un evento de la cola offline.";
export const OFFLINE_QUEUE_RECHAZO_CONTEXTO = "offline_queue_rechazo";
const MAX_ERROR_RECHAZO_LEN = 500;

type ErrorSupabaseMin = { code?: string; message?: string };
type SendOutcome =
  | { status: "ok" }
  | { status: "retry" }
  | { status: "rejected"; error?: ErrorSupabaseMin | null; motivo?: string; tabla?: string };

const toOutcome = (error: ErrorSupabaseMin | null, tabla: string): SendOutcome => {
  const status = toResult(error);
  return status === "rejected"
    ? { status: "rejected", error, motivo: "supabase_rejected", tabla }
    : { status };
};

function resumirErrorRechazo(error?: ErrorSupabaseMin | null, motivo?: string): string {
  const code = typeof error?.code === "string" ? error.code.trim() : "";
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  let detalle: string;
  if (code && message) {
    detalle = `[${code}] ${message}`;
  } else if (code) {
    detalle = `[${code}] Rechazo permanente en cola offline`;
  } else if (message) {
    detalle = message;
  } else if (motivo) {
    detalle = motivo;
  } else {
    detalle = "Rechazo permanente en cola offline";
  }
  return detalle.length > MAX_ERROR_RECHAZO_LEN
    ? `${detalle.slice(0, MAX_ERROR_RECHAZO_LEN - 1)}…`
    : detalle;
}

/**
 * Registra best-effort en `public.errores_app` cuando la cola descarta eventos por
 * rechazo permanente. Sin PII y absorbiendo cualquier error para no trabar `flushQueue()`.
 */
function reportarRechazoCola(params: {
  accion: string;
  tabla: string | null;
  eventosDescartados: number;
  mensajeHumano: string;
  error?: ErrorSupabaseMin | null;
  motivo: string;
}): void {
  const codigo =
    typeof params.error?.code === "string" && params.error.code.trim().length > 0
      ? params.error.code.trim()
      : null;
  try {
    void Promise.resolve(
      reportarErrorApp({
        contexto: OFFLINE_QUEUE_RECHAZO_CONTEXTO,
        mensajeHumano: params.mensajeHumano,
        error: resumirErrorRechazo(params.error, params.motivo),
        payloadResumen: {
          accion: params.accion,
          tabla: params.tabla,
          eventos_descartados: params.eventosDescartados,
          codigo_error: codigo,
          motivo: params.motivo,
        },
      }),
    ).catch(() => {});
  } catch {
    // Best-effort: nunca bloquea ni interrumpe la cola offline.
  }
}

function sessionIdDe(ev: OfflineSyncEvent): string | undefined {
  const p = ev.payload as { sessionId?: unknown; sesionId?: unknown } | undefined;
  const sid = p?.sessionId ?? p?.sesionId;
  return typeof sid === "string" && sid.length > 0 ? sid : undefined;
}

/** Ids de sesión con algún evento todavía en la cola (no se deben pisar ni podar). */
export function sesionesConPendientes(
  events: readonly OfflineSyncEvent[] | undefined,
): Set<string> {
  const ids = new Set<string>();
  for (const ev of events ?? []) {
    const sid = sessionIdDe(ev);
    if (sid) ids.add(sid);
  }
  return ids;
}

/**
 * GOZS-1651 (OPT-06): usuario de la sesión sin ir a Auth. El shell ya validó la identidad una vez
 * por carga (`obtenerIdentidadAlumno(..., { revalidar: true })`); acá se usa la del almacenamiento
 * o la publicada. La RLS sigue decidiendo: si el token es de otro usuario, la escritura da 42501.
 */
async function uidSinRed(supabase: Parameters<typeof idUsuarioValidado>[0]): Promise<string | null> {
  return getStorageUser() ?? (await idUsuarioValidado(supabase));
}

/** Identidad una sola vez por corrida de la cola, y solo si hace falta. */
function crearAuthPerezoso(): () => Promise<string | null> {
  let pendiente: Promise<string | null> | null = null;
  return () =>
    (pendiente ??= obtenerSupabase().then(
      (supabase) => (supabase ? uidSinRed(supabase) : null),
      () => null,
    ));
}

type SetPayload = {
  alumnoId?: string;
  diaId?: string;
  diaSugeridoId?: string | null;
  motivoCambioDia?: string | null;
  ejercicioId?: string;
  setNumber: number;
  pesoKg?: number;
  reps?: number;
  rpe?: number | null;
  setType?: string;
  painReported?: boolean;
  painNotes?: string | null;
  videoUrl?: string | null;
};

type FilaConEventos<Row> = { row: Row; ids: string[] };
type ResultadoGrupo = { removeIds: string[]; retry: boolean; rejected: boolean };

/**
 * Upsert en lote de filas de serie. Si el lote choca con un error permanente se
 * reintenta fila a fila para guardar las válidas y descartar solo las inválidas.
 */
async function upsertSeries<Row extends object>(
  filas: FilaConEventos<Row>[],
  accion: string,
): Promise<{ okIds: string[]; rechazadasIds: string[]; retry: boolean }> {
  const res = { okIds: [] as string[], rechazadasIds: [] as string[], retry: false };
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (filas.length === 0 || !supabase) return res;
  const lote = await supabase
    .from("registro_series")
    .upsert(filas.map((f) => f.row) as any, { onConflict: ON_CONFLICT_SERIE });
  const resultadoLote = toResult(lote.error);
  if (resultadoLote === "ok") {
    res.okIds = filas.flatMap((f) => f.ids);
    return res;
  }
  if (resultadoLote === "retry") {
    res.retry = true;
    return res;
  }
  if (filas.length === 1) {
    res.rechazadasIds = filas[0]!.ids;
    reportarRechazoCola({
      accion,
      tabla: "registro_series",
      eventosDescartados: filas[0]!.ids.length,
      mensajeHumano: SERIE_RECHAZADA_MSG,
      error: lote.error,
      motivo: "supabase_rejected",
    });
    return res;
  }
  for (const fila of filas) {
    let r: SendResult;
    let errorFila: ErrorSupabaseMin | null = null;
    try {
      const una = await supabase
        .from("registro_series")
        .upsert(fila.row as any, { onConflict: ON_CONFLICT_SERIE });
      errorFila = una.error;
      r = toResult(una.error);
    } catch {
      r = "retry";
    }
    if (r === "ok") res.okIds.push(...fila.ids);
    else if (r === "rejected") {
      res.rechazadasIds.push(...fila.ids);
      reportarRechazoCola({
        accion,
        tabla: "registro_series",
        eventosDescartados: fila.ids.length,
        mensajeHumano: SERIE_RECHAZADA_MSG,
        error: errorFila,
        motivo: "supabase_rejected",
      });
    } else res.retry = true;
  }
  return res;
}

/**
 * Envía todos los eventos de una sesión de entrenamiento en 1 RTT: la cabecera fusionada y las
 * series (con merge semántico de ediciones) van juntas a `registrar_entrenamiento_lote` (GOZS-1651).
 * Sin la función desplegada, 2 RTTs: upsert de `registro_sesiones` + upsert en lote de
 * `registro_series`. Idempotente: sesión por id y serie por (sesion_id, ejercicio_id, numero_serie).
 */
async function sendSessionGroup(
  sessionId: string,
  eventos: OfflineSyncEvent[],
  authUid: () => Promise<string | null>,
): Promise<ResultadoGrupo> {
  const out: ResultadoGrupo = { removeIds: [], retry: false, rejected: false };
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { ...out, retry: true };

  // Sin ejercicio no se puede atribuir la serie: reintentar no lo arregla.
  const validos: OfflineSyncEvent[] = [];
  const sinEjercicio: OfflineSyncEvent[] = [];
  for (const ev of eventos) {
    if (SET_ACTIONS.includes(ev.action) && !(ev.payload as SetPayload).ejercicioId) {
      out.removeIds.push(ev.id);
      sinEjercicio.push(ev);
      out.rejected = true;
    } else {
      validos.push(ev);
    }
  }
  if (sinEjercicio.length > 0) {
    reportarRechazoCola({
      accion: sinEjercicio[0]!.action,
      tabla: "registro_series",
      eventosDescartados: sinEjercicio.length,
      mensajeHumano: SERIE_RECHAZADA_MSG,
      motivo: "missing_ejercicio_id",
    });
  }
  if (validos.length === 0) return out;
  // Eventos legados CAMBIO_DIA_REGISTRADO aislados (sin series ni sesión finalizada):
  // descartarlos sin crear una fila vacía en registro_sesiones.
  if (validos.every((ev) => ev.action === CAMBIO_DIA_ACTION)) {
    out.removeIds.push(...validos.map((ev) => ev.id));
    return out;
  }

  // La serie es del alumno del evento; si no viene, del usuario autenticado (RLS exige
  // lo mismo). Sin ninguno se conserva en cola: es dato del alumno, no se descarta.
  const alumnoDe = (ev: OfflineSyncEvent) => {
    const a = (ev.payload as { alumnoId?: unknown }).alumnoId;
    return esAlumnoIdReal(a) ? a.trim() : undefined;
  };
  const alumnoId =
    alumnoDe(validos[0]!) ?? (await authUid()) ?? validos.map(alumnoDe).find(Boolean);
  if (!alumnoId) return { ...out, retry: true };

  // Cabecera fusionada en orden cronológico, sin enviar `undefined`.
  const sesionRow: Record<string, unknown> = { id: sessionId, alumno_id: alumnoId };
  const asignar = (col: string, valor: unknown) => {
    if (valor !== undefined) sesionRow[col] = valor;
  };
  const full = new Map<string, FilaConEventos<RegistroSerieRow>>();
  const partial = new Map<string, FilaConEventos<RegistroSeriePartialUpdateRow>>();
  const cabeceraIds: string[] = [];

  for (const ev of validos) {
    const p = ev.payload as Record<string, unknown>;
    if (ev.action === CAMBIO_DIA_ACTION) {
      asignar("dia_id", p.diaElegidoId);
      asignar("dia_sugerido_id", p.diaSugeridoId);
      asignar("motivo_cambio_dia", p.motivoCambioDia);
      cabeceraIds.push(ev.id);
      continue;
    }
    if (ev.action === SESSION_COMPLETED_ACTION) {
      asignar("dia_id", p.diaId);
      asignar("dia_sugerido_id", p.diaSugeridoId);
      asignar("motivo_cambio_dia", p.motivoCambioDia);
      // GOZS-1065: eventos encolados antes del tope pueden traer miles de minutos y el CHECK
      // [0, 480] rechazaría el lote entero (series incluidas): se acota igual que en el sync directo.
      if (p.duracionMinutos !== undefined) {
        asignar("duracion_minutos", acotarDuracionParaPersistir(p.duracionMinutos as number | null));
      }
      asignar("estado", p.estado);
      asignar("finalizada_at", p.finalizadaAt);
      // GH #808: cierre automático por 3 h de inactividad (push al coach con leyenda).
      if (p.cierreAutomatico === true) asignar("cierre_automatico", true);
      cabeceraIds.push(ev.id);
      continue;
    }
    const s = p as unknown as SetPayload;
    asignar("dia_id", s.diaId);
    asignar("dia_sugerido_id", s.diaSugeridoId);
    asignar("motivo_cambio_dia", s.motivoCambioDia);
    const clave = `${s.ejercicioId}:${s.setNumber}`;
    if (ev.action === "WORKOUT_SET_COMPLETED") {
      const previos = [...(full.get(clave)?.ids ?? []), ...(partial.get(clave)?.ids ?? [])];
      partial.delete(clave);
      full.set(clave, {
        row: toRegistroSerieRow({
          sesionId: sessionId,
          ejercicioId: s.ejercicioId!,
          numeroSerie: s.setNumber,
          pesoKg: s.pesoKg,
          reps: s.reps,
          rpe: s.rpe,
          setType: s.setType,
          painReported: s.painReported,
          painNotes: s.painNotes,
          videoUrl: s.videoUrl,
        }),
        ids: [...previos, ev.id],
      });
      continue;
    }
    // WORKOUT_SET_UPDATED: peso/reps nuevos, preservando rpe/tipo/dolor/video del registro.
    const registrada = full.get(clave);
    if (registrada) {
      if (s.pesoKg !== undefined) registrada.row.peso_kg = s.pesoKg;
      if (s.reps !== undefined) registrada.row.reps_hechas = s.reps;
      registrada.ids.push(ev.id);
      continue;
    }
    const previa = partial.get(clave);
    partial.set(clave, {
      row: toRegistroSeriePartialUpdateRow({
        sesionId: sessionId,
        ejercicioId: s.ejercicioId!,
        numeroSerie: s.setNumber,
        pesoKg: s.pesoKg ?? previa?.row.peso_kg,
        reps: s.reps ?? previa?.row.reps_hechas,
      }),
      ids: [...(previa?.ids ?? []), ev.id],
    });
  }

  // GH #775: sin finalización en el lote la sesión sigue EN_CURSO (no depende del DEFAULT
  // de la base). ON CONFLICT DO NOTHING: series tardías no reabren una sesión ya COMPLETADA.
  const finaliza = validos.some((ev) => ev.action === SESSION_COMPLETED_ACTION);
  if (!finaliza) sesionRow.estado = "EN_CURSO";
  const accionGrupo = finaliza ? SESSION_COMPLETED_ACTION : validos[0]!.action;
  const rechazarGrupo = (error: ErrorSupabaseMin | null, tabla: string): ResultadoGrupo => {
    out.removeIds.push(...validos.map((ev) => ev.id));
    out.rejected = true;
    reportarRechazoCola({
      accion: accionGrupo,
      tabla,
      eventosDescartados: validos.length,
      mensajeHumano: SERIE_RECHAZADA_MSG,
      error,
      motivo: "supabase_rejected",
    });
    return out;
  };

  // GOZS-1651 (OPT-06): cabecera y series en una sola escritura. Mismas reglas que los dos upsert
  // de abajo, que quedan como respaldo mientras la base no tenga la función.
  if (typeof supabase.rpc === "function") {
    const filasFull = [...full.values()];
    const filasParciales = [...partial.values()];
    const p_lote: LoteEntrenamiento = {
      sesion: sesionRow as LoteEntrenamiento["sesion"],
      series: filasFull.map((f) => f.row),
      series_parciales: filasParciales.map((f) => f.row),
    };
    const res = await supabase.rpc(RPC_REGISTRAR_ENTRENAMIENTO_LOTE, { p_lote: p_lote as any });
    const r = clasificarRespuestaLote(res);
    if (r.tipo === "error") {
      const code = r.error.code ?? "";
      if (!CODIGOS_RECHAZO_LOTE.has(code)) return { ...out, retry: true };
      return rechazarGrupo(r.error, RPC_REGISTRAR_ENTRENAMIENTO_LOTE);
    }
    if (r.tipo === "ok") {
      const codigos = new Map(
        r.respuesta.rechazadas.map((x) => [claveSerieLote(x.ejercicio_id, x.numero_serie, x.parcial), x.codigo]),
      );
      out.removeIds.push(...cabeceraIds);
      const grupos = [
        { filas: filasFull, parcial: false, accion: "WORKOUT_SET_COMPLETED" },
        { filas: filasParciales, parcial: true, accion: "WORKOUT_SET_UPDATED" },
      ];
      for (const { filas, parcial, accion } of grupos) {
        for (const fila of filas) {
          out.removeIds.push(...fila.ids);
          const codigo = codigos.get(claveSerieLote(fila.row.ejercicio_id, fila.row.numero_serie, parcial));
          if (codigo === undefined) continue;
          out.rejected = true;
          reportarRechazoCola({
            accion,
            tabla: "registro_series",
            eventosDescartados: fila.ids.length,
            mensajeHumano: SERIE_RECHAZADA_MSG,
            error: { code: codigo },
            motivo: "supabase_rejected",
          });
        }
      }
      return out;
    }
    // "no_desplegada": sigue por el camino de dos upsert.
  }

  const opcionesUpsert = finaliza ? { onConflict: "id" } : { onConflict: "id", ignoreDuplicates: true };
  let sesion = await supabase.from("registro_sesiones").upsert(sesionRow as any, opcionesUpsert);
  // Edición in-place de la rutina (GOZS-1061): si el coach borró el día mientras el alumno entrenaba,
  // dia_id apunta a una fila inexistente (FK 23503). La base ya pone esos FKs en NULL al borrar un
  // día (ON DELETE SET NULL): se reintenta igual, sin día, para no descartar las series del lote.
  if (
    sesion.error?.code === FK_VIOLATION_CODE &&
    (sesionRow.dia_id != null || sesionRow.dia_sugerido_id != null)
  ) {
    sesionRow.dia_id = null;
    sesionRow.dia_sugerido_id = null;
    sesion = await supabase.from("registro_sesiones").upsert(sesionRow as any, opcionesUpsert);
  }
  const resultadoSesion = toResult(sesion.error);
  if (resultadoSesion === "retry") return { ...out, retry: true };
  if (resultadoSesion === "rejected") return rechazarGrupo(sesion.error, "registro_sesiones");
  out.removeIds.push(...cabeceraIds);

  const lotes: { filas: FilaConEventos<object>[]; accion: string }[] = [
    { filas: [...full.values()], accion: "WORKOUT_SET_COMPLETED" },
    { filas: [...partial.values()], accion: "WORKOUT_SET_UPDATED" },
  ];
  for (const { filas, accion } of lotes) {
    const r = await upsertSeries(filas, accion);
    out.removeIds.push(...r.okIds, ...r.rechazadasIds);
    if (r.rechazadasIds.length > 0) out.rejected = true;
    if (r.retry) {
      out.retry = true;
      break;
    }
  }
  return out;
}

const SERIE_SINTETICA_REGEX =
  /^ser-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(.+)-(\d+)$/i;

/** Clave compuesta de una serie con id sintético local `ser-<sesion>-<ejercicio>-<n>`. */
export function claveSerieSintetica(
  serieId: string,
): { sesionId: string; ejercicioId: string; numeroSerie: number } | null {
  const m = SERIE_SINTETICA_REGEX.exec(serieId);
  if (!m || !UUID_REGEX.test(m[2]!)) return null;
  return { sesionId: m[1]!, ejercicioId: m[2]!, numeroSerie: Number(m[3]) };
}

async function enviarEdicionSerieHistorialConDetalle(
  p: Record<string, unknown>,
): Promise<SendOutcome> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const serieId = p.serieId;
  if (typeof serieId !== "string") {
    return { status: "rejected", motivo: "invalid_payload", tabla: "registro_series" };
  }
  const cambios = {
    peso_kg: p.pesoKg,
    reps_hechas: p.repsHechas,
    updated_at: new Date().toISOString(),
  } as any;
  if (UUID_REGEX.test(serieId)) {
    const { error } = await supabase.from("registro_series").update(cambios).eq("id", serieId);
    return toOutcome(error, "registro_series");
  }
  const clave = claveSerieSintetica(serieId);
  if (!clave) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "registro_series" };
  }
  const { error } = await supabase
    .from("registro_series")
    .update(cambios)
    .eq("sesion_id", clave.sesionId)
    .eq("ejercicio_id", clave.ejercicioId)
    .eq("numero_serie", clave.numeroSerie);
  return toOutcome(error, "registro_series");
}

/**
 * Envía la edición de una serie del historial. Soporta id real (UUID) y el id
 * sintético local (`ser-...`) resolviendo la fila por su clave compuesta.
 */
export async function enviarEdicionSerieHistorial(p: Record<string, unknown>): Promise<SendResult> {
  return (await enviarEdicionSerieHistorialConDetalle(p)).status;
}

async function sendChatEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const p = ev.payload as {
    alumno_id?: string;
    conversacion_id?: string;
    remitente_id?: string;
    contenido?: string;
    requiere_lectura_inicio?: boolean;
  };
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const contenido = typeof p.contenido === "string" ? p.contenido.trim() : "";
  if (!contenido) return { status: "rejected", motivo: "invalid_payload", tabla: "mensajes" };

  const authUserId = await uidSinRed(supabase);
  const remitenteId =
    authUserId && UUID_REGEX.test(authUserId)
      ? authUserId
      : p.remitente_id && UUID_REGEX.test(p.remitente_id)
        ? p.remitente_id
        : null;
  if (!remitenteId) return { status: "retry" };

  let convId = p.conversacion_id && UUID_REGEX.test(p.conversacion_id) ? p.conversacion_id : null;
  if (!convId && p.alumno_id && UUID_REGEX.test(p.alumno_id)) {
    const { data, error } = await supabase.rpc("obtener_o_crear_conversacion", {
      p_alumno_id: p.alumno_id,
    });
    if (error) return toOutcome(error, "obtener_o_crear_conversacion");
    if (typeof data === "string" && UUID_REGEX.test(data)) {
      convId = data;
    }
  }
  if (!convId) return { status: "rejected", motivo: "invalid_payload", tabla: "mensajes" };

  const res = await supabase.from("mensajes").insert({
    conversacion_id: convId,
    remitente_id: remitenteId,
    contenido,
    leido: false,
    requiere_lectura_inicio: Boolean(p.requiere_lectura_inicio),
  });
  return toOutcome(res.error, "mensajes");
}

async function sendFeedbackClaseEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const p = ev.payload as {
    reservaId?: string;
    sensacion?: 1 | 2 | 3 | 4;
  };
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  if (!p.reservaId || !UUID_REGEX.test(p.reservaId) || !p.sensacion) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "feedback_clase" };
  }
  const res = await supabase
    .from("feedback_clase")
    .upsert(
      { reserva_id: p.reservaId, sensacion: p.sensacion },
      { onConflict: "reserva_id" },
    );
  return toOutcome(res.error, "feedback_clase");
}

/** GOZS-1705: sparring de Boxeo guardado sin señal. Upsert por reserva: reenviarlo no duplica. */
async function sendSparringBoxEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const p = ev.payload as {
    reservaId?: unknown;
    alumnoId?: unknown;
    fecha?: unknown;
    rounds?: unknown;
    sensacion?: unknown;
  };
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const sensacionValida = p.sensacion === 1 || p.sensacion === 2 || p.sensacion === 3 || p.sensacion === 4 || p.sensacion === 5;
  if (
    typeof p.reservaId !== "string" || !UUID_REGEX.test(p.reservaId) ||
    typeof p.alumnoId !== "string" || !UUID_REGEX.test(p.alumnoId) ||
    typeof p.fecha !== "string" || !Number.isInteger(p.rounds) || !sensacionValida
  ) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "sparring_box" };
  }
  const res = await supabase.from("sparring_box").upsert(
    {
      reserva_id: p.reservaId,
      alumno_id: p.alumnoId,
      fecha: p.fecha,
      rounds: p.rounds as number,
      sensacion: p.sensacion as number,
    },
    { onConflict: "reserva_id" },
  );
  return toOutcome(res.error, "sparring_box");
}

async function sendLogroRachaEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const p = ev.payload as {
    alumnoId?: string;
    numeroCiclo?: number;
    tipo?: string;
  };
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const numeroCiclo = Number(p.numeroCiclo);
  if (!Number.isInteger(numeroCiclo) || numeroCiclo < 1) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "logros_racha" };
  }
  const authUserId = await uidSinRed(supabase);
  const alumnoId =
    esAlumnoIdReal(p.alumnoId) && UUID_REGEX.test(p.alumnoId)
      ? p.alumnoId
      : esAlumnoIdReal(authUserId) && UUID_REGEX.test(authUserId)
        ? authUserId
        : null;
  if (!alumnoId) return { status: "retry" };
  const res = await (supabase as any).from("logros_racha").upsert(
    {
      alumno_id: alumnoId,
      numero_ciclo: numeroCiclo,
      tipo: p.tipo === "diamante" ? "diamante" : "diamante",
    },
    { onConflict: "alumno_id,numero_ciclo,tipo", ignoreDuplicates: true },
  );
  // Si el backend aún no desplegó logros_racha (42P01 / PGRST205), no bloqueamos la cola.
  if (res.error && (res.error.code === "42P01" || res.error.code === "PGRST205")) {
    return { status: "retry" };
  }
  return toOutcome(res.error, "logros_racha");
}

const esUuidTxt = (v: unknown): v is string => typeof v === "string" && UUID_REGEX.test(v);

async function sendCuestionarioInicialEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const p = ev.payload as Partial<AlumnoCuestionarioInicial>;
  if (!esAlumnoIdReal(p.alumno_id) || !esUuidTxt(p.alumno_id)) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "alumno_cuestionario_inicial" };
  }
  // ADR-007 T07: el armado de la fila (solo para este evento del alumno) baja recién acá.
  const { filaCuestionarioInicial } = await import("@/lib/cuestionario-inicial");
  // GOZS-1495: se escribe una sola vez; un reenvío tras un envío ya confirmado no pisa nada (DO NOTHING).
  const res = await supabase
    .from("alumno_cuestionario_inicial")
    .upsert(filaCuestionarioInicial({ ...p, alumno_id: p.alumno_id }), { onConflict: "alumno_id", ignoreDuplicates: true });
  return toOutcome(res.error, "alumno_cuestionario_inicial");
}

async function sendTransferirConversacionEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const p = ev.payload as { conversacion_id?: unknown; nuevo_responsable_id?: unknown; motivo?: unknown };
  if (!esUuidTxt(p.conversacion_id) || !esUuidTxt(p.nuevo_responsable_id)) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "transferir_conversacion_gozs" };
  }
  const res = await supabase.rpc("transferir_conversacion_gozs", {
    p_conversacion_id: p.conversacion_id,
    p_nuevo_responsable_id: p.nuevo_responsable_id,
    p_motivo: typeof p.motivo === "string" && p.motivo ? p.motivo : null,
  });
  return toOutcome(res.error, "transferir_conversacion_gozs");
}

async function sendCambiarEstadoConversacionEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const p = ev.payload as { conversacion_id?: unknown; estado?: EstadoConversacion };
  if (!esUuidTxt(p.conversacion_id) || typeof p.estado !== "string" || !p.estado) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "conversaciones" };
  }
  const res = await supabase
    .from("conversaciones")
    .update({ estado: p.estado, updated_at: new Date().toISOString() })
    .eq("id", p.conversacion_id);
  return toOutcome(res.error, "conversaciones");
}

async function sendUpdateNivelVistaEvent(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const p = ev.payload as { alumnoId?: unknown; nivel?: unknown };
  if (!esAlumnoIdReal(p.alumnoId) || !esUuidTxt(p.alumnoId) || (p.nivel !== "SIMPLE" && p.nivel !== "TECNICA")) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "perfiles" };
  }
  const res = await supabase
    .from("perfiles")
    .update({ nivel_vista_alumno: p.nivel })
    .eq("id", p.alumnoId);
  return toOutcome(res.error, "perfiles");
}

/** Acciones secundarias con destino real en Supabase (GOZS-885). */
const SENDERS: Record<string, (ev: OfflineSyncEvent) => Promise<SendOutcome>> = {
  ENVIAR_MENSAJE_CHAT: sendChatEvent,
  FEEDBACK_CLASE: sendFeedbackClaseEvent,
  SPARRING_BOX: sendSparringBoxEvent,
  REGISTRAR_LOGRO_RACHA: sendLogroRachaEvent,
  UPSERT_CUESTIONARIO_INICIAL: sendCuestionarioInicialEvent,
  TRANSFERIR_CONVERSACION_GOZS: sendTransferirConversacionEvent,
  CAMBIAR_ESTADO_CONVERSACION: sendCambiarEstadoConversacionEvent,
  UPDATE_ALUMNO_NIVEL_VISTA: sendUpdateNivelVistaEvent,
};

const RECHAZO_MSG: Record<string, string | null> = {
  FEEDBACK_CLASE: "No pudimos guardar tu devolución de la clase.",
  SPARRING_BOX: "No pudimos guardar tu sparring.",
  REGISTRAR_LOGRO_RACHA: null,
  UPSERT_CUESTIONARIO_INICIAL: "No pudimos guardar tu cuestionario inicial.",
  TRANSFERIR_CONVERSACION_GOZS: "No pudimos transferir la conversación.",
  CAMBIAR_ESTADO_CONVERSACION: "No pudimos actualizar el estado de la conversación.",
  UPDATE_ALUMNO_NIVEL_VISTA: "No pudimos guardar el nivel de vista del alumno.",
};

export const SYNC_REINTENTOS_AGOTADOS_MSG =
  "No pudimos sincronizar tus datos. Quedan guardados en este teléfono y lo volvemos a intentar.";

export const haySenal = () =>
  useOfflineQueueStore.getState().isOnline &&
  (typeof navigator === "undefined" || navigator.onLine !== false);

// Fallo transitorio (red, PGRST202…): se reintenta con backoff sin descartar nada.
// Sin señal no se gastan reintentos: el ciclo vuelve a empezar al reconectar.
const backoffCola = crearBackoff(
  () => {
    if (haySenal()) void useOfflineQueueStore.getState().flushQueue();
    else backoffCola.reset();
  },
  () => useOfflineQueueStore.setState({ syncError: SYNC_REINTENTOS_AGOTADOS_MSG }),
);

let flushProgramadoTimer: ReturnType<typeof setTimeout> | null = null;

/** Cancela el flush diferido pendiente (p. ej. al finalizar sesión, perder señal o limpiar cola). */
export function cancelarFlushProgramado(): void {
  if (flushProgramadoTimer !== null) {
    clearTimeout(flushProgramadoTimer);
    flushProgramadoTimer = null;
  }
}

/**
 * Programa un flush breve de la cola cuando hay señal. Coalesce ráfagas síncronas
 * (p. ej. vueltas de Superserie) en un único envío y evita que las series
 * queden retenidas localmente si el alumno cierra la app sin tocar «Terminar sesión».
 */
export function programarFlushColaSiOnline(delayMs = 50): void {
  if (!haySenal()) return;
  cancelarFlushProgramado();
  flushProgramadoTimer = setTimeout(() => {
    flushProgramadoTimer = null;
    if (haySenal() && useOfflineQueueStore.getState().pendingEvents.length > 0) {
      void useOfflineQueueStore.getState().flushQueue();
    }
  }, delayMs);
}

/** Corta el reintento pendiente y el contador (cambio de usuario / logout). */
export const resetBackoffCola = () => {
  cancelarFlushProgramado();
  backoffCola.reset();
};

// Una sola corrida de flushQueue a la vez: evita envíos duplicados y carreras con el backoff.
let activeFlushPromise: Promise<void> | null = null;

async function flushUnaVez(): Promise<void> {
  const { getState: get, setState: set } = useOfflineQueueStore;
  const snapshot = get().pendingEvents;
  set({
    syncError: null,
    isFlushing: true,
    syncingSeriesCount: snapshot.filter((ev) => SET_ACTIONS.includes(ev.action)).length,
  });
  try {
    await recorrerCola(snapshot);
  } finally {
    set({ isFlushing: false, syncingSeriesCount: 0 });
  }
}

async function recorrerCola(snapshot: OfflineSyncEvent[]): Promise<void> {
  const { getState: get, setState: set } = useOfflineQueueStore;
  const authUid = crearAuthPerezoso();
  const atendidos = new Set<string>();
  for (const ev of snapshot) {
    if (atendidos.has(ev.id)) continue;
    atendidos.add(ev.id);

    // Entrenamiento: los eventos de una sesión viajan juntos (1 RTT, 1 removeEvents).
    if (SESSION_ACTIONS.includes(ev.action)) {
      const sid = sessionIdDe(ev);
      if (!sid) {
        // Sin sesión no se puede atribuir: reintentar no lo arregla.
        if (SET_ACTIONS.includes(ev.action)) set({ syncError: SERIE_RECHAZADA_MSG });
        reportarRechazoCola({
          accion: ev.action,
          tabla: "registro_sesiones",
          eventosDescartados: 1,
          mensajeHumano: SERIE_RECHAZADA_MSG,
          motivo: "missing_session_id",
        });
        get().removeEvent(ev.id);
        continue;
      }
      const grupo = snapshot.filter(
        (e) => SESSION_ACTIONS.includes(e.action) && sessionIdDe(e) === sid,
      );
      for (const e of grupo) atendidos.add(e.id);
      let r: ResultadoGrupo;
      try {
        r = await sendSessionGroup(sid, grupo, authUid);
      } catch {
        r = { removeIds: [], retry: true, rejected: false };
      }
      get().removeEvents(r.removeIds);
      if (r.rejected) set({ syncError: SERIE_RECHAZADA_MSG });
      if (r.retry) {
        backoffCola.programar();
        return;
      }
      continue;
    }

    // Ediciones del historial: se compactan por serie y viaja solo la última.
    if (ev.action === HISTORIAL_SERIE_ACTION) {
      const serieId = (ev.payload as { serieId?: unknown }).serieId;
      const grupo = snapshot.filter(
        (e) =>
          e.action === HISTORIAL_SERIE_ACTION &&
          (e.payload as { serieId?: unknown }).serieId === serieId,
      );
      for (const e of grupo) atendidos.add(e.id);
      let outcome: SendOutcome;
      try {
        outcome = await enviarEdicionSerieHistorialConDetalle(grupo[grupo.length - 1]!.payload);
      } catch {
        outcome = { status: "retry" };
      }
      if (outcome.status === "retry") {
        backoffCola.programar();
        return;
      }
      if (outcome.status === "rejected") {
        set({ syncError: SERIE_RECHAZADA_MSG });
        reportarRechazoCola({
          accion: HISTORIAL_SERIE_ACTION,
          tabla: outcome.tabla ?? "registro_series",
          eventosDescartados: grupo.length,
          mensajeHumano: SERIE_RECHAZADA_MSG,
          error: outcome.error,
          motivo: outcome.motivo ?? "supabase_rejected",
        });
      }
      get().removeEvents(grupo.map((e) => e.id));
      continue;
    }

    // Acción sin destino en el servidor (desconocida o solo local): no bloquea la cola.
    const sender = SENDERS[ev.action];
    let outcome: SendOutcome = { status: "ok" };
    if (sender) {
      try {
        outcome = await sender(ev);
      } catch {
        outcome = { status: "retry" };
      }
    }
    // Orden preservado: ante un fallo transitorio se corta y se reintenta con backoff.
    if (outcome.status === "retry") {
      backoffCola.programar();
      return;
    }
    // Rechazo permanente: se descarta ese evento para no bloquear la cola.
    if (outcome.status === "rejected") {
      const msg = ev.action in RECHAZO_MSG ? RECHAZO_MSG[ev.action] : SERIE_RECHAZADA_MSG;
      if (msg) set({ syncError: msg });
      reportarRechazoCola({
        accion: ev.action,
        tabla: outcome.tabla ?? null,
        eventosDescartados: 1,
        mensajeHumano: msg ?? OFFLINE_RECHAZO_FALLBACK_MSG,
        error: outcome.error,
        motivo: outcome.motivo ?? "supabase_rejected",
      });
    }
    get().removeEvent(ev.id);
  }
  backoffCola.reset();
}

const memoryFallback: Record<string, string> = {};

export const safeStorage: StateStorage = {
  getItem: (name: string): string | null => {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(name);
    }
    return memoryFallback[name] ?? null;
  },
  setItem: (name: string, value: string): void => {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(name, value);
      return;
    }
    memoryFallback[name] = value;
  },
  removeItem: (name: string): void => {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(name);
      return;
    }
    delete memoryFallback[name];
  },
};

export const useOfflineQueueStore = create<OfflineQueueState>()(
  persist(
    (set, get) => ({
      isOnline: true,
      pendingEvents: [],
      syncError: null,
      isFlushing: false,
      syncingSeriesCount: 0,
      setOnlineStatus: (isOnline) => {
        if (!isOnline) {
          cancelarFlushProgramado();
          backoffCola.reset();
        }
        set({ isOnline });
      },
      enqueueEvent: (event) =>
        set((state) => ({
          pendingEvents: [
            ...state.pendingEvents,
            { ...event, createdAt: new Date().toISOString() },
          ],
        })),
      removeEvent: (id) =>
        set((state) => ({
          pendingEvents: state.pendingEvents.filter((item) => item.id !== id),
        })),
      removeEvents: (ids) => {
        if (ids.length === 0) return;
        const quitar = new Set(ids);
        const actuales = get().pendingEvents;
        if (!actuales.some((ev) => quitar.has(ev.id))) return;
        set({ pendingEvents: actuales.filter((ev) => !quitar.has(ev.id)) });
      },
      clearQueue: () => {
        cancelarFlushProgramado();
        backoffCola.reset();
        set({ pendingEvents: [] });
      },
      flushQueue: async () => {
        cancelarFlushProgramado();
        // Sin cliente Supabase no hay servidor que confirme: nada se descarta.
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (!supabase) return;
        while (activeFlushPromise) await activeFlushPromise;
        activeFlushPromise = flushUnaVez().finally(() => {
          activeFlushPromise = null;
        });
        await activeFlushPromise;
      },
      setSyncError: (message) => set({ syncError: message }),
      clearSyncError: () => set({ syncError: null }),
    }),
    {
      name: "gozster-offline-queue",
      storage: createJSONStorage(() => userScopedStorage),
      // Nunca persistimos el aviso de error: es efímero y no bloqueante.
      partialize: (state) => ({
        isOnline: state.isOnline,
        pendingEvents: state.pendingEvents,
      }),
    },
  ),
);

registerScopedStore({
  id: "offline-queue",
  reset: () => {
    resetBackoffCola();
    useOfflineQueueStore.setState(useOfflineQueueStore.getInitialState(), true);
  },
  rehydrate: () => useOfflineQueueStore.persist.rehydrate(),
  onAfterRehydrateOnline: (isOnline) => {
    useOfflineQueueStore.getState().setOnlineStatus(isOnline);
  },
});
