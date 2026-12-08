// Helpers del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import type { MolestiaSesion } from "@/lib/athlete/molestias";
import { esUuid } from "@/lib/athlete/uuid";
import type { ConsentimientoDatosPendiente } from "@/lib/legal/consentimiento-datos";
import { supabase } from "@/lib/supabase/client";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { crearBackoff } from "@/lib/sync-backoff";
import type { HistoricalLoadEntry } from "@/types/historial";
import { useAthleteStore } from "../use-athlete-store";
import { CAMBIO_DIA_ACTION, sesionesConPendientes, SESSION_COMPLETED_ACTION, SET_ACTIONS, useOfflineQueueStore } from "../use-offline-queue";
import type { AthleteStoreState } from "./types";

export const PERMANENT_MOLESTIA_CODES = new Set(["42501", "23514"]);
export const MISSING_SCHEMA_MOLESTIA_CODES = new Set(["PGRST202", "42883", "42P01"]);
export const MOLESTIA_ENVIO_ERROR_MSG =
  "No pudimos avisarle a tu coach. Si la molestia es fuerte, escribile por el chat.";

export type ResultadoEnvioMolestia =
  | { estado: "enviada" }
  | { estado: "error"; registrarError: boolean }
  | { estado: "pendiente"; missingSchema: boolean; registrarError: boolean };

export async function registrarErrorMolestiaApp(
  molestia: MolestiaSesion,
  studentId: string | null,
  code: string,
  errorMessage: string | undefined,
): Promise<boolean> {
  if (!supabase) return false;
  try {
    const authUser = (await obtenerIdentidadAlumno(supabase)).userId;
    const usuarioId = authUser || (esUuid(studentId) ? studentId : null);
    if (!usuarioId) return false;
    await supabase.from("errores_app").insert({
      usuario_id: usuarioId,
      contexto: "molestia",
      mensaje_humano: "No se pudo guardar el reporte de molestia.",
      detalle_tecnico: `${code}: ${errorMessage ?? ""}`.slice(0, 500),
      payload_resumen: {
        id: molestia.id,
        sesion_id: molestia.sesionId,
        zona: molestia.zona,
        eva: molestia.eva,
        code,
      },
    });
    return true;
  } catch {
    // Silencioso si el registro en errores_app falla
    return false;
  }
}

export function fusionarPendientesFueraDeSesion(
  fueraActual: MolestiaSesion[],
  molestiasSesion: MolestiaSesion[] | undefined,
): MolestiaSesion[] {
  const pendientes = (molestiasSesion ?? []).filter((m) => m.envio === "pendiente");
  if (pendientes.length === 0) return fueraActual;
  const ids = new Set(fueraActual.map((m) => m.id));
  const nuevas = pendientes.filter((m) => !ids.has(m.id));
  return nuevas.length > 0 ? [...fueraActual, ...nuevas] : fueraActual;
}

