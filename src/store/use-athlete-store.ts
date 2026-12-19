// Store del alumno: compone los slices de ./athlete/* (GOZS-1128). La API pública vive aquí.
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registrarProveedorVersionesSync } from "@/lib/athlete/sync-alumno";
import { esUuid, nuevoUuid } from "@/lib/athlete/uuid";
import { CONSENT_VERSION } from "@/lib/legal/consentimiento-datos";
import { userScopedStorage } from "@/lib/user-storage";
import {
  registerAthleteSessionReader,
  registerScopedStore,
} from "@/lib/session-store-registry";
import { publicarSesionSincronizando } from "@/store/athlete/sesion-sincronizando";
import { acotarHistorialPersistido, resetBackoffMolestias, sesionesProtegidas, SNAPSHOT_SESION_ACTIONS } from "./athlete/helpers-sync";
import { defaultSession } from "./athlete/sesion-default";
import { crearSliceMolestiasVideo } from "./athlete/slice-molestias-video";
import { crearSlicePerfil } from "./athlete/slice-perfil";
import { crearSlicePlan } from "./athlete/slice-plan";
import { crearSliceSeriesProgreso } from "./athlete/slice-series-progreso";
import { crearSliceSesionDia } from "./athlete/slice-sesion-dia";
import { crearSliceSyncTimer } from "./athlete/slice-sync-timer";
import type { AthleteStoreState } from "./athlete/types";
import { HISTORIAL_SERIE_ACTION, SESSION_ACTIONS, useOfflineQueueStore } from "./use-offline-queue";

export {
  MAX_INACTIVIDAD_SESION_MS,
  MAX_DURACION_SESION_MIN,
  acotarDuracionParaPersistir,
  calcularDuracionMinutos,
  esSesionEnCursoVigente,
  formatearCronometroSesion,
} from "@/lib/athlete/sesion-vigencia";
export {
  faltaRpeObligatorio,
  mensajeRpeObligatorio,
  resolverAlumnoIdParaEscritura,
} from "./athlete/helpers-sesion";
export {
  MAX_HISTORIAL_PERSISTIDO,
  MOLESTIA_ENVIO_ERROR_MSG,
  MSG_ERROR_HISTORIAL,
  MSG_ERROR_PROGRESO,
  PLAN_REVALIDATE_COOLDOWN_MS,
  acotarHistorialPersistido,
  resetBackoffMolestias,
} from "./athlete/helpers-sync";
export { hayCargaPlanEnCurso } from "./athlete/slice-plan";
export {
  DEFAULT_ATHLETE_ID,
  DEFAULT_ATHLETE_NAME,
} from "./athlete/sesion-default";
export {
  esDescansoVisible,
} from "./athlete/types";
export type {
  AthleteMembershipStatus,
  LiveWorkoutExercise,
  LiveWorkoutSession,
  LiveWorkoutSet,
  ReportarMolestiaInput,
  RestTimerState,
  VideoEstadoSerie,
} from "./athlete/types";

/**
 * Historial persistido (hasta MAX_HISTORIAL_PERSISTIDO sesiones). Si se recorta lo cargado con "ver más",
 * queda marcado que hay más para pedirlo de nuevo con el cursor (OPT-13).
 */
function historialPersistido(state: AthleteStoreState) {
  const historialSesiones = acotarHistorialPersistido(
    state.historialSesiones,
    sesionesProtegidas(state.syncingSessionId),
  );
  return {
    historialSesiones,
    historialVersion: state.historialVersion,
    historialDesactualizado: state.historialDesactualizado,
    historialHayMas: state.historialHayMas || historialSesiones.length < state.historialSesiones.length,
  };
}

