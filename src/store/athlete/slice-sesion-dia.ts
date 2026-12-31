// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { esFechaEnSemanaActual } from "@/lib/athlete-dias";
import { NOMBRE_PREFERIDO_MAX_LEN, normalizarNombrePreferido } from "@/lib/athlete/nombre";
import { normalizarRpeReal } from "@/lib/athlete/registro-series-mapper";
import { calcularDuracionMinutos, datosCierreAutomatico, derivarEstadoSesionLocal } from "@/lib/athlete/sesion-vigencia";
import { esUuid, nuevoUuid } from "@/lib/athlete/uuid";
import { claveDia } from "@/lib/clases";
import { formatearFechaSesion } from "@/lib/historial-sesiones";
import { PASO_PESO_PREDETERMINADO } from "@/lib/paso-peso";
import { normalizeSerieTipo } from "@/lib/serie-tipo";
import { calculateEffectiveVolume } from "@/lib/strength-metrics";
import type { HistoricalLoadEntry } from "@/types/historial";
import { cancelarFlushProgramado, haySenal, useOfflineQueueStore } from "../use-offline-queue";
import { actualizarPrimerAlumnoEnPlan, enviarNombrePreferidoRpc, resolverAlumnoIdParaEscritura, SIN_ALUMNO_ID_MSG } from "./helpers-sesion";
import { encolarSesionCompletada, fusionarPendientesFueraDeSesion } from "./helpers-sync";
import { defaultSession } from "./sesion-default";
import type { AthleteGet, AthleteSet, AthleteStoreState } from "./types";

let activeSyncNombrePromise: Promise<boolean> | null = null;

