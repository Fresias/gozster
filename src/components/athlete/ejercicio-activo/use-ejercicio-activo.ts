// Hook de Ejercicio activo — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { obtenerRpeExplicitoParaSerie, useLiveWorkout } from "@/components/athlete/use-live-workout";
import { calcularSeriesAproximacion, esEjercicioAislamiento } from "@/lib/aproximacion-pr";
import { serieDeReferencia } from "@/lib/historial-ejercicio";
import { esEscrituraDatosSaludBloqueada } from "@/lib/legal/consentimiento-datos";
import { isDropset, isWarmup } from "@/lib/serie-tipo";
import { calcularProgresoVueltasSuperserie } from "@/lib/superserie-vueltas";
import { useAthleteStore } from "@/store/use-athlete-store";
import { campoVacio, crearCandadoRegistro, discosPorLado, draftRepsInvalido, DURACION_FEEDBACK_SERIE_MS, formatearObjetivoSerie } from "./helpers";

/** Estado, efectos y derivados de Ejercicio activo; `null` cuando no hay ejercicio abierto. */
export function useEjercicioActivo() {
  const consentimientoDatos = useAthleteStore((s) => s.consentimientoDatos);
  const consentimientoDatosCargado = useAthleteStore((s) => s.consentimientoDatosCargado);
  const setConsentimientoModalAbierto = useAthleteStore((s) => s.setConsentimientoModalAbierto);
  const datosSaludBloqueados = esEscrituraDatosSaludBloqueada({
    consentimientoDatos,
    consentimientoDatosCargado,
  });
  const {
    currentSession,
    updateSetField,
    applyWarmupSetsToExercise,
    registerWarmupSet,
    reportPainForSet,
    attachVideoForSet,
    reportarMolestia,
    isSimpleView,
    pasoPeso,
    setEjercicioAbiertoId,
    setSelectedExerciseId,
    volverAlInicio,
    ultimaVez,
    cargandoUltimaVez,
    sesionesCompletadas,
    planAlumno,
    seriesRecord,
    optimisticBanner,
    setOptimisticBanner,
    uniLogs,
    sessionPRs,
    duracionCierreMinutos,
    sessionStartedAt,
    isOnline,
    syncError,
    clearSyncError,
    atypicalPrompt,
    setAtypicalPrompt,
    plausibilityError,
    setPlausibilityError,
    showCelebrationModal,
    setShowCelebrationModal,
    videoExercise,
    setVideoExercise,
    notesExercise,
    setNotesExercise,
    painModalData,
    setPainModalData,
    avisoMolestia,
    ejercicioEstaBloqueado,
    stopTimer,
    videoUploadModalData,
    setVideoUploadModalData,
    tiempoCountdown,
    setTiempoCountdown,
    timerTiempoActivo,
    setTimerTiempoActivo,
    timerTiempoPausado,
    setTimerTiempoPausado,
    timerTiempoCompletado,
    setTimerTiempoCompletado,
    tiempoObjetivo,
    totalSets,
    completedSetsCount,
    totalVolumeKg,
    currentExercise,
    currentExerciseIndex,
    serie,
    repRange,
    sugerencia,
    seriesTocadas,
    handleRegistrarSerie,
    handleRegistrarParUnilateral,
    handleRegistrarVueltaSuperserie,
    handleAdjustPeso,
    handleAdjustReps,
    handleDirectUpdatePeso,
    handleDirectUpdateReps,
    editingSet,
    setEditingSet,
    validarEdicionSerie,
    handleSaveEdit,
    handleTerminarEntrenamiento,
    isFinishing,
    cleanDiaTitle,
    isAllWorkoutCompleted,
    firstIncompleteExercise,
    setCierreAbierto,
    setToastSesion,
    nombrePreferido,
    rpeValidationError,
    rpeValidationExId,
    clearRpeValidationError,
  } = useLiveWorkout();

  const adjuntarVideoASerie = useAthleteStore((s) => s.adjuntarVideoASerie);
  const quitarVideoDeSerie = useAthleteStore((s) => s.quitarVideoDeSerie);
  const reintentarVideoDeSerie = useAthleteStore((s) => s.reintentarVideoDeSerie);

  const [ssTooltipOpen, setSsTooltipOpen] = React.useState(false);
  const [rpeAyuda, setRpeAyuda] = React.useState(false);
  const [rpeSheetSS, setRpeSheetSS] = React.useState<{
    exId: string;
    nombre: string;
    num: number;
    valor: number;
    objetivo: number | null;
  } | null>(null);
  const [aproxSaltada, setAproxSaltada] = React.useState<Record<string, boolean>>({});
  const [aproxHechasPorEj, setAproxHechasPorEj] = React.useState<Record<string, boolean[]>>({});
  const [barra, setBarra] = React.useState("olimpica");
  const [barraKg, setBarraKg] = React.useState(20);
  const [pesoDraft, setPesoDraft] = React.useState<string | null>(null);
  const [barraDraft, setBarraDraft] = React.useState<string | null>(null);
  const [segundos, setSegundos] = React.useState<number>(() =>
    sessionStartedAt ? Math.max(0, Math.floor((Date.now() - sessionStartedAt) / 1000)) : 0,
  );
  const [uniSplit, setUniSplit] = React.useState(false);
  const [uniIzqKg, setUniIzqKg] = React.useState<number>(0);
  const [uniIzqReps, setUniIzqReps] = React.useState<number>(10);
  const [uniIzqDraft, setUniIzqDraft] = React.useState<string | null>(null);
  const [ssSplitByEx, setSsSplitByEx] = React.useState<Record<string, boolean>>({});
  const [ssIzqByEx, setSsIzqByEx] = React.useState<Record<string, { kg: number; reps: number }>>({});
  // GOZS-1096 C2 + GOZS-1105: drafts de peso y reps editables en la tarjeta de Superserie (clave `${ejId}-${serie}-${lado}`).
  const [ssPesoDraft, setSsPesoDraft] = React.useState<Record<string, string>>({});
  const [ssRepsDraft, setSsRepsDraft] = React.useState<Record<string, string>>({});
  const [repsVacio, setRepsVacio] = React.useState(false);
  const [conCandado] = React.useState(() => crearCandadoRegistro());
  const [justLogged, setJustLogged] = React.useState(false);
  const justLoggedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (justLoggedTimerRef.current) clearTimeout(justLoggedTimerRef.current);
    };
  }, []);

  const ejecutarRegistroConFeedback = React.useCallback(
    (accion: () => void) => {
      if (justLogged) return;
      const contarCompletadas = () =>
        useAthleteStore
          .getState()
          .currentSession.ejercicios.reduce(
            (acc, item) => acc + item.series.filter((s) => s.completada).length,
            0,
          );
      const antes = contarCompletadas();
      const ejecutada = conCandado(accion);
      if (!ejecutada) return;
      const despues = contarCompletadas();
      if (despues > antes) {
        setJustLogged(true);
        if (justLoggedTimerRef.current) clearTimeout(justLoggedTimerRef.current);
        justLoggedTimerRef.current = setTimeout(() => {
          justLoggedTimerRef.current = null;
          setJustLogged(false);
        }, DURACION_FEEDBACK_SERIE_MS);
      }
    },
    [conCandado, justLogged],
  );

  React.useEffect(() => {
    setPesoDraft(null);
    setUniIzqDraft(null);
    setRepsVacio(false);
    if (serie) {
      setUniIzqKg(serie.peso_kg);
      setUniIzqReps(serie.reps_hechas);
    }
  }, [currentExercise?.id, serie?.numero_serie]);

  React.useEffect(() => {
    setCierreAbierto(showCelebrationModal);
    return () => setCierreAbierto(false);
  }, [showCelebrationModal, setCierreAbierto]);

  // Wake Lock (CP7): pantalla activa mientras la sesión está abierta, en silencio (sin chip).
  React.useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const pedir = async () => {
      try {
        const wl = (navigator as Navigator & {
          wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
        }).wakeLock;
        if (!wl) return;
        const l = await wl.request("screen");
        if (cancelled) {
          void l.release();
          return;
        }
        lock = l;
      } catch {
        // Sin Wake Lock la sesión sigue igual: no se informa al alumno.
      }
    };
    void pedir();
    const onVisible = () => {
      if (document.visibilityState === "visible" && !lock) void pedir();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock) void lock.release();
    };
  }, []);

  // Cronómetro de sesión.
  React.useEffect(() => {
    if (!sessionStartedAt) {
      setSegundos(0);
      return;
    }
    const update = () => {
      setSegundos(Math.max(0, Math.floor((Date.now() - sessionStartedAt) / 1000)));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [sessionStartedAt]);

  const ej = currentExercise;

  const volver = () => setEjercicioAbiertoId(null);

  if (!ej) return null;

  const esTiempo = ej.tipo_medicion === "TIEMPO";
  // GOZS-1700: Core/Movilidad sin peso se registra solo con reps (o tiempo): sin kilos ni D/I de carga.
  const sinKilos = !esTiempo && Boolean(ej.sin_kilos);
  const esDrop = isDropset(ej.tipo_serie) || (serie ? isDropset(serie.set_type) : false);
  const esUni = Boolean(ej.es_unilateral);
  const usaBarra = Boolean(ej.usa_barra); // GOZS-873: Aproximación y calculadora solo con barra libre
  const ssGrupo = ej.es_superserie ? ej.grupo_superserie || 1 : null;
  const ssEjercicios =
    ssGrupo !== null
      ? currentSession.ejercicios.filter(
          (x) => x.es_superserie && (x.grupo_superserie || 1) === ssGrupo,
        )
      : [];
  const esCicloSS = ssEjercicios.length >= 2;
  const progresoSS = esCicloSS ? calcularProgresoVueltasSuperserie(ssEjercicios) : { total: 0, hechas: 0 };
  const totalVueltasSS = progresoSS.total;
  const vueltasHechasSS = progresoSS.hechas;
  let vueltaActivaSS: number | null = null;
  if (esCicloSS) {
    for (let r = 1; r <= totalVueltasSS; r += 1) {
      const hayPendiente = ssEjercicios.some((x) =>
        x.series.some((s) => s.numero_serie === r && !s.completada),
      );
      if (hayPendiente) {
        vueltaActivaSS = r;
        break;
      }
    }
  }
  const completas = esCicloSS ? vueltaActivaSS === null : ej.series.every((s) => s.completada);
  const hechas = ej.series.filter((s) => s.completada);
  const tieneNotas = Boolean(ej.notas?.trim() || ej.comentario?.trim());
  const siguiente = esCicloSS
    ? currentSession.ejercicios.find(
        (x) =>
          (!x.es_superserie || (x.grupo_superserie || 1) !== ssGrupo) &&
          x.series.some((s) => !s.completada),
      ) ?? null
    : firstIncompleteExercise && firstIncompleteExercise.id !== ej.id
      ? firstIncompleteExercise
      : null;
  const ultima = ultimaVez[ej.ejercicio_id ?? ej.id];
  const refUltima = ultima && serie ? serieDeReferencia(ultima, serie.numero_serie) : null;
  const abierta = esCicloSS ? vueltaActivaSS !== null && !isAllWorkoutCompleted : Boolean(serie && !completas && !isAllWorkoutCompleted);

  // Aproximación en línea, calculada desde el peso de trabajo (D-20).
  const pesoTrabajo = ej.series.find((s) => !isWarmup(s.set_type))?.peso_kg || serie?.peso_kg || 0;
  const hayW = ej.series.some((s) => isWarmup(s.set_type));
  const mostrarAprox =
    usaBarra &&
    !esTiempo &&
    !esDrop &&
    !esUni &&
    !ej.es_superserie &&
    !esEjercicioAislamiento(ej.nombre) &&
    !hayW &&
    hechas.length === 0 &&
    pesoTrabajo >= 40 &&
    !aproxSaltada[ej.id];
  const filasAprox = mostrarAprox
    ? calcularSeriesAproximacion(pesoTrabajo, {
        rpeObjetivo: typeof ej.rpe_objetivo === "number" ? ej.rpe_objetivo : undefined,
        repeticionesObjetivo: ej.repeticiones_objetivo,
        pesoBarraKg: 20,
      })
    : [];

  const aproxHechas = aproxHechasPorEj[ej.id] ?? [false, false, false, false];
  const displayTiempo =
    !timerTiempoActivo && !timerTiempoPausado && !timerTiempoCompletado && tiempoCountdown === 0
      ? tiempoObjetivo
      : tiempoCountdown;
  const meta = formatearObjetivoSerie({
    repeticionesObjetivo: ej.repeticiones_objetivo,
    esTiempo,
    tiempoSegundos: ej.tiempo_objetivo_segundos ?? tiempoObjetivo,
    esUnilateral: esUni,
  });
  // GOZS-1096 B4: solo el RPE explícito del coach; nunca el fallback `|| 8` del store.
  const rpeObjetivo = !esTiempo && serie ? obtenerRpeExplicitoParaSerie(ej, serie.numero_serie) : null;

  const pesoWarn = Boolean(atypicalPrompt);
  // GOZS-1096 B3: Peso o Reps borrados bloquean el registro (nunca se registra el valor previo en silencio).
  const camposSerieVacios =
    campoVacio(pesoDraft) || repsVacio || (esUni && uniSplit && !esTiempo && !sinKilos && campoVacio(uniIzqDraft));
  const ssCamposInvalidos =
    esCicloSS &&
    ssEjercicios.some((item) =>
      ["U", "D", "I"].some(
        (lado) =>
          campoVacio(ssPesoDraft[`${item.id}-${vueltaActivaSS}-${lado}`]) ||
          draftRepsInvalido(ssRepsDraft[`${item.id}-${vueltaActivaSS}-${lado}`]),
      ),
    );
  const lastActiveSSId = esCicloSS
    ? [...ssEjercicios]
        .reverse()
        .find((item) => {
          const st = item.series.find((s) => s.numero_serie === vueltaActivaSS);
          return Boolean(st && !st.completada);
        })?.id ?? null
    : null;

  const t = serie && !isSimpleView && usaBarra ? discosPorLado(serie.peso_kg, barraKg) : null;

  return {
    rpeValidationError, rpeValidationExId, clearRpeValidationError,
    consentimientoDatos, consentimientoDatosCargado, setConsentimientoModalAbierto,
    datosSaludBloqueados, currentSession, updateSetField, applyWarmupSetsToExercise,
    registerWarmupSet, reportPainForSet, attachVideoForSet, reportarMolestia, isSimpleView,
    pasoPeso, setEjercicioAbiertoId, setSelectedExerciseId, volverAlInicio, ultimaVez,
    cargandoUltimaVez, sesionesCompletadas, planAlumno, seriesRecord, optimisticBanner,
    setOptimisticBanner, uniLogs, sessionPRs, duracionCierreMinutos, sessionStartedAt, isOnline,
    syncError, clearSyncError, atypicalPrompt, setAtypicalPrompt, plausibilityError,
    setPlausibilityError, showCelebrationModal, setShowCelebrationModal, videoExercise,
    setVideoExercise, notesExercise, setNotesExercise, painModalData, setPainModalData,
    avisoMolestia, ejercicioEstaBloqueado, stopTimer, videoUploadModalData,
    setVideoUploadModalData, tiempoCountdown, setTiempoCountdown, timerTiempoActivo,
    setTimerTiempoActivo, timerTiempoPausado, setTimerTiempoPausado, timerTiempoCompletado,
    setTimerTiempoCompletado, tiempoObjetivo, totalSets, completedSetsCount, totalVolumeKg,
    currentExercise, currentExerciseIndex, serie, repRange, sugerencia, seriesTocadas,
    handleRegistrarSerie, handleRegistrarParUnilateral, handleRegistrarVueltaSuperserie,
    handleAdjustPeso, handleAdjustReps, handleDirectUpdatePeso, handleDirectUpdateReps, editingSet,
    setEditingSet, validarEdicionSerie, handleSaveEdit, handleTerminarEntrenamiento, isFinishing,
    cleanDiaTitle, isAllWorkoutCompleted, firstIncompleteExercise, setCierreAbierto,
    setToastSesion, nombrePreferido, adjuntarVideoASerie, quitarVideoDeSerie,
    reintentarVideoDeSerie, ssTooltipOpen, setSsTooltipOpen, rpeAyuda, setRpeAyuda, rpeSheetSS,
    setRpeSheetSS, aproxSaltada, setAproxSaltada, aproxHechasPorEj, setAproxHechasPorEj, barra,
    setBarra, barraKg, setBarraKg, pesoDraft, setPesoDraft, barraDraft, setBarraDraft, segundos,
    setSegundos, uniSplit: uniSplit && !sinKilos, setUniSplit, uniIzqKg, setUniIzqKg, uniIzqReps, setUniIzqReps,
    uniIzqDraft, setUniIzqDraft, ssSplitByEx, setSsSplitByEx, ssIzqByEx, setSsIzqByEx, ssPesoDraft,
    setSsPesoDraft, ssRepsDraft, setSsRepsDraft, repsVacio, setRepsVacio, conCandado, justLogged,
    setJustLogged, justLoggedTimerRef, ejecutarRegistroConFeedback, ej, volver, esTiempo, sinKilos, esDrop,
    esUni, usaBarra, ssGrupo, ssEjercicios, esCicloSS, progresoSS, totalVueltasSS, vueltasHechasSS,
    vueltaActivaSS, completas, hechas, tieneNotas, siguiente, ultima, refUltima, abierta,
    pesoTrabajo, hayW, mostrarAprox, filasAprox, aproxHechas, displayTiempo, meta, rpeObjetivo,
    pesoWarn, camposSerieVacios, ssCamposInvalidos, lastActiveSSId, t,
  };
}

export type EjercicioActivoVM = NonNullable<ReturnType<typeof useEjercicioActivo>>;