export const useAthleteStore = create<AthleteStoreState>()(
  persist(
    (set, get) => ({
      ...crearSliceSesionDia(set, get),
      ...crearSlicePerfil(set, get),
      ...crearSliceMolestiasVideo(set, get),
      ...crearSliceSeriesProgreso(set, get),
      ...crearSliceSyncTimer(set, get),
      ...crearSlicePlan(set, get),

      repararSesionesNoUuid: () => {
        repararSesionesNoUuid();
      },
    }),
    {
      name: "gozster-athlete-store",
      version: 2,
      storage: createJSONStorage(() => userScopedStorage),
      migrate: (persistedState: any, version: number) => {
        const state = persistedState as Partial<AthleteStoreState>;
        if (
          version < 2 ||
          !state?.currentSession?.studentId
        ) {
          return {
            ...state,
            currentSession: defaultSession,
            diaActivoId: null,
            diaElegidoHoyId: null,
            diaElegidoFecha: null,
          };
        }
        return state;
      },
      // No persistir el estado dinámico del temporizador para evitar inconsistencias al recargar
      partialize: (state) => ({
        membershipStatus: state.membershipStatus,
        pasoIncrementoPeso: state.pasoIncrementoPeso,
        colapsarRutina: state.colapsarRutina,
        currentSession: state.currentSession,
        planAlumno: state.planAlumno,
        versionesSync: state.versionesSync,
        nivelVistaAlumno: state.nivelVistaAlumno,
        vistaElegidaPorAlumno: state.vistaElegidaPorAlumno,
        vistaRecomendadaCoach: state.vistaRecomendadaCoach,
        cuestionarioInicial: state.cuestionarioInicial,
        onboardingCompletado: state.onboardingCompletado,
        onboardingCompletadoPendiente: state.onboardingCompletadoPendiente,
        consentimientoDatos: state.consentimientoDatos,
        consentimientoDatosPendiente: state.consentimientoDatosPendiente,
        mostrarTimerDescanso: state.mostrarTimerDescanso,
        sessionStartedAt: state.sessionStartedAt,
        sesionesCompletadas: state.sesionesCompletadas,
        fechasSesionesServidor: state.fechasSesionesServidor,
        diamantesRacha: state.diamantesRacha,
        ciclosLogroRegistrados: state.ciclosLogroRegistrados,
        ultimaVez: state.ultimaVez,
        marcas: state.marcas,
        seriesRecordIds: state.seriesRecordIds,
        sessionPRs: state.sessionPRs,
        miProgreso: state.miProgreso,
        miProgresoFecha: state.miProgresoFecha,
        miProgresoVersion: state.miProgresoVersion,
        miProgresoDesactualizado: state.miProgresoDesactualizado,
        diaElegidoHoyId: state.diaElegidoHoyId,
        diaElegidoFecha: state.diaElegidoFecha,
        diaSugeridoId: state.diaSugeridoId,
        motivoCambioDia: state.motivoCambioDia,
        ...historialPersistido(state),
        molestiasPendientesFueraDeSesion: state.molestiasPendientesFueraDeSesion,
        nombrePreferido: state.nombrePreferido,
        nombrePreferidoPendiente: state.nombrePreferidoPendiente,
      }),
    },
  ),
);

/**
 * Repara al iniciar la app los ids de sesión heredados que no son UUID (`session-<alumno>-<día>`):
 * asigna un UUID nuevo por cada id viejo distinto preservando agrupación y orden en `WORKOUT_SET_*`,
 * `WORKOUT_SESSION_COMPLETED` y `CAMBIO_DIA_REGISTRADO`,
 * corrige `currentSession.id` y `sesionesCompletadas[].id`, y dispara `flushQueue()` si reparó eventos.
 */
