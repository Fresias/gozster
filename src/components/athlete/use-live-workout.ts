"use client";

import * as React from "react";
import {
  DEFAULT_ATHLETE_ID,
  useAthleteStore,
  type LiveWorkoutExercise,
  type LiveWorkoutSession,
  type LiveWorkoutSet,
} from "@/store/use-athlete-store";
import { getStorageUser } from "@/lib/user-storage";
import {
  calcular1RMHistorico,
  calcular1RMSerie,
  calculateEffectiveVolume,
  estimarPesoParaReps,
} from "@/lib/strength-metrics";
import { avisoMolestiaPara, ejercicioBloqueado } from "@/lib/athlete/molestias";
import {
  MAX_DURACION_SESION_MIN,
  calcularDuracionMinutos,
} from "@/lib/athlete/sesion-vigencia";
import type { RecordSesionItem } from "@/components/athlete/cierre-dia-modal";
import { haySenal, useOfflineQueueStore } from "@/store/use-offline-queue";
import { esperarConTope, SOFT_TIMEOUT_CIERRE_MS } from "@/lib/athlete/soft-timeout";
import { useChatStore } from "@/store/use-chat-store";
import { sugerirCarga } from "@/lib/sugerencia-carga";
import { esNuevoRecord, type ResultadoRecord } from "@/lib/record-ejercicio";
import { serieDeReferencia } from "@/lib/historial-ejercicio";
import { evaluarPlausibilidadSerie, type ZonaPlausibilidad } from "@/lib/plausibilidad-series";
import type { ValidacionCorreccion } from "@/components/athlete/corregir-serie-sheet";
import { playRestTimerAlert, triggerHapticVibration } from "@/lib/sound";
import { parseDefaultReps, parseRepRange, parseTargetRpe } from "@/lib/routine-helpers";
import { isWarmup } from "@/lib/serie-tipo";
import { crearCandadoRegistro, type CandadoRegistro } from "@/lib/athlete/registro-serie";

/** "Biserie A1" (2 ejercicios) o "Circuito A1 · 3 ejercicios" (3 o más). */
export function etiquetaGrupoSuperserie(
  ejercicios: { es_superserie?: boolean; grupo_superserie?: number | null }[],
  ej: { grupo_superserie?: number | null },
) {
  const grupo = ej.grupo_superserie || 1;
  const n = ejercicios.filter((e) => e.es_superserie && (e.grupo_superserie || 1) === grupo).length;
  return n > 2 ? `Circuito A${grupo} · ${n} ejercicios` : `Biserie A${grupo}`;
}

export type UniSide = "D" | "I";
export type UniEntry = { kg: number; reps: number };
export type UniPend = { D: UniEntry | null; I: UniEntry | null };

export type UnilateralStepResult =
  | {
      completed: false;
      nextPend: UniPend;
      nextSide: UniSide;
      toastMensaje: string;
    }
  | {
      completed: true;
      nextPend: UniPend;
      nextSide: "D";
      pair: { D: UniEntry; I: UniEntry };
      payload: { pesoKg: number; reps: number };
    };

/** Resuelve un paso del flujo unilateral sin enviar al store hasta completar ambos lados. */
export function resolverPasoUnilateral(
  uniSide: UniSide,
  uniPend: UniPend,
  entrada: UniEntry,
): UnilateralStepResult {
  const other: UniSide = uniSide === "D" ? "I" : "D";
  const nextPend: UniPend = { ...uniPend, [uniSide]: entrada };
  if (!nextPend[other]) {
    return {
      completed: false,
      nextPend,
      nextSide: other,
      toastMensaje:
        uniSide === "D"
          ? "Derecha registrada. Ahora izquierda."
          : "Izquierda registrada. Ahora derecha.",
    };
  }
  const pair = { D: nextPend.D!, I: nextPend.I! };
  return {
    completed: true,
    nextPend: { D: null, I: null },
    nextSide: "D",
    pair,
    payload: { pesoKg: pair.D.kg, reps: pair.D.reps },
  };
}

/**
 * Determina el siguiente ejercicio en el flujo de entrenamiento en vivo (GOZS-361).
 * - Superseries en circuito Round-Robin: avanza dentro de la ronda entre ejercicios del circuito,
 *   y al completar la ronda avanza a la siguiente ronda soportando series dispares.
 * - Ejercicios individuales / dropset: avanza al siguiente ejercicio incompleto una vez finalizadas sus series.
 */
export function findNextExerciseInWorkout(
  session: LiveWorkoutSession,
  currentExercise: LiveWorkoutExercise,
  completedSetNumber: number,
): {
  nextExerciseId: string | null;
  shouldTransition: boolean;
} {
  // 1. Superseries en circuito Round-Robin
  if (currentExercise.es_superserie) {
    const grupo = currentExercise.grupo_superserie ?? 1;
    const groupExercises = session.ejercicios.filter(
      (e) => e.es_superserie && (e.grupo_superserie ?? 1) === grupo,
    );
    const currentIndexInGroup = groupExercises.findIndex((e) => e.id === currentExercise.id);

    // Buscar el siguiente ejercicio del circuito en la MISMA ronda (completedSetNumber)
    let nextInRound: LiveWorkoutExercise | null = null;
    for (let i = currentIndexInGroup + 1; i < groupExercises.length; i++) {
      const cand = groupExercises[i];
      if (!cand) continue;
      const candSet = cand.series.find((s) => s.numero_serie === completedSetNumber);
      if (candSet && !candSet.completada) {
        nextInRound = cand;
        break;
      }
    }

    if (nextInRound) {
      return {
        nextExerciseId: nextInRound.id,
        shouldTransition: true,
      };
    }

    // Terminó la ronda 'completedSetNumber'. Buscar la siguiente ronda incompleta en el grupo (soporte de series dispares)
    const maxSetsInGroup = Math.max(...groupExercises.map((e) => e.series.length), 0);
    for (let r = completedSetNumber + 1; r <= maxSetsInGroup; r++) {
      const firstInGroupWithRound = groupExercises.find((e) => {
        const s = e.series.find((set) => set.numero_serie === r);
        return s && !s.completada;
      });
      if (firstInGroupWithRound) {
        return {
          nextExerciseId: firstInGroupWithRound.id,
          shouldTransition: true,
        };
      }
    }

    // Si no quedan más series en el grupo, pasar al siguiente ejercicio fuera de este grupo
    const nextOutside = session.ejercicios.find(
      (ej) =>
        (!ej.es_superserie || (ej.grupo_superserie ?? 1) !== grupo) &&
        ej.series.some((s) => !s.completada),
    );
    if (nextOutside) {
      return {
        nextExerciseId: nextOutside.id,
        shouldTransition: true,
      };
    }

    return { nextExerciseId: null, shouldTransition: false };
  }

  // 2. Ejercicios Individuales o Dropset
  const remainingInExercise = currentExercise.series.filter(
    (s) => !s.completada && s.numero_serie !== completedSetNumber,
  );

  if (remainingInExercise.length === 0) {
    const nextIncomplete = session.ejercicios.find(
      (ej) => ej.id !== currentExercise.id && ej.series.some((s) => !s.completada),
    );
    if (nextIncomplete) {
      return {
        nextExerciseId: nextIncomplete.id,
        shouldTransition: true,
      };
    }
  }

  return { nextExerciseId: null, shouldTransition: false };
}

export interface OpcionesPrecargaSerie {
  targetReps?: number;
  rmHistorico?: number | null;
  rpeObjetivo?: number | null;
  repeticionesObjetivo?: string;
  tipoMedicion?: "REPS" | "TIEMPO";
}