export async function enviarMolestiaRpc(
  molestia: MolestiaSesion,
  diaId: string | null,
  studentId: string | null,
  yaRegistradoError: boolean,
): Promise<ResultadoEnvioMolestia> {
  if (!supabase) {
    return { estado: "pendiente", missingSchema: false, registrarError: false };
  }

  try {
    const { error } = await (supabase as any).rpc("registrar_molestia", {
      p_id: molestia.id,
      p_sesion_id: molestia.sesionId,
      p_ejercicio_id: molestia.ejercicioId,
      p_zona: molestia.zona,
      p_eva: molestia.eva,
      p_dia_id: esUuid(diaId) ? diaId : null,
      p_ejercicio_en_rutina_id: esUuid(molestia.ejercicioEnRutinaId)
        ? molestia.ejercicioEnRutinaId
        : null,
      p_numero_serie: molestia.numeroSerie,
      p_momento: molestia.momento,
      p_sintomas: molestia.sintomas,
      p_notas: molestia.notas,
    });

    if (!error) return { estado: "enviada" };

    const code = typeof error.code === "string" ? error.code : "";
    if (PERMANENT_MOLESTIA_CODES.has(code)) {
      let registrado = yaRegistradoError;
      if (!yaRegistradoError) {
        registrado = await registrarErrorMolestiaApp(
          molestia,
          studentId,
          code,
          error.message,
        );
      }
      return { estado: "error", registrarError: registrado };
    }

    if (MISSING_SCHEMA_MOLESTIA_CODES.has(code)) {
      let registrado = yaRegistradoError;
      if (!yaRegistradoError) {
        registrado = await registrarErrorMolestiaApp(
          molestia,
          studentId,
          code,
          error.message,
        );
      }
      return {
        estado: "pendiente",
        missingSchema: true,
        registrarError: registrado,
      };
    }

    return { estado: "pendiente", missingSchema: false, registrarError: false };
  } catch {
    return { estado: "pendiente", missingSchema: false, registrarError: false };
  }
}

// Mensajes de error de carga (G12): en español, sin SQL ni códigos internos.
export const MSG_ERROR_PROGRESO = "No pudimos cargar tu progreso. Revisá tu conexión e intentá de nuevo.";
export const MSG_ERROR_HISTORIAL = "No pudimos cargar tu historial. Revisá tu conexión e intentá de nuevo.";

export const SYNC_SESION_TIMEOUT_MS = 6_000;
// Eventos de la sesión que el upsert de finalizar entrenamiento deja confirmados.
export const SNAPSHOT_SESION_ACTIONS = [...SET_ACTIONS, SESSION_COMPLETED_ACTION, CAMBIO_DIA_ACTION];
// Sesiones persistidas en localStorage (en RAM se conservan hasta 100).
export const MAX_HISTORIAL_PERSISTIDO = 20;
// Revalidación del plan al volver a InicioMisDias: 30.000 ms (30 s), opt-in vía cargarPlanAlumno({ cooldownMs }).
export const PLAN_REVALIDATE_COOLDOWN_MS = 30_000;

/**
 * Sesiones que todavía suben (eventos en cola o en vuelo). Guard defensivo: puede
 * correr durante la rehidratación, antes de que la cola esté inicializada.
 */
export function sesionesProtegidas(syncingSessionId: string | null | undefined): Set<string> {
  const ids = sesionesConPendientes(useOfflineQueueStore?.getState?.()?.pendingEvents ?? []);
  if (syncingSessionId) ids.add(syncingSessionId);
  return ids;
}

/** Acota el historial persistido conservando siempre las sesiones protegidas. */
export function acotarHistorialPersistido(
  historial: HistoricalLoadEntry[],
  protegidas: Set<string>,
): HistoricalLoadEntry[] {
  if (historial.length <= MAX_HISTORIAL_PERSISTIDO) return historial;
  let cupo = Math.max(
    0,
    MAX_HISTORIAL_PERSISTIDO - historial.filter((h) => protegidas.has(h.sesion.id)).length,
  );
  return historial.filter((h) => protegidas.has(h.sesion.id) || cupo-- > 0);
}

/** Encola (o reemplaza) el evento persistente de entrenamiento finalizado. */
export function encolarSesionCompletada(payload: {
  sessionId: string;
  alumnoId: string;
  diaId: string;
  diaSugeridoId: string | null;
  motivoCambioDia: string | null;
  duracionMinutos: number | null | undefined;
  estado: "COMPLETADA";
  finalizadaAt: string;
  cierreAutomatico?: true;
}): void {
  const id = "session-completed-" + payload.sessionId;
  const cola = useOfflineQueueStore.getState();
  if (cola.pendingEvents.some((ev) => ev.id === id)) cola.removeEvent(id);
  cola.enqueueEvent({ id, action: SESSION_COMPLETED_ACTION, payload });
}
export const SYNC_SIN_CONEXION_MSG = "Sin conexión; entrenamiento guardado en el dispositivo.";
export const SYNC_TIMEOUT_MSG =
  "La conexión tardó demasiado; el entrenamiento quedó guardado en el dispositivo.";