export const crearSliceSesionDia = (set: AthleteSet, get: AthleteGet) =>
  ({
    membershipStatus: "ACTIVE",
    currentSession: defaultSession,
    nivelVistaAlumno: "SIMPLE",
    vistaElegidaPorAlumno: null,
    vistaRecomendadaCoach: "SIMPLE",
    cuestionarioInicial: null,
    onboardingCompletado: false,
    onboardingCompletadoPendiente: false,
    consentimientoDatos: null,
    consentimientoDatosCargado: false,
    consentimientoDatosPendiente: null,
    consentimientoModalAbierto: false,
    mostrarTimerDescanso: true,
    diaActivoId: null,
    sessionStartedAt: null,
    ejercicioAbiertoId: null,
    cierreAbierto: false,
    cuestionarioAbierto: false,
    toastSesion: null,
    diaElegidoHoyId: null,
    diaElegidoFecha: null,
    diaSugeridoId: null,
    motivoCambioDia: null,
    sesionesCompletadas: [],
    fechasSesionesServidor: [],
    diamantesRacha: 0,
    ciclosLogroRegistrados: [],
    planAlumno: null,
    versionesSync: null,
    cargandoPlan: false,
    errorPlan: false,
    errorPlanSinSenal: false,
    ultimaVez: {},
    cargandoUltimaVez: false,
    marcas: {},
    seriesRecordIds: [],
    sessionPRs: [],
    miProgreso: null,
    miProgresoFecha: null,
    miProgresoVersion: null,
    miProgresoDesactualizado: false,
    cargandoMiProgreso: false,
    miProgresoError: null,
    historialSesiones: [],
    historialVersion: null,
    historialDesactualizado: false,
    historialHayMas: false,
    cargandoHistorial: false,
    historialError: null,
    syncingSessionId: null,
    pasoIncrementoPeso: PASO_PESO_PREDETERMINADO,
    colapsarRutina: false,
    nombrePreferido: null,
    nombrePreferidoPendiente: undefined,
    rpeValidationError: null,
    rpeValidationExId: null,
    rpeReminderNotification: null,
    stopProtocolActive: false,
    molestiasPendientesFueraDeSesion: [],
    molestiaEnvioError: null,
    molestiasErrorRegistradoIds: [],
    restTimer: {
      isActive: false,
      isPaused: false,
      secondsRemaining: 0,
      totalSeconds: 0,
      exerciseName: "",
      setNumber: 0,
    },

    setMembershipStatus: (status) => set({ membershipStatus: status }),
    setPasoIncrementoPeso: (paso) => set({ pasoIncrementoPeso: paso }),
    setColapsarRutina: (colapsar) => set({ colapsarRutina: colapsar }),
    guardarNombrePreferido: async (nombre) => {
      const normalizado = normalizarNombrePreferido(nombre);
      if (normalizado && Array.from(normalizado).length > NOMBRE_PREFERIDO_MAX_LEN) {
        return {
          success: false,
          error: `El nombre no puede superar los ${NOMBRE_PREFERIDO_MAX_LEN} caracteres`,
        };
      }

      set((state) => ({
        nombrePreferido: normalizado,
        nombrePreferidoPendiente: normalizado,
        planAlumno: actualizarPrimerAlumnoEnPlan(state.planAlumno, { nombre_preferido: normalizado }),
      }));

      if (!useOfflineQueueStore.getState().isOnline) {
        return { success: true, offline: true };
      }

      const res = await enviarNombrePreferidoRpc(normalizado, set);
      if (res.permanentError) {
        return { success: false, error: res.permanentError };
      }
      return res.ok ? { success: true } : { success: true, offline: true };
    },
    sincronizarNombrePreferidoPendiente: async () => {
      if (activeSyncNombrePromise) return activeSyncNombrePromise;
      const pendiente = get().nombrePreferidoPendiente;
      if (pendiente === undefined || !useOfflineQueueStore.getState().isOnline) {
        return false;
      }

      activeSyncNombrePromise = (async () => {
        const valor = get().nombrePreferidoPendiente;
        if (valor === undefined || !useOfflineQueueStore.getState().isOnline) {
          return false;
        }
        const res = await enviarNombrePreferidoRpc(valor, set);
        return res.ok;
      })().finally(() => {
        activeSyncNombrePromise = null;
      });

      return activeSyncNombrePromise;
    },
    deleteCompletedSet: (exerciseId, setNumber) => {
      get().uncompleteSet(exerciseId, setNumber);
    },
    empezarDia: (diaId) => {
      const state = get();
      const studentId = resolverAlumnoIdParaEscritura(state, state.currentSession);
      if (!studentId) {
        useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
        set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
        return;
      }
      const esCambioParaEsteDia =
        state.diaElegidoHoyId === diaId ||
        (state.diaElegidoHoyId === null &&
          state.currentSession.dia_id === diaId &&
          !state.sesionesCompletadas.some((s) => s.id === state.currentSession.id) &&
          state.diaSugeridoId !== diaId);
      // GOZS-1711: un repetible se hace cuando se quiere; nunca es un «cambio de día».
      const esRepetible = Boolean(state.planAlumno?.dias.find((d) => d.id === diaId)?.repetible);
      const conservaCambio = esCambioParaEsteDia && !esRepetible;
      const motivo = conservaCambio ? state.motivoCambioDia : null;
      const diaSugeridoId = conservaCambio ? state.diaSugeridoId : null;

      get().loadStudentSession(studentId, diaId, motivo, diaSugeridoId);
      const tieneSeriesCompletadas = get().currentSession.ejercicios.some((ej) =>
        ej.series.some((s) => s.completada),
      );
      set({
        diaActivoId: diaId,
        sessionStartedAt: tieneSeriesCompletadas ? (get().sessionStartedAt ?? Date.now()) : null,
        ejercicioAbiertoId: null,
        cierreAbierto: false,
        cuestionarioAbierto: false,
        ...(!conservaCambio ? { diaSugeridoId: null, motivoCambioDia: null } : {}),
      });
      // dia_sugerido_id y motivo_cambio_dia se conservan en currentSession y en el store
      // persistido; solo se escriben en registro_sesiones al completar series o finalizar la sesión.
    },
    volverAlInicio: () =>
      set({
        diaActivoId: null,
        ejercicioAbiertoId: null,
        cierreAbierto: false,
        cuestionarioAbierto: false,
        restTimer: {
          isActive: false,
          isPaused: false,
          secondsRemaining: 0,
          totalSeconds: 0,
          exerciseName: "",
          setNumber: 0,
          endsAt: null,
        },
      }),
    setEjercicioAbiertoId: (ejercicioAbiertoId) => set({ ejercicioAbiertoId }),
    setCierreAbierto: (cierreAbierto) => set({ cierreAbierto }),
    setCuestionarioAbierto: (cuestionarioAbierto) => set({ cuestionarioAbierto }),
    setToastSesion: (toastSesion) => set({ toastSesion }),
    registrarRecordSesion: (serieKey, pr) =>
      set((state) => ({
        seriesRecordIds: state.seriesRecordIds.includes(serieKey)
          ? state.seriesRecordIds
          : [...state.seriesRecordIds, serieKey],
        sessionPRs: [
          ...state.sessionPRs.filter(
            (p) => !(p.exerciseName === pr.exerciseName && p.numero_serie === pr.numero_serie),
          ),
          pr,
        ],
      })),
    consumirNavegacionHistorialToast: () =>
      set((state) =>
        state.toastSesion?.irAHistorial
          ? { toastSesion: { ...state.toastSesion, irAHistorial: false } }
          : {},
      ),
    elegirOtroDia: (diaId, motivo = null, diaSugeridoId = null) =>
      set({
        diaElegidoHoyId: diaId,
        diaElegidoFecha: claveDia(new Date()),
        motivoCambioDia: motivo ?? null,
        diaSugeridoId: diaSugeridoId ?? null,
      }),
    deshacerCambioDia: () =>
      set({
        diaElegidoHoyId: null,
        diaElegidoFecha: null,
        motivoCambioDia: null,
        diaSugeridoId: null,
      }),
    marcarDiaCompletado: (diaId, opts) => {
      cancelarFlushProgramado();
      const currentState = get();
      const studentId = resolverAlumnoIdParaEscritura(currentState, currentState.currentSession);
      if (!studentId) {
        useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
        set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
        return;
      }
      const sesionActual = currentState.currentSession;
      const existingHist = sesionActual?.id
        ? currentState.historialSesiones.find((h) => h.sesion.id === sesionActual.id)
        : undefined;
      if (existingHist) {
        // Idempotencia (auto-finalización): 2ª llamada sin cambios = no-op.
        const completadas = (sesionActual.ejercicios || []).flatMap((e) =>
          e.series.filter((s) => s.completada),
        );
        const volActual = completadas.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0);
        if (
          existingHist.sesion.dia_id === diaId &&
          existingHist.series.length === completadas.length &&
          existingHist.sesion.volumen_total_kg === volActual &&
          currentState.sesionesCompletadas.some(
            (s) => s.id === sesionActual.id && s.dia_id === diaId,
          ) &&
          (sesionActual.molestias?.length ?? 0) === 0
        ) {
          return;
        }
      }
      const cierreAutomatico = opts?.cierreAutomatico;
      // Sin hora de inicio (ya se finalizó antes) se conserva la duración registrada.
      const duracionMinutos = cierreAutomatico
        ? cierreAutomatico.duracionMinutos
        : currentState.sessionStartedAt === null && existingHist?.sesion.duracion_minutos != null
          ? existingHist.sesion.duracion_minutos
          : calcularDuracionMinutos(currentState.sessionStartedAt, sesionActual);

      set((state) => {
        const session = state.currentSession;
        const sessionId = session?.id || nuevoUuid();
        // Cierre automático: la sesión se fecha en su última serie, no en el momento del cierre.
        const fechaIso = cierreAutomatico?.finalizadaAt ?? new Date().toISOString();

        const nuevasSesiones = [
          // GOZS-1711: se conservan las otras sesiones de la semana del mismo día (un repetible se hace
          // varias veces, y un día puede pasar a repetible después de hecho); las viejas se podan.
          ...state.sesionesCompletadas.filter(
            (s) => s.dia_id !== diaId || (s.id !== sessionId && esFechaEnSemanaActual(s.fecha)),
          ),
          {
            id: sessionId,
            dia_id: diaId,
            dia_sugerido_id: session?.dia_sugerido_id || state.diaSugeridoId || null,
            motivo_cambio_dia: session?.motivo_cambio_dia || state.motivoCambioDia || null,
            fecha: fechaIso,
          },
        ];

        const allCompletedSets = (session?.ejercicios || []).flatMap((e) =>
          e.series
            .filter((s) => s.completada)
            .map((s) => ({
              id: "ser-" + sessionId + "-" + (e.ejercicio_id ?? e.id) + "-" + s.numero_serie,
              sesion_id: sessionId,
              ejercicio_id: e.ejercicio_id ?? e.id,
              ejercicioNombre: e.nombre || "Ejercicio",
              numero_serie: s.numero_serie,
              peso_kg: s.peso_kg,
              reps_hechas: s.reps_hechas,
              rpe_real: normalizarRpeReal(s.rpe_real),
              completada: true,
              set_type: normalizeSerieTipo(s.set_type ?? e.tipo_serie) as any,
              pain_reported: s.pain_reported || false,
              pain_notes: s.pain_notes || null,
              video_url: s.video_url || null,
              created_at: fechaIso,
              updated_at: fechaIso,
            }))
        );

        const volTotal = allCompletedSets.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0);
        const volEfectivo = calculateEffectiveVolume(allCompletedSets);

        const nuevaEntradaHistorial: HistoricalLoadEntry = {
          sesion: {
            id: sessionId,
            alumno_id: studentId,
            dia_id: diaId,
            dia_sugerido_id: session?.dia_sugerido_id || state.diaSugeridoId || null,
            motivo_cambio_dia: session?.motivo_cambio_dia || state.motivoCambioDia || null,
            fecha: fechaIso,
            duracion_minutos: duracionMinutos,
            volumen_total_kg: volTotal,
            effective_volume_kg: volEfectivo,
            created_at: fechaIso,
            updated_at: fechaIso,
          },
          series: allCompletedSets,
        };

        const nuevoHistorial = [
          nuevaEntradaHistorial,
          ...state.historialSesiones.filter((h) => h.sesion.id !== sessionId),
        ];

        const res = {
          sesionesCompletadas: nuevasSesiones,
          historialSesiones: nuevoHistorial,
          molestiasPendientesFueraDeSesion: fusionarPendientesFueraDeSesion(
            state.molestiasPendientesFueraDeSesion,
            session?.molestias,
          ),
          currentSession: {
            ...session,
            molestias: [],
          },
          diaElegidoHoyId: state.diaElegidoHoyId === diaId ? null : state.diaElegidoHoyId,
          diaElegidoFecha: state.diaElegidoHoyId === diaId ? null : state.diaElegidoFecha,
          motivoCambioDia: null,
          diaSugeridoId: null,
          sessionStartedAt: null,
        };
        // Durabilidad: si la PWA se cierra antes de subir, la cabecera completa
        // (duración, cambio de día, 0 series) sigue en la cola. Idempotente por sesión.
        encolarSesionCompletada({
          sessionId,
          alumnoId: studentId,
          diaId,
          diaSugeridoId: nuevaEntradaHistorial.sesion.dia_sugerido_id ?? null,
          motivoCambioDia: nuevaEntradaHistorial.sesion.motivo_cambio_dia ?? null,
          duracionMinutos,
          estado: "COMPLETADA",
          finalizadaAt: fechaIso,
          ...(cierreAutomatico ? { cierreAutomatico: true as const } : {}),
        });
        // Con señal, syncSessionToSupabase recarga miProgreso al confirmar el guardado:
        // recargar acá leería la base antes de que termine de escribir.
        if (!opts?.omitirRecargaProgreso) {
          setTimeout(() => {
            void get().cargarMiProgreso();
          }, 0);
        }
        return res;
      });
    },
    cerrarSesionPendienteSiCorresponde: (opts) => {
      const state = get();
      const session = state.currentSession;
      if (!session.dia_id) return false;
      const estado = derivarEstadoSesionLocal({
        session,
        sessionStartedAt: state.sessionStartedAt,
        sesionesCompletadas: state.sesionesCompletadas,
        alumnoId: state.planAlumno?.alumnos[0]?.id ?? undefined,
        exigirUuid: true,
      });
      if (!esUuid(session.studentId)) return false;
      const huerfana =
        estado === "EN_CURSO" &&
        opts?.planActivoDiaIds !== undefined &&
        !opts.planActivoDiaIds.includes(session.dia_id);
      if (estado !== "PARA_CERRAR" && !huerfana) return false;

      const cierre = datosCierreAutomatico(session, state.sessionStartedAt);
      get().marcarDiaCompletado(session.dia_id, { cierreAutomatico: cierre });
      if (!get().sesionesCompletadas.some((s) => s.id === session.id)) return false;
      set({
        toastSesion: {
          mensaje: huerfana
            ? "Guardamos tu entrenamiento de la rutina anterior."
            : `Cerramos tu entrenamiento del ${formatearFechaSesion(cierre.finalizadaAt)} con lo que registraste.`,
          tipo: "ok",
        },
      });
      if (haySenal()) void useOfflineQueueStore.getState().flushQueue();
      return true;
    },
  }) satisfies Partial<AthleteStoreState>;