export function repararSesionesNoUuid(): void {
  const mapaIds = new Map<string, string>();
  const mapearId = (idViejo: string): string => {
    const existente = mapaIds.get(idViejo);
    if (existente) return existente;
    const nuevo = nuevoUuid();
    mapaIds.set(idViejo, nuevo);
    return nuevo;
  };

  const queueState = useOfflineQueueStore.getState();
  let repararonEventos = false;
  const eventosActualizados = queueState.pendingEvents.map((ev) => {
    if (!SNAPSHOT_SESION_ACTIONS.includes(ev.action)) return ev;
    const sid = ev.payload?.sessionId;
    if (typeof sid !== "string" || sid.length === 0 || esUuid(sid)) return ev;
    repararonEventos = true;
    return {
      ...ev,
      payload: {
        ...ev.payload,
        sessionId: mapearId(sid),
      },
    };
  });

  if (repararonEventos) {
    useOfflineQueueStore.setState({ pendingEvents: eventosActualizados });
  }

  const athleteState = useAthleteStore.getState();
  const currentId = athleteState.currentSession?.id;
  const currentNecesita =
    typeof currentId === "string" && currentId.length > 0 && !esUuid(currentId);
  const completadasNecesitan = athleteState.sesionesCompletadas.some(
    (s) => typeof s.id === "string" && s.id.length > 0 && !esUuid(s.id),
  );

  if (currentNecesita || completadasNecesitan) {
    useAthleteStore.setState((state) => ({
      ...(currentNecesita
        ? {
            currentSession: {
              ...state.currentSession,
              id: mapearId(state.currentSession.id),
            },
          }
        : {}),
      ...(completadasNecesitan
        ? {
            sesionesCompletadas: state.sesionesCompletadas.map((s) =>
              typeof s.id === "string" && s.id.length > 0 && !esUuid(s.id)
                ? { ...s, id: mapearId(s.id) }
                : s,
            ),
          }
        : {}),
    }));
  }

  if (repararonEventos && queueState.isOnline) {
    void useOfflineQueueStore.getState().flushQueue();
  }
}

registerAthleteSessionReader(() => useAthleteStore.getState().currentSession);
// GOZS-1449: Ranking lee la sesión en sincronización sin importar este store.
publicarSesionSincronizando(useAthleteStore.getState().syncingSessionId);
useAthleteStore.subscribe((s) => publicarSesionSincronizando(s.syncingSessionId));
// OPT-13: cuando la cola envía una escritura propia de entrenamiento o historial, Mi progreso y el
// historial quedan para revalidar. Al reconectar sin nada enviado no se recarga ninguno de los dos.
const ACCIONES_QUE_CAMBIAN_PROGRESO = new Set([...SESSION_ACTIONS, HISTORIAL_SERIE_ACTION]);
useOfflineQueueStore.subscribe((cola, previa) => {
  if (cola.pendingEvents === previa.pendingEvents) return;
  const vigentes = new Set(cola.pendingEvents.map((e) => e.id));
  const envioAlgo = previa.pendingEvents.some(
    (e) => !vigentes.has(e.id) && ACCIONES_QUE_CAMBIAN_PROGRESO.has(e.action),
  );
  if (envioAlgo) {
    useAthleteStore.setState({ miProgresoDesactualizado: true, historialDesactualizado: true });
  }
});
// GOZS-1442: versiones de plan, sesiones y racha para `sync_alumno`, solo si son del mismo usuario.
// OPT-01 (GOZS-1652): también pide los bloques `consentimiento` y `dolor` (sesión actual del teléfono).
registrarProveedorVersionesSync("athlete", (userId) => {
  const { versionesSync, planAlumno, currentSession, consentimientoDatosPendiente } = useAthleteStore.getState();
  const v = versionesSync && versionesSync.usuario === userId ? versionesSync : null;
  const sesionId = esUuid(currentSession.id) ? currentSession.id : null;
  return {
    versiones: {
      ...(v ? { plan: planAlumno ? v.plan : null, sesiones: v.sesiones, racha: v.racha } : {}),
      // Con un consentimiento pendiente se pide el bloque entero (no se confía en lo guardado).
      consentimiento: v && !consentimientoDatosPendiente ? (v.consentimiento ?? null) : null,
      ...(sesionId ? { dolor: v ? (v.dolor ?? null) : null } : {}),
    },
    parametros: {
      consentimientoTexto: CONSENT_VERSION,
      ...(sesionId ? { dolorSesionId: sesionId } : {}),
    },
  };
});
registerScopedStore({
  id: "athlete",
  reset: () => {
    resetBackoffMolestias();
    useAthleteStore.setState(useAthleteStore.getInitialState(), true);
  },
  rehydrate: () => useAthleteStore.persist.rehydrate(),
  onAfterRehydrateOnline: (isOnline) => {
    if (!isOnline && !useAthleteStore.getState().planAlumno) {
      useAthleteStore.setState({ errorPlan: true, errorPlanSinSenal: true });
    }
  },
});