/**
 * Espera una consulta de Supabase con el timeout compartido. Si el builder soporta
 * `.abortSignal()` se le pasa la señal para cancelar la petición HTTP; los mocks que
 * devuelven una `Promise` plana siguen funcionando igual.
 */
export function esperarConAbort<T>(
  query: PromiseLike<T> & { abortSignal?: (signal: AbortSignal) => PromiseLike<T> },
  controller: AbortController,
  vencido: Promise<never>,
): Promise<T> {
  const conSenal =
    typeof query?.abortSignal === "function" ? query.abortSignal(controller.signal) : query;
  return Promise.race([conSenal, vencido]);
}
// GOZS-695: una molestia que falla de forma transitoria se reintenta con backoff;
// al agotar los intentos el alumno ve el aviso y la molestia sigue guardada.
export const backoffMolestias = crearBackoff(
  () => void useAthleteStore.getState().flushMolestiasPendientes(),
  () => useAthleteStore.setState({ molestiaEnvioError: MOLESTIA_ENVIO_ERROR_MSG }),
);
/** Corta el reintento pendiente y el contador (cambio de usuario / logout). */
export const resetBackoffMolestias = () => backoffMolestias.reset();

export const PERMANENT_NOMBRE_RPC_CODES = new Set(["22001", "42501", "23514"]);
export const PERMANENT_CONSENT_CODES = new Set(["22001", "22P02", "42501", "23514", "23502"]);

export async function enviarConsentimientoDatosInsert(
  pendiente: ConsentimientoDatosPendiente,
  set: (fn: (state: AthleteStoreState) => Partial<AthleteStoreState>) => void,
): Promise<{ ok: boolean; permanentError?: string }> {
  try {
    const { error } = await supabase.from("consentimientos_datos").insert({
      version: pendiente.version,
      acepta_tratamiento: pendiente.acepta_tratamiento,
      acepta_datos_salud: pendiente.acepta_datos_salud,
      aceptado_at: pendiente.aceptado_at,
      user_agent: pendiente.user_agent,
    });
    if (error) {
      if (error.code && PERMANENT_CONSENT_CODES.has(error.code)) {
        set((state) => ({
          consentimientoDatosPendiente:
            state.consentimientoDatosPendiente?.aceptado_at === pendiente.aceptado_at
              ? null
              : state.consentimientoDatosPendiente,
          consentimientoDatos:
            state.consentimientoDatos?.aceptado_at === pendiente.aceptado_at
              ? null
              : state.consentimientoDatos,
        }));
        return { ok: false, permanentError: error.message };
      }
      console.warn(
        "Aviso guardando consentimiento_datos en Supabase (queda pendiente):",
        error.message,
      );
      return { ok: false };
    }

    set((state) => ({
      consentimientoDatos:
        state.consentimientoDatos?.aceptado_at === pendiente.aceptado_at
          ? state.consentimientoDatos
          : {
              version: pendiente.version,
              acepta_tratamiento: pendiente.acepta_tratamiento,
              acepta_datos_salud: pendiente.acepta_datos_salud,
              aceptado_at: pendiente.aceptado_at,
              revocado_at: null,
            },
      consentimientoDatosCargado: true,
      consentimientoDatosPendiente:
        state.consentimientoDatosPendiente?.aceptado_at === pendiente.aceptado_at
          ? null
          : state.consentimientoDatosPendiente,
    }));
    return { ok: true };
  } catch (err: unknown) {
    console.warn(
      "Excepción guardando consentimiento_datos (queda pendiente offline):",
      err instanceof Error ? err.message : err,
    );
    return { ok: false };
  }
}