/**
 * Devuelve el RPE explícito prescripto por el coach para una serie (null si lo dejó vacío).
 * Evita usar el fallback silencioso `|| 8` de `loadStudentSession` para descontar RIR (GH #794).
 */
export function obtenerRpeExplicitoParaSerie(
  ej: Pick<LiveWorkoutExercise, "rpe_objetivo" | "rpe_objetivo_prescripto">,
  numeroSerie: number,
): number | null {
  if (ej.rpe_objetivo_prescripto !== undefined) {
    return parseTargetRpe(ej.rpe_objetivo_prescripto, numeroSerie);
  }
  return parseTargetRpe(ej.rpe_objetivo, numeroSerie);
}

/**
 * Precarga de peso para la serie visible (GOZS-873 / GH #794).
 * Nunca sobreescribe `reps_hechas` (siempre respeta la prescripción del coach).
 * - Si hay serie efectiva previa hoy con las mismas reps prescriptas -> hereda el peso de hoy.
 * - Si las reps prescriptas coinciden con la última vez -> mantiene el peso de referencia.
 * - Si las reps difieren (o cambia el escalón en pirámides) -> estima vía función inversa de 1RM histórico (+ RPE explícito).
 * - Sin historial previo -> null (peso arranca en 0 kg).
 * - Series de calentamiento (W/WARMUP) nunca se precargan ni sirven de referencia.
 */
export function resolverPrecargaSerie(
  series: ReadonlyArray<LiveWorkoutSet>,
  serie: LiveWorkoutSet,
  refUltimaActual: { peso_kg: number; reps_hechas: number } | null | undefined,
  opciones?: OpcionesPrecargaSerie,
): { peso_kg: number } | null {
  if (serie.completada || isWarmup(serie.set_type)) return null;

  const esTiempo = opciones?.tipoMedicion === "TIEMPO";
  const targetReps =
    opciones?.targetReps ??
    (opciones?.repeticionesObjetivo
      ? parseDefaultReps(opciones.repeticionesObjetivo, serie.numero_serie)
      : serie.reps_hechas);

  const serieAnteriorHoy = [...series]
    .reverse()
    .find((s) => s.completada && !isWarmup(s.set_type) && s.numero_serie < serie.numero_serie);

  if (serieAnteriorHoy) {
    const prevTargetReps = opciones?.repeticionesObjetivo
      ? parseDefaultReps(opciones.repeticionesObjetivo, serieAnteriorHoy.numero_serie)
      : targetReps;
    if (esTiempo || prevTargetReps === targetReps) {
      return { peso_kg: serieAnteriorHoy.peso_kg };
    }
    const rmBase =
      opciones?.rmHistorico ??
      (serieAnteriorHoy.peso_kg > 0
        ? calcular1RMSerie(serieAnteriorHoy.peso_kg, serieAnteriorHoy.reps_hechas)
        : null);
    if (rmBase && rmBase > 0) {
      return {
        peso_kg: estimarPesoParaReps(rmBase, targetReps, { rpeObjetivo: opciones?.rpeObjetivo }),
      };
    }
    return { peso_kg: serieAnteriorHoy.peso_kg };
  }

  if (esTiempo) {
    return refUltimaActual ? { peso_kg: refUltimaActual.peso_kg } : null;
  }

  const rmHistorico =
    opciones?.rmHistorico !== undefined
      ? opciones.rmHistorico
      : refUltimaActual && refUltimaActual.peso_kg > 0
        ? calcular1RMSerie(refUltimaActual.peso_kg, refUltimaActual.reps_hechas)
        : null;

  if (!refUltimaActual && !rmHistorico) return null;

  if (refUltimaActual && refUltimaActual.reps_hechas === targetReps) {
    return { peso_kg: refUltimaActual.peso_kg };
  }

  if (rmHistorico && rmHistorico > 0) {
    return {
      peso_kg: estimarPesoParaReps(rmHistorico, targetReps, { rpeObjetivo: opciones?.rpeObjetivo }),
    };
  }

  return refUltimaActual ? { peso_kg: refUltimaActual.peso_kg } : null;
}

export function useLiveWorkout() {
  const {
    currentSession,
    rpeValidationError,
    clearRpeValidationError,
    rpeReminderNotification,
    clearRpeReminderNotification,
    updateSetField,
    updateSetType,
    reportPainForSet,
    attachVideoForSet,
    applyWarmupSetsToExercise,
    registerWarmupSet,
    completeSet,
    uncompleteSet,
    editCompletedSet,
    deleteCompletedSet,
    resetSessionToDefaults,
    nivelVistaAlumno,
    setNivelVistaAlumno,
    vistaElegidaPorAlumno,
    vistaRecomendadaCoach,
    usarVistaRecomendada,
    pasoIncrementoPeso,
    setPasoIncrementoPeso,
    colapsarRutina,
    setColapsarRutina,
    mostrarTimerDescanso,
    setMostrarTimerDescanso,
    cuestionarioInicial,
    stopProtocolActive,
    setStopProtocolActive,
    reportarMolestia,
    syncSessionToSupabase,
    diaActivoId,
    sessionStartedAt,
    ejercicioAbiertoId,
    setEjercicioAbiertoId,
    setCierreAbierto,
    setCuestionarioAbierto,
    volverAlInicio,
    marcarDiaCompletado,
    sesionesCompletadas,
    historialSesiones,
    ultimaVez,
    cargandoUltimaVez,
    cargarUltimaVez,
    cargarMiProgreso,
    planAlumno,
    marcas,
    registrarSerieEnMarcas,
    seriesRecordIds,
    sessionPRs,
    registrarRecordSesion,
    nombrePreferido,
    guardarNombrePreferido,
    setToastSesion,
    stopTimer,
  } = useAthleteStore();

  const isSimpleView = (nivelVistaAlumno ?? "SIMPLE") === "SIMPLE";
  const recomendadaTexto = (vistaRecomendadaCoach || "SIMPLE") === "TECNICA" ? "Técnica" : "Simple";
  const tieneVistaDistinta = Boolean(
    vistaElegidaPorAlumno && vistaElegidaPorAlumno !== (vistaRecomendadaCoach || "SIMPLE"),
  );

  const pasoPeso = pasoIncrementoPeso || 2.5;

  // Switcher de módulo principal: Entrenamiento vs Cuestionario
  const [activeTab, setActiveTab] = React.useState<"workout" | "cuestionario">("workout");

  // Pestañas de entrenamiento: Entrenar vs Registro del día
  const [workoutTab, setWorkoutTab] = React.useState<"entrenar" | "registro">("entrenar");

  // Modal de configuración del alumno
  const [isSettingsOpen, setIsSettingsOpen] = React.useState(false);

  // Estado local para expandir la rutina manualmente cuando colapsarRutina está activo
  const [rutinaDesplegadaManual, setRutinaDesplegadaManual] = React.useState(false);

  // Estado para la confirmación optimista de serie guardada
  const [optimisticBanner, setOptimisticBanner] = React.useState<{
    setNumber: number;
    pesoKg: number;
    reps: number;
    record?: { resultado: ResultadoRecord; exerciseName: string; peso_kg: number; reps_hechas: number };
  } | null>(null);

  // Series que resultaron récord en esta sesión (persistidas en store entre pantallas)
  const seriesRecord = React.useMemo(() => new Set(seriesRecordIds), [seriesRecordIds]);

  // Flujo unilateral por lado (D/I) en UI, confirmando 1 sola serie al completar ambos lados
  const [uniSide, setUniSide] = React.useState<"D" | "I">("D");
  const [uniPend, setUniPend] = React.useState<{
    D: { kg: number; reps: number } | null;
    I: { kg: number; reps: number } | null;
  }>({ D: null, I: null });
  const [uniLogs, setUniLogs] = React.useState<
    Record<string, { D: { kg: number; reps: number }; I: { kg: number; reps: number } }>
  >({});

  // Selección manual de ejercicio activo
  const [selectedExerciseId, setSelectedExerciseId] = React.useState<string | null>(null);

  // Estado para highlight visual y transición entre ejercicios (GOZS-361)
  const [highlightedExerciseId, setHighlightedExerciseId] = React.useState<string | null>(null);

  // Estados del temporizador para ejercicios por tiempo (tipo_medicion === 'TIEMPO', GOZS-361)
  const [tiempoCountdown, setTiempoCountdown] = React.useState<number>(0);
  const [timerTiempoActivo, setTimerTiempoActivo] = React.useState<boolean>(false);
  const [timerTiempoPausado, setTimerTiempoPausado] = React.useState<boolean>(false);
  const [timerTiempoCompletado, setTimerTiempoCompletado] = React.useState<boolean>(false);

  const ejecutarTransicionVisual = React.useCallback((exerciseId: string) => {
    setHighlightedExerciseId(exerciseId);
    triggerHapticVibration([60, 40, 60]);
    if (typeof window !== "undefined") {
      setTimeout(() => {
        const el =
          document.getElementById(`exercise-card-${exerciseId}`) ||
          document.querySelector(`[data-testid="single-exercise-container-${exerciseId}"]`) ||
          document.querySelector(`[data-testid="exercise-select-btn-${exerciseId}"]`);
        if (el && typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        } else {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }, 50);
      setTimeout(() => {
        setHighlightedExerciseId((prev) => (prev === exerciseId ? null : prev));
      }, 1500);
    }
  }, []);

  // Edición en línea de serie en "Registro de la sesión"
  const [editingSet, setEditingSet] = React.useState<{
    exerciseId: string;
    exerciseName: string;
    setNumber: number;
    pesoKg: number;
    reps: number;
    initialPesoKg: number;
    initialReps: number;
  } | null>(null);

  // Estado para terminar entrenamiento
  const [isFinishing, setIsFinishing] = React.useState(false);
  const finishingRef = React.useRef(false);

  // Candado atómico del registro de serie (GOZS-1096 B3): un doble click rápido registra 1 sola serie.
  const [isSaving, setIsSaving] = React.useState(false);
  const candadoRegistroRef = React.useRef<CandadoRegistro | null>(null);
  const registroHechoRef = React.useRef(false);
  // Devuelve si la acción llegó a completar alguna serie; si no (aviso atípico, primer lado), el candado se libera.
  const conRegistro = (accion: () => void): boolean => {
    registroHechoRef.current = false;
    accion();
    return registroHechoRef.current;
  };
  if (!candadoRegistroRef.current) {
    candadoRegistroRef.current = crearCandadoRegistro({ alCambiar: setIsSaving });
  }
  const [workoutFinished, setWorkoutFinished] = React.useState(false);

  // Guardas de plausibilidad (GOZS-200 / GH #794)
  const [plausibilityError, setPlausibilityError] = React.useState<string | null>(null);
  const [atypicalPrompt, setAtypicalPrompt] = React.useState<{
    encabezado?: string;
    mensaje: string;
    peso: number;
    reps: number;
    zona: ZonaPlausibilidad;
    esAtipicaAlConfirmar: boolean;
    isSuperserie?: boolean;
    exerciseName?: string;
  } | null>(null);
  const pendingAtipicaAlConfirmarRef = React.useRef<boolean>(true);
  const atypicalDialogRef = React.useRef<HTMLDialogElement>(null);

  React.useEffect(() => {
    if (atypicalPrompt) {
      if (!atypicalDialogRef.current?.open) atypicalDialogRef.current?.showModal();
    } else {
      if (atypicalDialogRef.current?.open) atypicalDialogRef.current?.close();
    }
  }, [atypicalPrompt]);

  // Modal de celebración y estímulo de cierre de día (GOZS-174 / Issue #180)
  const [showCelebrationModal, setShowCelebrationModal] = React.useState(false);
  const sessionStartTimeRef = React.useRef<number>(Date.now());

  // Modales
  const [videoExercise, setVideoExercise] = React.useState<LiveWorkoutExercise | null>(null);
  const [notesExercise, setNotesExercise] = React.useState<LiveWorkoutExercise | null>(null);
  const [warmupModalExercise, setWarmupModalExercise] = React.useState<LiveWorkoutExercise | null>(null);
  const [painModalData, setPainModalData] = React.useState<{
    exerciseId: string;
    ejercicioId: string;
    exerciseName: string;
    setNumber: number;
  } | null>(null);
  const [videoUploadModalData, setVideoUploadModalData] = React.useState<{
    exerciseId: string;
    exerciseName: string;
    setNumber: number;
  } | null>(null);

  const { syncError, clearSyncError, isOnline, pendingEvents } = useOfflineQueueStore();

  // Avisar con toast cuando se pierde la señal durante la sesión
  const prevOnlineRef = React.useRef(isOnline);
  React.useEffect(() => {
    if (prevOnlineRef.current && !isOnline) {
      setToastSesion({
        mensaje: "Sin señal. Seguí entrenando: las series quedan en el teléfono.",
        tipo: "neutral",
      });
    }
    prevOnlineRef.current = isOnline;
  }, [isOnline, setToastSesion]);

  // "La última vez": se descarga al abrir la sesión y al volver la conexión
  React.useEffect(() => {
    if (isOnline) void cargarUltimaVez();
  }, [currentSession.id, isOnline, cargarUltimaVez]);

  const totalSets = currentSession.ejercicios.reduce(
    (acc, ej) => acc + ej.series.length,
    0,
  );

  const completedSetsCount = currentSession.ejercicios.reduce(
    (acc, ej) => acc + ej.series.filter((s) => s.completada).length,
    0,
  );

  const completedExercisesCount = currentSession.ejercicios.filter(
    (ej) => ej.series.length > 0 && ej.series.every((s) => s.completada),
  ).length;

  const totalExercises = currentSession.ejercicios.length;
  const progressPercent = totalExercises > 0 ? Math.round((completedExercisesCount / totalExercises) * 100) : 0;

  // Tonelaje total (todas las series completadas)
  const totalVolumeKg = currentSession.ejercicios.reduce((acc, ej) => {
    return (
      acc +
      ej.series.reduce((setAcc, s) => {
        if (!s.completada) return setAcc;
        return setAcc + s.peso_kg * s.reps_hechas;
      }, 0)
    );
  }, 0);

  // Hevy Double Volume: Excluye estrictamente las series de calentamiento (W / WARMUP)
  const allFlatSets = currentSession.ejercicios.flatMap((e) => e.series);
  const effectiveVolumeKg = calculateEffectiveVolume(allFlatSets);

  // Determinar ejercicio actual: el seleccionado o el primer ejercicio incompleto
  const firstIncompleteExercise = currentSession.ejercicios.find((ej) =>
    ej.series.some((s) => !s.completada),
  );
  const activeExerciseSelection = selectedExerciseId ?? ejercicioAbiertoId;
  const rawExercise =
    (activeExerciseSelection
      ? currentSession.ejercicios.find((ej) => ej.id === activeExerciseSelection)
      : null) ||
    firstIncompleteExercise ||
    currentSession.ejercicios[0];

  const currentSet =
    rawExercise?.series.find((s) => !s.completada) ||
    (rawExercise?.series.length ? rawExercise.series[rawExercise.series.length - 1] : null);

  const currentExercise = rawExercise
    ? {
        ...rawExercise,
        rpe_objetivo:
          (currentSet && parseTargetRpe(rawExercise.rpe_objetivo, currentSet.numero_serie)) ??
          rawExercise.rpe_objetivo,
      }
    : rawExercise;

  const currentExerciseIndex = currentSession.ejercicios.findIndex(
    (ej) => ej.id === currentExercise?.id,
  );

  const avisoMolestia = React.useMemo(() => {
    if (!rawExercise) return null;
    return avisoMolestiaPara(rawExercise, currentSession.molestias ?? []);
  }, [rawExercise, currentSession.molestias]);

  const ejercicioEstaBloqueado = React.useMemo(() => {
    if (!rawExercise) return false;
    return ejercicioBloqueado(rawExercise.id, currentSession.molestias ?? []);
  }, [rawExercise, currentSession.molestias]);

  const { getLatestUnreadPushStaffMessage, setAthleteChatOpen } = useChatStore();
  const sessionStudentId =
    currentSession.studentId && currentSession.studentId !== DEFAULT_ATHLETE_ID
      ? currentSession.studentId
      : undefined;
  const resolvedAlumnoId =
    planAlumno?.alumnos[0]?.id || sessionStudentId || getStorageUser() || undefined;
  const latestUnreadStaffMessage = getLatestUnreadPushStaffMessage(resolvedAlumnoId);
  const pendingRpeExercise = currentSession.ejercicios.find(
    (ej) =>
      ej.force_rpe_required &&
      ej.series.some((s) => !s.rpe_real || s.rpe_real < 6 || s.rpe_real > 10),
  );

  // Variable alias `ejercicio` y `serie` requeridas por tests de string matching
  const ejercicio = currentExercise!;
  const serie = currentSet;
  const repRange = currentExercise ? parseRepRange(currentExercise.repeticiones_objetivo) : null;

  const ejIdActual = currentExercise ? (currentExercise.ejercicio_id ?? currentExercise.id) : null;
  const ultimaVezActual = ejIdActual ? ultimaVez[ejIdActual] : null;
  const marcasActual = ejIdActual ? marcas[ejIdActual] : null;
  const rmHistoricoActual = ejIdActual
    ? calcular1RMHistorico({ ultimaVez: ultimaVezActual, marcas: marcasActual })
    : null;
  const rpeExplicitoActual =
    currentExercise && serie ? obtenerRpeExplicitoParaSerie(currentExercise, serie.numero_serie) : null;

  // Sugerencia de carga (GOZS-160 / GH #794) para la serie visible.
  const sugerencia =
    currentExercise && serie
      ? sugerirCarga(ultimaVezActual, {
          numeroSerie: serie.numero_serie,
          repeticionesObjetivo: currentExercise.repeticiones_objetivo,
          seriesPrescriptas: currentExercise.series.length,
          musculosPrincipales: currentExercise.musculos_principales,
          setType: serie.set_type,
          rmHistorico: rmHistoricoActual,
          rpeObjetivo: rpeExplicitoActual,
        })
      : null;

  // Precarga del peso estimado por 1RM histórico / última carga una sola vez por serie pendiente y
  // nunca encima de lo que ya tocó el alumno. Nunca sobreescribe `reps_hechas` (GH #794).
  const seriesTocadas = React.useRef(new Set<string>());
  const claveSerie = currentExercise && serie ? `${currentExercise.id}-${serie.numero_serie}` : null;
  React.useEffect(() => {
    setUniSide("D");
    setUniPend({ D: null, I: null });
  }, [claveSerie]);
  const refUltimaActual =
    ultimaVezActual && serie ? serieDeReferencia(ultimaVezActual, serie.numero_serie) : null;
  const targetRepsActual =
    currentExercise && serie
      ? currentExercise.tipo_medicion === "TIEMPO"
        ? (currentExercise.tiempo_objetivo_segundos ??
            (parseInt(currentExercise.repeticiones_objetivo.replace(/\D/g, ""), 10) || 30))
        : parseDefaultReps(currentExercise.repeticiones_objetivo, serie.numero_serie)
      : undefined;
  const precarga =
    currentExercise && serie
      ? resolverPrecargaSerie(currentExercise.series, serie, refUltimaActual, {
          targetReps: targetRepsActual,
          rmHistorico: rmHistoricoActual,
          rpeObjetivo: rpeExplicitoActual,
          repeticionesObjetivo: currentExercise.repeticiones_objetivo,
          tipoMedicion: currentExercise.tipo_medicion,
        })
      : null;
  const pesoPrecarga = precarga?.peso_kg;
  React.useEffect(() => {
    if (!claveSerie || !currentExercise || !serie || serie.completada) return;
    if (pesoPrecarga === undefined) return;
    if (seriesTocadas.current.has(claveSerie)) return;
    seriesTocadas.current.add(claveSerie);
    updateSetField(currentExercise.id, serie.numero_serie, "peso_kg", pesoPrecarga);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveSerie, pesoPrecarga]);

  // Superseries (esCicloSS): aplicar la misma precarga por 1RM a todos los ejercicios del circuito
  // al abrir la vuelta o cuando `ultimaVez`/`marcas` terminan de hidratarse desde Supabase (GH #794).
  const ssEjerciciosActuales =
    currentExercise && currentExercise.es_superserie && currentExercise.grupo_superserie != null
      ? currentSession.ejercicios.filter(
          (e) => e.es_superserie && e.grupo_superserie === currentExercise.grupo_superserie,
        )
      : [];
  const ssEsCiclo = ssEjerciciosActuales.length >= 2;
  let ssVueltaActiva: number | null = null;
  if (ssEsCiclo) {
    const totalVueltasSS = Math.max(0, ...ssEjerciciosActuales.map((x) => x.series.length));
    for (let r = 1; r <= totalVueltasSS; r++) {
      if (ssEjerciciosActuales.some((x) => x.series.some((s) => s.numero_serie === r && !s.completada))) {
        ssVueltaActiva = r;
        break;
      }
    }
  }
  const ssGrupoKey = ssEsCiclo ? ssEjerciciosActuales.map((e) => e.id).join("|") : "";
  React.useEffect(() => {
    if (!ssEsCiclo || ssVueltaActiva === null) return;
    for (const item of ssEjerciciosActuales) {
      const itemSet = item.series.find((s) => s.numero_serie === ssVueltaActiva);
      if (!itemSet || itemSet.completada || isWarmup(itemSet.set_type)) continue;
      const key = `${item.id}-${itemSet.numero_serie}`;
      if (seriesTocadas.current.has(key)) continue;
      const itemEjId = item.ejercicio_id ?? item.id;
      const itemUltima = ultimaVez[itemEjId];
      const itemMarcas = marcas[itemEjId];
      const itemRef = itemUltima ? serieDeReferencia(itemUltima, itemSet.numero_serie) : null;
      const itemRm = calcular1RMHistorico({ ultimaVez: itemUltima, marcas: itemMarcas });
      const itemTargetReps =
        item.tipo_medicion === "TIEMPO"
          ? (item.tiempo_objetivo_segundos ??
              (parseInt(item.repeticiones_objetivo.replace(/\D/g, ""), 10) || 30))
          : parseDefaultReps(item.repeticiones_objetivo, itemSet.numero_serie);
      const itemRpe = obtenerRpeExplicitoParaSerie(item, itemSet.numero_serie);
      const itemPrec = resolverPrecargaSerie(item.series, itemSet, itemRef, {
        targetReps: itemTargetReps,
        rmHistorico: itemRm,
        rpeObjetivo: itemRpe,
        repeticionesObjetivo: item.repeticiones_objetivo,
        tipoMedicion: item.tipo_medicion,
      });
      if (itemPrec !== null) {
        seriesTocadas.current.add(key);
        updateSetField(item.id, itemSet.numero_serie, "peso_kg", itemPrec.peso_kg);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ssGrupoKey, ssVueltaActiva, ultimaVez, marcas]);

  const tiempoObjetivo =
    currentExercise?.tipo_medicion === "TIEMPO"
      ? (currentExercise.tiempo_objetivo_segundos ??
         (parseInt(currentExercise.repeticiones_objetivo.replace(/\D/g, ""), 10) || 30))
      : 0;

  // Sincronizar temporizador de ejercicio por tiempo al cambiar de ejercicio o de serie (GOZS-361)
  React.useEffect(() => {
    if (currentExercise?.tipo_medicion === "TIEMPO") {
      const t =
        currentExercise.tiempo_objetivo_segundos ??
        (parseInt(currentExercise.repeticiones_objetivo.replace(/\D/g, ""), 10) || 30);
      setTiempoCountdown(t);
      setTimerTiempoActivo(false);
      setTimerTiempoPausado(false);
      setTimerTiempoCompletado(false);
    }
  }, [
    currentExercise?.id,
    currentExercise?.tipo_medicion,
    currentExercise?.tiempo_objetivo_segundos,
    currentExercise?.repeticiones_objetivo,
    serie?.numero_serie,
  ]);

  // Cronómetro regresivo para ejercicios por tiempo con alertas sonoras y hápticas (GOZS-361)
  React.useEffect(() => {
    if (!timerTiempoActivo || timerTiempoPausado) return;

    if (tiempoCountdown <= 0) {
      setTimerTiempoActivo(false);
      setTimerTiempoCompletado(true);
      playRestTimerAlert();
      triggerHapticVibration([300, 150, 300]);
      return;
    }

    const interval = setInterval(() => {
      setTiempoCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setTimerTiempoActivo(false);
          setTimerTiempoCompletado(true);
          playRestTimerAlert();
          triggerHapticVibration([300, 150, 300]);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [timerTiempoActivo, timerTiempoPausado, tiempoCountdown]);

  const checkPlausibilityForExercise = (
    exercise: LiveWorkoutExercise,
    setObj: LiveWorkoutExercise["series"][number],
    peso: number,
    reps: number,
    confirmarAtipica: boolean,
    opts?: { isSuperserie?: boolean },
  ): boolean => {
    if (confirmarAtipica) return true;
    const num = setObj.numero_serie;
    const ejId = exercise.ejercicio_id ?? exercise.id;

    const prevPesos: number[] = [];
    if (ultimaVez[ejId]?.series) {
      for (const s of ultimaVez[ejId].series) {
        if (typeof s.peso_kg === "number") prevPesos.push(s.peso_kg);
      }
    }
    for (const s of exercise.series) {
      if (s.completada && typeof s.peso_kg === "number" && s.numero_serie !== num) {
        prevPesos.push(s.peso_kg);
      }
    }
    if (prevPesos.length === 0 && marcas[ejId]?.frontera) {
      for (const f of marcas[ejId].frontera) {
        if (typeof f.peso_kg === "number") prevPesos.push(f.peso_kg);
      }
    }

    let ultPeso: number | null = null;
    const prevCompletadasHoy = exercise.series.filter(
      (s) => s.completada && s.numero_serie < num,
    );
    if (prevCompletadasHoy.length > 0) {
      ultPeso = prevCompletadasHoy[prevCompletadasHoy.length - 1]!.peso_kg;
    } else if (ultimaVez[ejId]?.series?.length) {
      const ref = serieDeReferencia(ultimaVez[ejId]!, num);
      ultPeso = ref ? ref.peso_kg : ultimaVez[ejId]!.series[ultimaVez[ejId]!.series.length - 1]!.peso_kg;
    } else if (typeof setObj.last_session_weight_kg === "number" && setObj.last_session_weight_kg > 0) {
      ultPeso = setObj.last_session_weight_kg;
    }

    const seriesHoyValidas = exercise.series.filter(
      (s) =>
        s.completada &&
        !s.atipica &&
        !isWarmup(s.set_type) &&
        s.numero_serie !== num &&
        typeof s.peso_kg === "number" &&
        s.peso_kg > 0 &&
        s.reps_hechas >= 1,
    );
    const rmHistorico = calcular1RMHistorico({
      ultimaVez: ultimaVez[ejId],
      marcas: marcas[ejId],
      series: seriesHoyValidas,
    });
    const rpeObjetivo = obtenerRpeExplicitoParaSerie(exercise, num);

    const evalRes = evaluarPlausibilidadSerie({
      peso,
      reps,
      rpe: setObj.rpe_real,
      historialPesos: prevPesos,
      ultimoPeso: ultPeso,
      rmHistorico,
      rpeObjetivo,
      musculos: exercise.musculos_principales,
      nombreEjercicio: exercise.nombre,
    });

    if (evalRes.estado === "bloqueado") {
      setPlausibilityError(evalRes.error);
      return false;
    }

    if (evalRes.estado === "requiere_confirmacion") {
      pendingAtipicaAlConfirmarRef.current = evalRes.esAtipicaAlConfirmar;
      setAtypicalPrompt({
        encabezado: evalRes.encabezado,
        mensaje: evalRes.mensaje,
        peso: evalRes.peso,
        reps: evalRes.reps,
        zona: evalRes.zona,
        esAtipicaAlConfirmar: evalRes.esAtipicaAlConfirmar,
        isSuperserie: opts?.isSuperserie,
        exerciseName: opts?.isSuperserie ? exercise.nombre : undefined,
      });
      return false;
    }

    return true;
  };

  const checkPlausibilityBeforeRegister = (peso: number, reps: number, confirmarAtipica: boolean): boolean => {
    if (!currentExercise || !currentSet || confirmarAtipica) return true;
    return checkPlausibilityForExercise(currentExercise, currentSet, peso, reps, confirmarAtipica);
  };

  // Registrar serie actual (con override opcional para payload unilateral)
  const handleRegistrarSerie = (
    confirmarAtipica = false,
    override?: { pesoKg: number; reps: number },
  ) => {
    if (!currentExercise || !currentSet || ejercicioEstaBloqueado) return;
    setPlausibilityError(null);

    const num = currentSet.numero_serie;
    const peso = override ? override.pesoKg : currentSet.peso_kg;
    const reps = override
      ? override.reps
      : currentExercise.tipo_medicion === "TIEMPO" && (!currentSet.reps_hechas || currentSet.reps_hechas === 0)
        ? tiempoObjetivo
        : currentSet.reps_hechas;
    const setType = currentSet.set_type;
    const ejId = currentExercise.ejercicio_id ?? currentExercise.id;

    if (!override && !checkPlausibilityBeforeRegister(peso, reps, confirmarAtipica)) {
      return;
    }

    if (override) {
      updateSetField(currentExercise.id, num, "peso_kg", peso);
      updateSetField(currentExercise.id, num, "reps_hechas", reps);
    }

    const esAtipica = confirmarAtipica ? pendingAtipicaAlConfirmarRef.current : false;
    if (confirmarAtipica) {
      pendingAtipicaAlConfirmarRef.current = true;
    }
    const serieCandidata = { peso_kg: peso, reps_hechas: reps, set_type: setType, atipica: esAtipica };
    const resultado = esNuevoRecord(serieCandidata, marcas[ejId] ?? null);

    const isLastSetOfWorkout = completedSetsCount + 1 === totalSets && totalSets > 0;

    registroHechoRef.current = true;
    completeSet(currentExercise.id, num, esAtipica);
    triggerHapticVibration(30);
    if (!esAtipica) {
      registrarSerieEnMarcas(ejId, serieCandidata);
    }

    if (resultado.esRecord && !esAtipica) {
      triggerHapticVibration([60, 40, 60]);
      setOptimisticBanner({
        setNumber: num,
        pesoKg: peso,
        reps,
        record: { resultado, exerciseName: currentExercise.nombre, peso_kg: peso, reps_hechas: reps },
      });
      registrarRecordSesion(`${currentExercise.id}-${num}`, {
        exerciseName: currentExercise.nombre,
        peso_kg: peso,
        reps_hechas: reps,
        tipo: resultado.tipo,
        epley_kg: resultado.epley_kg,
        delta_epley_kg: resultado.delta_epley_kg,
        numero_serie: num,
      });
    } else {
      setOptimisticBanner({ setNumber: num, pesoKg: peso, reps });
    }

    if (isLastSetOfWorkout) {
      void handleTerminarEntrenamiento();
    } else {
      const { nextExerciseId, shouldTransition } = findNextExerciseInWorkout(
        currentSession,
        currentExercise,
        num,
      );
      if (nextExerciseId) {
        setSelectedExerciseId(nextExerciseId);
        if (ejercicioAbiertoId !== null) {
          setEjercicioAbiertoId(nextExerciseId);
        }
        if (shouldTransition) {
          ejecutarTransicionVisual(nextExerciseId);
        }
      }

      const nextExObj = nextExerciseId
        ? currentSession.ejercicios.find((e) => e.id === nextExerciseId)
        : undefined;
      const timerActiveNow = useAthleteStore.getState().restTimer.isActive;
      if (resultado.esRecord && !esAtipica) {
        setToastSesion({
          mensaje: `Nuevo récord en ${currentExercise.nombre}`,
          tipo: "rec",
        });
      } else if (
        currentExercise.es_superserie &&
        nextExObj &&
        nextExObj.id !== currentExercise.id &&
        !timerActiveNow
      ) {
        setToastSesion({
          mensaje: `Biserie, sin descanso: ${nextExObj.nombre}`,
          tipo: "neutral",
        });
      } else if (mostrarTimerDescanso === false) {
        const targetName = nextExObj?.nombre ?? currentExercise.nombre;
        const nextSetNum = nextExObj && nextExObj.id !== currentExercise.id ? 1 : num + 1;
        setToastSesion({
          mensaje: `Serie guardada. Sigue: ${targetName} · Serie ${nextSetNum}`,
          tipo: "ok",
        });
      }
    }
  };

  // Flujo unilateral: registra un lado en UI y solo envía 1 serie al store al completar D e I
  const handleRegistrarUnilateral = (confirmarAtipica = false) => {
    if (!currentExercise || !currentSet || ejercicioEstaBloqueado) return;
    setPlausibilityError(null);

    const peso = currentSet.peso_kg;
    const reps = currentSet.reps_hechas;
    if (!checkPlausibilityBeforeRegister(peso, reps, confirmarAtipica)) {
      return;
    }

    const res = resolverPasoUnilateral(uniSide, uniPend, { kg: peso, reps });
    if (!res.completed) {
      setUniPend(res.nextPend);
      setUniSide(res.nextSide);
      setToastSesion({ mensaje: res.toastMensaje, tipo: "ok" });
      return;
    }

    const num = currentSet.numero_serie;
    setUniLogs((prev) => ({
      ...prev,
      [`${currentExercise.id}-${num}`]: res.pair,
    }));
    setUniPend(res.nextPend);
    setUniSide(res.nextSide);
    handleRegistrarSerie(confirmarAtipica, res.payload);
  };

  // Registro unilateral en un paso (mismo peso ambos lados o D/I separados en la misma serie)
  const handleRegistrarParUnilateral = (
    par: { D: UniEntry; I: UniEntry },
    confirmarAtipica = false,
  ) => {
    if (!currentExercise || !currentSet || ejercicioEstaBloqueado) return;
    setPlausibilityError(null);

    const pesoRefMax = Math.max(par.D.kg, par.I.kg);
    const repsRef = Math.max(par.D.reps, par.I.reps);
    const pesoParaValidar =
      Math.min(par.D.kg, par.I.kg) < 0 ? Math.min(par.D.kg, par.I.kg) : pesoRefMax;
    const repsParaValidar =
      Math.min(par.D.reps, par.I.reps) < 0
        ? Math.min(par.D.reps, par.I.reps)
        : !Number.isInteger(par.I.reps)
          ? par.I.reps
          : !Number.isInteger(par.D.reps)
            ? par.D.reps
            : repsRef;
    if (!checkPlausibilityBeforeRegister(pesoParaValidar, repsParaValidar, confirmarAtipica)) {
      return;
    }

    const num = currentSet.numero_serie;
    setUniLogs((prev) => ({
      ...prev,
      [`${currentExercise.id}-${num}`]: par,
    }));
    setUniPend({ D: null, I: null });
    setUniSide("D");
    handleRegistrarSerie(confirmarAtipica, { pesoKg: pesoRefMax, reps: repsRef });
  };

  // Registro unificado de una vuelta completa de Superserie (dispara un único descanso al final del ciclo)
  const handleRegistrarVueltaSuperserie = (
    grupoEjercicios: LiveWorkoutExercise[],
    roundNumber: number,
    entradas: Record<
      string,
      {
        pesoKg: number;
        reps: number;
        parUni?: { D: UniEntry; I: UniEntry };
      }
    >,
    confirmarAtipica = false,
  ) => {
    setPlausibilityError(null);
    const pendientes = grupoEjercicios.filter((ex) => {
      if (ejercicioBloqueado(ex.id, currentSession.molestias ?? [])) return false;
      const st = ex.series.find((s) => s.numero_serie === roundNumber);
      return Boolean(st && !st.completada);
    });
    if (pendientes.length === 0) return;

    // Validar plausibilidad de toda la vuelta antes de mutar ninguna serie (atómico)
    for (const ex of pendientes) {
      const st = ex.series.find((s) => s.numero_serie === roundNumber);
      if (!st) continue;
      const ent = entradas[ex.id];
      const pesoBase = ent ? ent.pesoKg : st.peso_kg;
      const repsBase = ent ? ent.reps : st.reps_hechas;
      const pesoParaValidar = ent?.parUni
        ? Math.min(ent.parUni.D.kg, ent.parUni.I.kg) < 0
          ? Math.min(ent.parUni.D.kg, ent.parUni.I.kg)
          : Math.max(pesoBase, ent.parUni.D.kg, ent.parUni.I.kg)
        : pesoBase;
      const repsParaValidar = ent?.parUni
        ? Math.min(ent.parUni.D.reps, ent.parUni.I.reps) < 0
          ? Math.min(ent.parUni.D.reps, ent.parUni.I.reps)
          : !Number.isInteger(ent.parUni.I.reps)
            ? ent.parUni.I.reps
            : !Number.isInteger(ent.parUni.D.reps)
              ? ent.parUni.D.reps
              : Math.max(repsBase, ent.parUni.D.reps, ent.parUni.I.reps)
        : repsBase;
      if (
        !checkPlausibilityForExercise(ex, st, pesoParaValidar, repsParaValidar, confirmarAtipica, {
          isSuperserie: true,
        })
      ) {
        return;
      }
    }

    setAtypicalPrompt(null);
    const esAtipica = confirmarAtipica ? pendingAtipicaAlConfirmarRef.current : false;
    if (confirmarAtipica) {
      pendingAtipicaAlConfirmarRef.current = true;
    }
    const nuevosUniLogs: Record<string, { D: UniEntry; I: UniEntry }> = {};
    let huboRecord = false;
    let primerRecord: {
      resultado: ResultadoRecord;
      exerciseName: string;
      peso_kg: number;
      reps_hechas: number;
    } | null = null;

    for (const ex of pendientes) {
      const st = ex.series.find((s) => s.numero_serie === roundNumber);
      if (!st) continue;
      const ent = entradas[ex.id];
      const peso = ent ? ent.pesoKg : st.peso_kg;
      const reps = ent?.parUni
        ? Math.max(ent.reps, ent.parUni.D.reps, ent.parUni.I.reps)
        : ent
          ? ent.reps
          : st.reps_hechas;
      updateSetField(ex.id, roundNumber, "peso_kg", peso);
      updateSetField(ex.id, roundNumber, "reps_hechas", reps);

      if (ent?.parUni) {
        nuevosUniLogs[`${ex.id}-${roundNumber}`] = ent.parUni;
      }

      const ejId = ex.ejercicio_id ?? ex.id;
      const serieCandidata = { peso_kg: peso, reps_hechas: reps, set_type: st.set_type, atipica: esAtipica };
      const resultado = esNuevoRecord(serieCandidata, marcas[ejId] ?? null);

      registroHechoRef.current = true;
      completeSet(ex.id, roundNumber, esAtipica);
      if (!esAtipica) {
        registrarSerieEnMarcas(ejId, serieCandidata);
      }

      if (resultado.esRecord && !esAtipica) {
        huboRecord = true;
        if (!primerRecord) {
          primerRecord = {
            resultado,
            exerciseName: ex.nombre,
            peso_kg: peso,
            reps_hechas: reps,
          };
        }
        registrarRecordSesion(`${ex.id}-${roundNumber}`, {
          exerciseName: ex.nombre,
          peso_kg: peso,
          reps_hechas: reps,
          tipo: resultado.tipo,
          epley_kg: resultado.epley_kg,
          delta_epley_kg: resultado.delta_epley_kg,
          numero_serie: roundNumber,
        });
      }
    }

    if (primerRecord) {
      setOptimisticBanner({
        setNumber: roundNumber,
        pesoKg: primerRecord.peso_kg,
        reps: primerRecord.reps_hechas,
        record: primerRecord,
      });
    } else {
      setOptimisticBanner(null);
    }

    if (Object.keys(nuevosUniLogs).length > 0) {
      setUniLogs((prev) => ({ ...prev, ...nuevosUniLogs }));
    }

    triggerHapticVibration(huboRecord ? [60, 40, 60] : 30);

    const quedaAlgoEnSesion = useAthleteStore
      .getState()
      .currentSession.ejercicios.some((e) => e.series.some((s) => !s.completada));

    if (!quedaAlgoEnSesion) {
      void handleTerminarEntrenamiento();
      return;
    }

    if (huboRecord && primerRecord) {
      setToastSesion({ mensaje: `Nuevo récord en ${primerRecord.exerciseName}`, tipo: "rec" });
    } else if (mostrarTimerDescanso === false) {
      setToastSesion({ mensaje: `Vuelta ${roundNumber} guardada.`, tipo: "ok" });
    }
  };

  const handleAdjustPeso = (delta: number) => {
    if (!currentExercise || !currentSet) return;
    seriesTocadas.current.add(`${currentExercise.id}-${currentSet.numero_serie}`);
    const newWeight = Math.max(0, currentSet.peso_kg + delta);
    updateSetField(currentExercise.id, currentSet.numero_serie, "peso_kg", newWeight);
  };

  const handleAdjustReps = (delta: number) => {
    if (!currentExercise || !currentSet) return;
    seriesTocadas.current.add(`${currentExercise.id}-${currentSet.numero_serie}`);
    if (currentExercise.tipo_medicion === "TIEMPO") {
      const newReps = Math.max(1, currentSet.reps_hechas + delta);
      updateSetField(currentExercise.id, currentSet.numero_serie, "reps_hechas", newReps);
      return;
    }
    // Rango "/" (8/12) es informativo: se registra lo que realmente se hizo, desde 1 y sin tope (GOZS-1062)
    const newReps = Math.max(1, currentSet.reps_hechas + delta);
    updateSetField(currentExercise.id, currentSet.numero_serie, "reps_hechas", newReps);
  };

  const handleDirectUpdatePeso = (val: number) => {
    if (!currentExercise || !currentSet) return;
    seriesTocadas.current.add(`${currentExercise.id}-${currentSet.numero_serie}`);
    updateSetField(currentExercise.id, currentSet.numero_serie, "peso_kg", Math.max(0, val));
  };

  const handleDirectUpdateReps = (val: number) => {
    if (!currentExercise || !currentSet) return;
    seriesTocadas.current.add(`${currentExercise.id}-${currentSet.numero_serie}`);
    updateSetField(currentExercise.id, currentSet.numero_serie, "reps_hechas", Math.max(0, val));
  };

  // Corrección de una serie ya registrada desde la hoja compartida "Corregir serie" (GOZS-957 / GH #794).
  const validarEdicionSerie = (peso: number, reps: number): ValidacionCorreccion => {
    if (!editingSet) return { estado: "valido" };
    const ej = currentSession.ejercicios.find((e) => e.id === editingSet.exerciseId);
    if (ej?.tipo_medicion === "TIEMPO") {
      return Number.isInteger(reps) && reps > 0 && reps <= 3600
        ? { estado: "valido" }
        : { estado: "bloqueado", error: "Los segundos deben ser un número entero entre 1 y 3600" };
    }
    const ejId = ej?.ejercicio_id ?? editingSet.exerciseId;
    const prevPesos = (ultimaVez[ejId]?.series ?? []).map((s) => s.peso_kg);
    const rmHistorico = calcular1RMHistorico({
      ultimaVez: ultimaVez[ejId],
      marcas: marcas[ejId],
    });
    const rpeObjetivo = ej ? obtenerRpeExplicitoParaSerie(ej, editingSet.setNumber) : null;
    const evalRes = evaluarPlausibilidadSerie({
      peso,
      reps,
      historialPesos: prevPesos,
      rmHistorico,
      rpeObjetivo,
      musculos: ej?.musculos_principales,
      nombreEjercicio: ej?.nombre,
    });
    return evalRes.estado === "valido" ? { estado: "valido" } : evalRes;
  };

  const handleSaveEdit = (pesoKg: number, reps: number, marcarAtipica = false) => {
    if (!editingSet) return;
    const { exerciseId, setNumber } = editingSet;
    const esAtipica = Boolean(marcarAtipica);
    const ej = currentSession.ejercicios.find((e) => e.id === exerciseId);
    const setObj = ej?.series.find((s) => s.numero_serie === setNumber);
    const ejId = ej?.ejercicio_id ?? exerciseId;
    const serieCandidata = {
      peso_kg: pesoKg,
      reps_hechas: reps,
      set_type: setObj?.set_type,
      atipica: esAtipica,
    };
    const resultado = !esAtipica && ej ? esNuevoRecord(serieCandidata, marcas[ejId] ?? null) : null;

    editCompletedSet(exerciseId, setNumber, pesoKg, reps, esAtipica);
    if (!esAtipica && (marcas[ejId] || ultimaVez[ejId])) {
      registrarSerieEnMarcas(ejId, serieCandidata);
    }

    // Unilateral: el par D/I mostrado queda reemplazado por el valor corregido (único en el modelo).
    setUniLogs((prev) => {
      const key = `${exerciseId}-${setNumber}`;
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

    if (resultado?.esRecord && ej) {
      triggerHapticVibration([60, 40, 60]);
      setOptimisticBanner({
        setNumber,
        pesoKg,
        reps,
        record: { resultado, exerciseName: ej.nombre, peso_kg: pesoKg, reps_hechas: reps },
      });
      registrarRecordSesion(`${exerciseId}-${setNumber}`, {
        exerciseName: ej.nombre,
        peso_kg: pesoKg,
        reps_hechas: reps,
        tipo: resultado.tipo,
        epley_kg: resultado.epley_kg,
        delta_epley_kg: resultado.delta_epley_kg,
        numero_serie: setNumber,
      });
      setToastSesion({
        mensaje: `Nuevo récord en ${ej.nombre}`,
        tipo: "rec",
      });
    } else {
      setOptimisticBanner({ setNumber, pesoKg, reps });
    }
    setEditingSet(null);
  };

  const handleTerminarEntrenamiento = async () => {
    // Guard síncrono: un doble toque o la auto-finalización no abren otra corrida.
    if (finishingRef.current) return;
    finishingRef.current = true;
    setIsFinishing(true);
    try {
      const conSenal = haySenal();
      // Primero se guarda local (y se encola la cabecera duradera). Con señal no se
      // recarga miProgreso acá: lo hace syncSessionToSupabase al confirmar el guardado.
      if (diaActivoId) {
        marcarDiaCompletado(diaActivoId, { omitirRecargaProgreso: conSenal });
      }
      const syncPromise = syncSessionToSupabase().then(
        (res) => {
          // Fallo de red/timeout con señal: la cola reintenta con backoff en segundo plano.
          if (!res.success && haySenal()) void useOfflineQueueStore.getState().flushQueue();
        },
        () => undefined,
      );
      // Sin señal el cierre se abre al instante (0 ms). Con señal se espera como máximo
      // 1.200 ms (1,2 s); si la red tarda más, el guardado sigue en segundo plano.
      if (conSenal) await esperarConTope(syncPromise, SOFT_TIMEOUT_CIERRE_MS);
    } finally {
      finishingRef.current = false;
      setIsFinishing(false);
    }
    setWorkoutFinished(true);
    setShowCelebrationModal(true);
  };

  const cleanDiaTitle = React.useMemo(() => {
    const raw = currentSession.nombre_rutina || "";
    const parts = raw.split(":");
    if (parts.length > 1) {
      return parts.slice(1).join(":").trim();
    }
    return raw;
  }, [currentSession.nombre_rutina]);

  const isAllWorkoutCompleted = completedSetsCount === totalSets && totalSets > 0;

  const duracionGuardadaHistorial = historialSesiones?.find(
    (h) => h.sesion.id === currentSession.id,
  )?.sesion.duracion_minutos;
  const duracionCierreMinutos =
    typeof duracionGuardadaHistorial === "number" && Number.isFinite(duracionGuardadaHistorial)
      ? Math.min(MAX_DURACION_SESION_MIN, Math.max(1, Math.round(duracionGuardadaHistorial)))
      : (calcularDuracionMinutos(
          sessionStartedAt ?? sessionStartTimeRef.current,
          currentSession,
        ) ?? 1);

  return {
    currentSession,
    rpeValidationError,
    clearRpeValidationError,
    rpeReminderNotification,
    clearRpeReminderNotification,
    updateSetField,
    updateSetType,
    reportPainForSet,
    attachVideoForSet,
    applyWarmupSetsToExercise,
    registerWarmupSet,
    completeSet,
    uncompleteSet,
    editCompletedSet,
    deleteCompletedSet,
    resetSessionToDefaults,
    nivelVistaAlumno,
    setNivelVistaAlumno,
    vistaElegidaPorAlumno,
    vistaRecomendadaCoach,
    usarVistaRecomendada,
    pasoIncrementoPeso,
    setPasoIncrementoPeso,
    colapsarRutina,
    setColapsarRutina,
    mostrarTimerDescanso,
    setMostrarTimerDescanso,
    cuestionarioInicial,
    stopProtocolActive,
    setStopProtocolActive,
    reportarMolestia,
    syncSessionToSupabase,
    diaActivoId,
    sessionStartedAt,
    ejercicioAbiertoId,
    setEjercicioAbiertoId,
    setCierreAbierto,
    setCuestionarioAbierto,
    volverAlInicio,
    marcarDiaCompletado,
    sesionesCompletadas,
    historialSesiones,
    ultimaVez,
    cargandoUltimaVez,
    cargarUltimaVez,
    cargarMiProgreso,
    planAlumno,
    marcas,
    registrarSerieEnMarcas,
    nombrePreferido,
    guardarNombrePreferido,
    setToastSesion,
    isSimpleView,
    recomendadaTexto,
    tieneVistaDistinta,
    pasoPeso,
    activeTab,
    setActiveTab,
    workoutTab,
    setWorkoutTab,
    isSettingsOpen,
    setIsSettingsOpen,
    rutinaDesplegadaManual,
    setRutinaDesplegadaManual,
    optimisticBanner,
    setOptimisticBanner,
    seriesRecord,
    uniSide,
    setUniSide,
    uniPend,
    uniLogs,
    selectedExerciseId,
    setSelectedExerciseId,
    highlightedExerciseId,
    tiempoCountdown,
    setTiempoCountdown,
    timerTiempoActivo,
    setTimerTiempoActivo,
    timerTiempoPausado,
    setTimerTiempoPausado,
    timerTiempoCompletado,
    setTimerTiempoCompletado,
    editingSet,
    setEditingSet,
    isFinishing,
    workoutFinished,
    plausibilityError,
    setPlausibilityError,
    atypicalPrompt,
    setAtypicalPrompt,
    atypicalDialogRef,
    showCelebrationModal,
    setShowCelebrationModal,
    sessionPRs,
    sessionStartTimeRef,
    duracionCierreMinutos,
    videoExercise,
    setVideoExercise,
    notesExercise,
    setNotesExercise,
    warmupModalExercise,
    setWarmupModalExercise,
    painModalData,
    setPainModalData,
    avisoMolestia,
    ejercicioEstaBloqueado,
    stopTimer,
    videoUploadModalData,
    setVideoUploadModalData,
    syncError,
    clearSyncError,
    isOnline,
    pendingEvents,
    totalSets,
    completedSetsCount,
    completedExercisesCount,
    totalExercises,
    progressPercent,
    totalVolumeKg,
    effectiveVolumeKg,
    firstIncompleteExercise,
    currentSet,
    currentExercise,
    currentExerciseIndex,
    latestUnreadStaffMessage,
    setAthleteChatOpen,
    pendingRpeExercise,
    ejercicio,
    serie,
    repRange,
    sugerencia,
    seriesTocadas,
    tiempoObjetivo,
    ejecutarTransicionVisual,
    isSaving,
    handleRegistrarSerie: (...args: Parameters<typeof handleRegistrarSerie>) => {
      candadoRegistroRef.current!.ejecutar(() => conRegistro(() => handleRegistrarSerie(...args)));
    },
    handleRegistrarUnilateral: (...args: Parameters<typeof handleRegistrarUnilateral>) => {
      candadoRegistroRef.current!.ejecutar(() => conRegistro(() => handleRegistrarUnilateral(...args)));
    },
    handleRegistrarParUnilateral: (...args: Parameters<typeof handleRegistrarParUnilateral>) => {
      candadoRegistroRef.current!.ejecutar(() => conRegistro(() => handleRegistrarParUnilateral(...args)));
    },
    handleRegistrarVueltaSuperserie: (...args: Parameters<typeof handleRegistrarVueltaSuperserie>) => {
      candadoRegistroRef.current!.ejecutar(() => conRegistro(() => handleRegistrarVueltaSuperserie(...args)));
    },
    handleAdjustPeso,
    handleAdjustReps,
    handleDirectUpdatePeso,
    handleDirectUpdateReps,
    validarEdicionSerie,
    handleSaveEdit,
    handleTerminarEntrenamiento,
    cleanDiaTitle,
    isAllWorkoutCompleted,
  };
}
