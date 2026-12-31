"use client";

import * as React from "react";
import Link from "next/link";
import { useAthleteStore, type LiveWorkoutExercise, type LiveWorkoutSet } from "@/store/use-athlete-store";
import { esEscrituraDatosSaludBloqueada } from "@/lib/legal/consentimiento-datos";
import { ejercicioBloqueado } from "@/lib/athlete/molestias";
import { formatearCronometroSesion } from "@/lib/athlete/sesion-vigencia";
import { isWarmup } from "@/lib/serie-tipo";
import { calcularProgresoAlCerrar, esMismoDiaLocal, estimarDuracionDiaMinutos } from "@/lib/athlete-dias";
import { parseRepRange } from "@/lib/routine-helpers";
import { formatRangoSegundos, leerRangoSegundos } from "@/lib/rango-segundos";
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import { AnilloProgreso } from "@/components/athlete/anillo-progreso";
import { ConfiguracionAlumnoSheet } from "@/components/athlete/configuracion-alumno-sheet";
import { ConfirmarCerrarSesionSheet } from "@/components/athlete/confirmar-cerrar-sesion";
import { CierreDiaModal } from "@/components/athlete/cierre-dia-modal";
import { CuestionarioInicial } from "@/components/athlete/cuestionario-inicial";
import { CorregirSerieSheet } from "@/components/athlete/corregir-serie-sheet";
import { BotonMantener } from "@/components/athlete/boton-mantener";
import {
  ExercisePreviewCard,
  crearControlLongPress,
} from "@/components/athlete/exercise-preview-card";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CloudOff,
  MessageSquare,
  Pencil,
  Settings,
  Timer,
  TriangleAlert,
  Trophy,
} from "@/components/athlete/icons";
import {
  useLiveWorkout,
  etiquetaGrupoSuperserie,
} from "@/components/athlete/use-live-workout";

const formatAr = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

function formatEjercicioMeta(ej: LiveWorkoutExercise): string {
  const totalSeries = ej.series.length;
  const labelSeries = totalSeries === 1 ? "serie" : "series";
  // GOZS-1499: un rango de descanso (60/90) se muestra; el temporizador arranca en el mínimo
  const descanso =
    typeof ej.descanso_max_segundos === "number" && ej.descanso_max_segundos > ej.descanso_segundos
      ? ` · descanso ${formatRangoSegundos(ej.descanso_segundos, ej.descanso_max_segundos)} s`
      : "";
  if (ej.tipo_medicion === "TIEMPO") {
    // "30/45" (GOZS-1499) se muestra tal cual; un valor suelto, como antes
    const rangoT = leerRangoSegundos(ej.repeticiones_objetivo);
    const t =
      Number.isInteger(rangoT.min) && rangoT.max !== null && !Number.isNaN(rangoT.max)
        ? formatRangoSegundos(rangoT.min!, rangoT.max)
        : ej.tiempo_objetivo_segundos ??
          (parseInt(ej.repeticiones_objetivo.replace(/\D/g, ""), 10) || 30);
    return `${t} s · ${totalSeries} ${labelSeries}${descanso}`;
  }
  // Rango "/" (8/12) se lee como "8 a 12 reps"
  const rango = parseRepRange(ej.repeticiones_objetivo);
  const reps = rango ? `${rango.min} a ${rango.max}` : ej.repeticiones_objetivo;
  if (ej.es_unilateral) {
    return `${reps} reps por lado · ${totalSeries} ${labelSeries}${descanso}`;
  }
  return `${reps} reps · ${totalSeries} ${labelSeries}${descanso}`;
}

function formatSetLogText(ej: LiveWorkoutExercise, s: LiveWorkoutSet): string {
  if (ej.tipo_medicion === "TIEMPO") {
    return `${s.reps_hechas} s`;
  }
  return `${formatAr.format(s.peso_kg)} kg × ${s.reps_hechas}`;
}

export function RutinaDelDia() {
  const consentimientoDatos = useAthleteStore((s) => s.consentimientoDatos);
  const consentimientoDatosCargado = useAthleteStore((s) => s.consentimientoDatosCargado);
  const setConsentimientoModalAbierto = useAthleteStore((s) => s.setConsentimientoModalAbierto);
  const datosSaludBloqueados = esEscrituraDatosSaludBloqueada({
    consentimientoDatos,
    consentimientoDatosCargado,
  });
  const {
    currentSession,
    reportPainForSet,
    reportarMolestia,
    volverAlInicio,
    setEjercicioAbiertoId,
    setSelectedExerciseId,
    setCierreAbierto,
    setToastSesion,
    setCuestionarioAbierto,
    nombrePreferido,
    sesionesCompletadas,
    planAlumno,
    isSimpleView,
    activeTab,
    setActiveTab,
    workoutTab,
    setWorkoutTab,
    isSettingsOpen,
    setIsSettingsOpen,
    seriesRecord,
    isFinishing,
    workoutFinished,
    showCelebrationModal,
    setShowCelebrationModal,
    sessionPRs,
    duracionCierreMinutos,
    sessionStartedAt,
    painModalData,
    setPainModalData,
    syncError,
    clearSyncError,
    totalSets,
    completedSetsCount,
    totalExercises,
    totalVolumeKg,
    effectiveVolumeKg,
    latestUnreadStaffMessage,
    setAthleteChatOpen,
    editingSet,
    setEditingSet,
    validarEdicionSerie,
    handleSaveEdit,
    handleTerminarEntrenamiento,
    stopTimer,
    cleanDiaTitle,
    isAllWorkoutCompleted,
    isOnline,
  } = useLiveWorkout();

  const [confirmingFinish, setConfirmingFinish] = React.useState(false);
  const [errorTerminar, setErrorTerminar] = React.useState(false);
  // GOZS-1846: si el cierre falla, la tarjeta queda abierta con «Reintentar» y las series intactas.
  const terminarConfirmado = async () => {
    setErrorTerminar(false);
    try {
      await handleTerminarEntrenamiento();
      setConfirmingFinish(false);
    } catch {
      setErrorTerminar(true);
    }
  };
  // GOZS-1577 (C3): misma estimación que Inicio; con el día del plan, la misma entrada.
  const duracionDiaMinutos = React.useMemo(() => {
    const delPlan = currentSession.dia_id
      ? (planAlumno?.ejerciciosEnRutina ?? []).filter((er) => er.dia_id === currentSession.dia_id)
      : [];
    const ejercicios =
      delPlan.length > 0
        ? delPlan
        : currentSession.ejercicios.map((ej) => ({
            series: ej.series.filter((s) => !isWarmup(s.set_type)).length,
            descanso_segundos: ej.descanso_segundos,
          }));
    return estimarDuracionDiaMinutos(ejercicios, currentSession.ejercicios.length);
  }, [planAlumno, currentSession.dia_id, currentSession.ejercicios]);
  // GOZS-1711: un repetible se puede volver a empezar el mismo día; solo está terminado si se cerró esta sesión.
  const esDiaRepetible = Boolean(planAlumno?.dias?.find((d) => d.id === currentSession.dia_id)?.repetible);
  const diaTerminadoHoy = (sesionesCompletadas ?? []).some(
    (s) =>
      s.dia_id === currentSession.dia_id &&
      esMismoDiaLocal(s.fecha) &&
      (!esDiaRepetible || s.id === currentSession.id),
  );
  const progresoSemana = calcularProgresoAlCerrar(planAlumno?.dias, sesionesCompletadas, currentSession);
  const [ssTooltipGrupo, setSsTooltipGrupo] = React.useState<number | null>(null);
  // GOZS-939: long-press en una fila abre la vista previa (video + indicaciones).
  const [previewExercise, setPreviewExercise] = React.useState<LiveWorkoutExercise | null>(null);
  const pressTargetRef = React.useRef<LiveWorkoutExercise | null>(null);
  const [longPress] = React.useState(() =>
    crearControlLongPress(() => setPreviewExercise(pressTargetRef.current)),
  );
  React.useEffect(() => () => longPress.cancel(), [longPress]);
  const settingsBtnRef = React.useRef<HTMLButtonElement>(null);
  // GOZS-1593: cerrar sesión pide confirmación (y avisa si hay datos sin sincronizar).
  const [confirmarLogoutAbierto, setConfirmarLogoutAbierto] = React.useState(false);

  const closeSettings = React.useCallback(() => {
    setIsSettingsOpen(false);
    settingsBtnRef.current?.focus();
  }, [setIsSettingsOpen]);

  const [elapsedSec, setElapsedSec] = React.useState<number>(() =>
    sessionStartedAt ? Math.max(0, Math.floor((Date.now() - sessionStartedAt) / 1000)) : 0,
  );

  React.useEffect(() => {
    if (!sessionStartedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - sessionStartedAt) / 1000)));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [sessionStartedAt]);

  React.useEffect(() => {
    setCierreAbierto(showCelebrationModal);
    return () => setCierreAbierto(false);
  }, [showCelebrationModal, setCierreAbierto]);

  const molestias = currentSession.molestias ?? [];

  const nextExercise = React.useMemo(
    () =>
      currentSession.ejercicios.find(
        (ej) =>
          ej.series.some((s) => !s.completada) &&
          !ejercicioBloqueado(ej.id, molestias),
      ) ?? null,
    [currentSession.ejercicios, molestias],
  );

  const remainingSets = Math.max(0, totalSets - completedSetsCount);

  const openExercise = (exerciseId: string) => {
    setConfirmingFinish(false);
    setSelectedExerciseId(exerciseId);
    setEjercicioAbiertoId(exerciseId);
  };

  if (activeTab === "cuestionario") {
    return (
      <div className="a-view a-anim" data-testid="live-workout-container">
        <div className="a-wk-head">
          <button
            type="button"
            className="a-back"
            onClick={() => {
              setCuestionarioAbierto(false);
              setActiveTab("workout");
            }}
            data-testid="tab-workout"
          >
            <ChevronLeft width={18} height={18} className="a-i" />
            Volver a la rutina
          </button>
        </div>
        <CuestionarioInicial
          athleteId={currentSession.studentId}
          athleteName={currentSession.studentName}
        />
      </div>
    );
  }

  const renderExerciseRow = (ej: LiveWorkoutExercise, inSuperset: boolean) => {
    const idx = currentSession.ejercicios.findIndex((e) => e.id === ej.id) + 1;
    const isNext = nextExercise?.id === ej.id;
    const isDone = ej.series.length > 0 && ej.series.every((s) => s.completada);
    const completedCount = ej.series.filter((s) => s.completada).length;
    const hasMolestia = molestias.some((m) => m.ejercicioEnRutinaId === ej.id);
    const isDropSet = ej.tipo_serie === "DROPSET";
    const hasWarmup =
      ej.tipo_serie === "WARMUP" ||
      ej.series.some((s) => isWarmup(s.set_type)) ||
      ej.nombre.toLowerCase().includes("warm up") ||
      ej.nombre.toLowerCase().includes("calentamiento");
    const showWarmupChip = hasWarmup && completedCount === 0;
    const showAnyChip =
      isDropSet || Boolean(ej.es_unilateral) || ej.tipo_medicion === "TIEMPO" || showWarmupChip;

    const rowClass = [
      inSuperset ? "" : "a-card",
      "a-row",
      isNext ? "a-next" : "",
      isDone ? "a-done" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const metaTags: React.ReactNode[] = [];
    if (isDropSet) {
      metaTags.push(
        <span key="drop" className="a-subtag" data-testid={`dropset-tag-${ej.id}`}>
          Drop set
        </span>,
      );
    }
    if (ej.es_unilateral) {
      metaTags.push(
        <span key="uni" className="a-subtag" data-testid={`badge-unilateral-${ej.id}`}>
          Por lado
        </span>,
      );
    }
    if (ej.tipo_medicion === "TIEMPO") {
      metaTags.push(
        <span key="time" className="a-subtag" data-testid={`badge-tiempo-${ej.id}`}>
          <Timer width={11} height={11} className="a-i" /> Tiempo
        </span>,
      );
    }
    if (showWarmupChip) {
      metaTags.push(
        <span key="warm" className="a-subtag a-warm" data-testid={`warmup-tag-${ej.id}`}>
          Aproximación
        </span>,
      );
    }

    return (
      <button
        key={ej.id}
        type="button"
        onClick={() => {
          if (longPress.consumirClick()) return;
          openExercise(ej.id);
        }}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          pressTargetRef.current = ej;
          longPress.down(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => longPress.move(e.clientX, e.clientY)}
        onPointerUp={() => longPress.up()}
        onPointerCancel={() => longPress.leave()}
        onPointerLeave={() => longPress.leave()}
        onContextMenu={(e) => {
          if (longPress.bloquearMenu()) e.preventDefault();
        }}
        data-testid={`exercise-select-btn-${ej.id}`}
        className={rowClass}
      >
        <span
          className={`a-num${isDone ? " a-done" : isNext ? " a-active" : ""}`}
          aria-label={isDone ? "Hecho" : undefined}
        >
          {isDone ? <Check width={14} height={14} className="a-i" /> : idx}
        </span>
        <span className="a-rt">
          <b className="a-t-bs">{ej.nombre}</b>
          <small className="a-t-sec">{formatEjercicioMeta(ej)}</small>
          {showAnyChip && (
            <span className="a-subtags">
              {metaTags.map((tag, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <span className="a-dot-sep" aria-hidden="true">·</span>}
                  {tag}
                </React.Fragment>
              ))}
            </span>
          )}
        </span>
        {hasMolestia && (
          <span className="a-chip a-bad a-t-label" data-testid={`molestia-chip-${ej.id}`}>
            <TriangleAlert width={12} height={12} className="a-i" /> Molestia
          </span>
        )}
      </button>
    );
  };

  const renderExerciseList = () => {
    const seenGroups = new Set<number>();
    return currentSession.ejercicios.map((ej) => {
      if (ej.es_superserie) {
        const grupo = ej.grupo_superserie || 1;
        if (seenGroups.has(grupo)) return null;
        seenGroups.add(grupo);
        const groupExercises = currentSession.ejercicios.filter(
          (x) => x.es_superserie && (x.grupo_superserie || 1) === grupo,
        );
        const label = etiquetaGrupoSuperserie(currentSession.ejercicios, ej);
        const tipOpen = ssTooltipGrupo === grupo;

        return (
          <section
            key={`ss-${grupo}`}
            className="a-ss"
            aria-label={label}
            data-testid={`superserie-grupo-${grupo}`}
          >
            <div className="a-ss-h">
              <div className={`a-ss-pill-wrap${tipOpen ? " a-open" : ""}`}>
                <button
                  type="button"
                  className="a-ss-pill"
                  aria-expanded={tipOpen}
                  data-testid={`ss-pill-${grupo}`}
                  onClick={() => setSsTooltipGrupo((cur) => (cur === grupo ? null : grupo))}
                >
                  SS
                </button>
                <span className="a-ss-cap a-t-sec">
                  {groupExercises.length} {groupExercises.length === 1 ? "ejercicio" : "ejercicios"}
                </span>
                <div className="a-ss-popover" role="tooltip">
                  <b>Superserie</b>
                  Hacés estos {groupExercises.length} ejercicios seguidos sin pausa y descansás recién al terminar la vuelta completa.
                </div>
              </div>
            </div>
            <div className="a-ss-timeline">
              {groupExercises.map((x) => renderExerciseRow(x, true))}
            </div>
          </section>
        );
      }
      return renderExerciseRow(ej, false);
    });
  };

  return (
    <div className="a-view a-anim" data-testid="live-workout-container">
      {/* Cabecera: volver + configuración */}
      <div className="a-wk-head">
        <button
          type="button"
          className="a-back"
          onClick={volverAlInicio}
          aria-label="Volver a Mis días"
          data-testid="volver-a-mis-dias-btn"
        >
          <ChevronLeft width={18} height={18} className="a-i" />
          Mis días
        </button>
        <div className="a-tools">
          <button
            ref={settingsBtnRef}
            type="button"
            className="a-tool"
            onClick={() => setIsSettingsOpen(true)}
            aria-label="Configuración"
            data-testid="athlete-settings-btn"
          >
            <Settings width={20} height={20} className="a-i" />
          </button>
        </div>
      </div>

      {/* Título del día + anillo de progreso monocromático (Opción 4 Final) */}
      <div className="a-wk-title">
        <div className="a-wk-title-copy">
          <h1 className="a-t-d">{cleanDiaTitle || "DÍA 1"}</h1>
          <div className="a-wk-subrow">
            <span className="a-t-sec a-muted">
              {totalExercises} {totalExercises === 1 ? "ejercicio" : "ejercicios"} · ~{duracionDiaMinutos} min
            </span>
            {(sessionStartedAt !== null || completedSetsCount > 0) && (
              <span className="a-chip a-line a-t-label" data-testid="session-elapsed-chip">
                <Timer width={12} height={12} className="a-i" />
                <span>{formatearCronometroSesion(elapsedSec)}</span>
              </span>
            )}
          </div>
          {!isSimpleView && (
            <div className="a-vols a-t-sec">
              <span>
                Volumen efectivo: <b>{formatAr.format(effectiveVolumeKg)} kg</b>
              </span>
              <span>
                Bruto: <b>{formatAr.format(totalVolumeKg)} kg</b>
              </span>
            </div>
          )}
        </div>
        <AnilloProgreso
          completadas={completedSetsCount}
          total={totalSets}
          size={42}
          strokeWidth={4}
          ariaLabel="Avance de la sesión"
          testId="rutina-progress-card"
        />
      </div>

      {/* Barra de error de guardado */}
      {syncError && (
        <div className="a-errbar" role="alert" data-testid="sync-error-notice">
          <TriangleAlert width={20} height={20} className="a-i" />
          <span className="a-rt">
            <b className="a-t-bs">No pudimos guardar en el servidor</b>
            <small className="a-t-sec">Tus datos siguen en el teléfono.</small>
          </span>
          <button type="button" onClick={clearSyncError} aria-label="Cerrar aviso de error">
            Cerrar
          </button>
        </div>
      )}

      {/* Tarjeta de mensaje no leído del coach */}
      {latestUnreadStaffMessage && (
        <button
          type="button"
          onClick={() => setAthleteChatOpen(true)}
          className="a-card a-coachmsg text-left w-full"
          data-testid="unread-coach-message-banner"
        >
          <span className="a-av">
            <MessageSquare width={18} height={18} className="a-i" />
          </span>
          <span className="a-rt">
            <b className="a-t-bs">
              Mensaje del coach <span className="a-chip a-ink a-t-label">Nuevo</span>
            </b>
            <small className="a-t-sec">{latestUnreadStaffMessage.contenido}</small>
          </span>
          <ChevronRight width={18} height={18} className="a-i" />
        </button>
      )}

      {/* Segmentado: Entrenar | Registro de la sesión */}
      <div className="a-seg" role="group" aria-label="Vista de la sesión">
        <button
          type="button"
          aria-pressed={workoutTab === "entrenar"}
          onClick={() => setWorkoutTab("entrenar")}
          data-testid="tab-entrenar"
        >
          Entrenar
        </button>
        <button
          type="button"
          aria-pressed={workoutTab === "registro"}
          onClick={() => setWorkoutTab("registro")}
          data-testid="tab-registro-dia"
        >
          Registro de la sesión
        </button>
      </div>

      {workoutTab === "entrenar" ? (
        <>
          <p className="a-eb a-t-label">Rutina</p>
          <div className="flex flex-col gap-3" data-testid="exercise-selector-column">
            {renderExerciseList()}
          </div>

          {nextExercise && (
            <button
              type="button"
              className="a-btn a-gym a-pill"
              onClick={() => openExercise(nextExercise.id)}
              data-testid="empezar-rutina-btn"
            >
              {completedSetsCount > 0 ? `Seguir: ${nextExercise.nombre}` : "Empezar"}
              <ArrowRight width={18} height={18} className="a-i" />
            </button>
          )}

          {confirmingFinish || errorTerminar ? (
            // GOZS-1846 (v10 · pieza 03): paso 2, mantener para terminar.
            <div
              className="a-card a-confirm a-terminar p-3.5"
              role="alert"
              aria-busy={isFinishing || undefined}
              data-testid="confirmar-terminar-card"
            >
              <b className="a-terminar-titulo">¿Terminás ahora?</b>
              <div className="a-terminar-resumen">
                <b className="a-t-bs">
                  Te {remainingSets === 1 ? "falta 1 serie" : `faltan ${remainingSets} series`}.
                </b>
                <span className="a-t-sec a-muted">Lo que registraste se guarda igual.</span>
              </div>
              {errorTerminar && (
                <div className="a-v10-aviso a-v10-aviso--er" role="alert" data-testid="terminar-error">
                  <TriangleAlert />
                  <div>
                    <b>No se pudo cerrar la sesión</b>
                    <span>Tus series están a salvo. Reintentá.</span>
                  </div>
                </div>
              )}
              {!isOnline && !errorTerminar && (
                <div className="a-v10-aviso a-v10-aviso--av" role="status" data-testid="terminar-offline">
                  <CloudOff />
                  <div>
                    <b>Sin conexión</b>
                    <span>La sesión se cierra en el teléfono y sube después.</span>
                  </div>
                </div>
              )}
              <div className="a-terminar-pila">
                <BotonMantener
                  className="a-btn a-pill"
                  testId="terminar-confirmar-btn"
                  disabled={isFinishing}
                  onCompletar={() => void terminarConfirmado()}
                >
                  {isFinishing ? "Guardando sesión…" : errorTerminar ? "Mantené para reintentar" : "Mantené para terminar"}
                </BotonMantener>
                <button
                  type="button"
                  className="a-btn a-soft a-pill a-terminar-cancelar"
                  disabled={isFinishing}
                  onClick={() => {
                    setConfirmingFinish(false);
                    setErrorTerminar(false);
                  }}
                  data-testid="terminar-seguir-btn"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={`a-btn a-pill${nextExercise ? " a-soft" : ""}`}
              disabled={isFinishing}
              onClick={() => {
                if (workoutFinished || isAllWorkoutCompleted) {
                  setShowCelebrationModal(true);
                } else if (remainingSets > 0) {
                  setConfirmingFinish(true);
                } else {
                  void handleTerminarEntrenamiento();
                }
              }}
              data-testid="terminar-entrenamiento-btn-entrenar"
            >
              {isFinishing ? "Guardando sesión…" : "Terminar sesión"}
            </button>
          )}
        </>
      ) : completedSetsCount === 0 && diaTerminadoHoy ? (
        // GOZS-1382 (C2): la sesión en curso queda vacía al terminar el día; las series ya están en el historial.
        <section className="a-card a-state" data-testid="registro-dia-container">
          <span className="a-ic">
            <ClipboardList width={22} height={22} className="a-i" />
          </span>
          <b className="a-t-bs">Ya terminaste este día hoy</b>
          <span className="a-t-sec a-muted">Tus series quedaron guardadas en tu historial.</span>
          <Link href="/athlete/historial" className="a-btn a-soft" data-testid="registro-dia-ver-historial">
            Ver historial
          </Link>
        </section>
      ) : completedSetsCount === 0 ? (
        <section className="a-card a-state" data-testid="registro-dia-container">
          <span className="a-ic">
            <ClipboardList width={22} height={22} className="a-i" />
          </span>
          <b className="a-t-bs">Todavía no guardaste ninguna serie hoy</b>
          <button
            type="button"
            className="a-btn a-soft"
            onClick={() => setWorkoutTab("entrenar")}
          >
            Empezar a entrenar
          </button>
        </section>
      ) : (
        <div className="space-y-3" data-testid="registro-dia-container">
          {currentSession.ejercicios
            .filter((ej) => ej.series.some((s) => s.completada))
            .map((ej) => {
              const completedSets = ej.series.filter((s) => s.completada);
              return (
                <div key={ej.id} className="space-y-1.5">
                  <p className="a-exn">
                    <b className="a-t-bs">{ej.nombre}</b>
                    <span className="a-t-label a-muted">
                      {completedSets.length}/{ej.series.length}
                    </span>
                  </p>
                  <ol className="a-logged">
                    {completedSets.map((s) => {
                      const isPr = seriesRecord.has(`${ej.id}-${s.numero_serie}`);
                      return (
                        <li
                          key={s.numero_serie}
                          data-testid={`log-row-${ej.id}-${s.numero_serie}`}
                        >
                          <span className="a-t-sec">
                            <b>Serie {s.numero_serie}</b> · {formatSetLogText(ej, s)}
                            {!isSimpleView && s.rpe_real
                              ? ` · RPE ${formatAr.format(s.rpe_real)}`
                              : ""}
                          </span>
                          {isPr && (
                            <span className="a-chip a-pr a-t-label">
                              <Trophy width={11} height={11} className="a-i" /> PR
                            </span>
                          )}
                          <button
                            type="button"
                            className="a-ed"
                            onClick={() =>
                              setEditingSet({
                                exerciseId: ej.id,
                                exerciseName: ej.nombre,
                                setNumber: s.numero_serie,
                                pesoKg: s.peso_kg,
                                reps: s.reps_hechas,
                                initialPesoKg: s.peso_kg,
                                initialReps: s.reps_hechas,
                              })
                            }
                            aria-label={`Corregir serie ${s.numero_serie} de ${ej.nombre}`}
                            data-testid={`btn-editar-serie-sesion-${ej.id}-${s.numero_serie}`}
                          >
                            <Pencil width={15} height={15} aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}

          <div className="pt-2">
            <button
              type="button"
              className="a-btn"
              disabled={isFinishing}
              onClick={() => {
                if (workoutFinished || isAllWorkoutCompleted) {
                  setShowCelebrationModal(true);
                } else {
                  void handleTerminarEntrenamiento();
                }
              }}
              data-testid="terminar-entrenamiento-btn"
            >
              {isFinishing ? "Guardando sesión…" : "Terminar sesión"}
            </button>
          </div>
        </div>
      )}

      {editingSet && (
        <CorregirSerieSheet
          key={`${editingSet.exerciseId}-${editingSet.setNumber}`}
          serie={{
            id: `${editingSet.exerciseId}-${editingSet.setNumber}`,
            ejercicioNombre: editingSet.exerciseName,
            numeroSerie: editingSet.setNumber,
            peso: editingSet.pesoKg,
            reps: editingSet.reps,
            porTiempo: currentSession.ejercicios.find((e) => e.id === editingSet.exerciseId)?.tipo_medicion === "TIEMPO",
          }}
          onClose={() => setEditingSet(null)}
          validar={validarEdicionSerie}
          onGuardar={handleSaveEdit}
          ambito="sesion"
          tituloId="registro-fix-titulo"
          aviso="El cambio se guarda en tu sesión y se sincroniza con tu coach."
        />
      )}

      <ExercisePreviewCard exercise={previewExercise} onClose={() => setPreviewExercise(null)} />

      {painModalData && (
        <PainReportModal
          isOpen={Boolean(painModalData)}
          onClose={() => setPainModalData(null)}
          exerciseName={painModalData.exerciseName}
          exerciseId={painModalData.exerciseId}
          ejercicioId={painModalData.ejercicioId}
          setNumber={painModalData.setNumber}
          ejercicios={currentSession.ejercicios}
          datosSaludHabilitados={!datosSaludBloqueados}
          onHabilitarDatosSalud={() => setConsentimientoModalAbierto(true)}
          onSavePainReport={(report) => {
            if (typeof report === "string") {
              reportPainForSet(painModalData.exerciseId, painModalData.setNumber, report);
            } else {
              const targetExerciseId = report.exerciseId || painModalData.exerciseId;
              void reportarMolestia({
                ejercicioEnRutinaId: targetExerciseId,
                ejercicioId:
                  report.ejercicioId || painModalData.ejercicioId || targetExerciseId,
                numeroSerie: report.setNumber ?? painModalData.setNumber,
                zona: report.zonaArticular,
                eva: report.intensidadNumerica,
                sintomas: report.sintomasAlarma,
                momento: report.momentoAparicion,
                notas: report.notasAlumno,
              }).then((mol) => {
                if (mol.nivel === "alta" || mol.nivel === "alarma") stopTimer();
              });
            }
            setPainModalData(null);
          }}
        />
      )}

      <CierreDiaModal
        isOpen={showCelebrationModal}
        onClose={() => {
          setShowCelebrationModal(false);
          setCierreAbierto(false);
        }}
        onVolverInicio={() => {
          setShowCelebrationModal(false);
          setCierreAbierto(false);
          volverAlInicio();
          if (completedSetsCount > 0) {
            setToastSesion({
              mensaje: "Sesión guardada en tu historial",
              tipo: "ok",
              irAHistorial: true,
            });
          } else {
            setToastSesion({
              mensaje: "Sesión cerrada sin series",
              tipo: "neutral",
              irAHistorial: false,
            });
          }
        }}
        tonelajeKg={totalVolumeKg}
        seriesCompletadas={completedSetsCount}
        totalSeries={totalSets}
        duracionMinutos={duracionCierreMinutos}
        rachaDias={Math.max(1, (sesionesCompletadas?.length || 0) + 1)}
        rachaPrevia={Math.max(0, sesionesCompletadas?.length || 0)}
        metaDiasSemana={progresoSemana?.total}
        diasCompletadosSemana={progresoSemana?.hechos}
        recordsObtenidos={sessionPRs}
        studentName={currentSession.studentName}
        nombrePreferido={nombrePreferido}
        diaNombre={cleanDiaTitle || "DÍA 1"}
      />

      {isFinishing && (
        <div
          className="a-sheet-wrap"
          style={{ alignItems: "center", justifyContent: "center", padding: 20 }}
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="guardando-sesion-overlay"
        >
          <div className="a-card a-state" style={{ width: "min(92vw, 22rem)" }}>
            <div className="a-loading" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <b className="a-t-bs">Guardando tu sesión…</b>
            <p className="a-t-sec">Esperá un momento, no cierres la app.</p>
          </div>
        </div>
      )}

      <ConfiguracionAlumnoSheet
        isOpen={isSettingsOpen}
        onClose={closeSettings}
        onCerrarSesion={() => {
          setIsSettingsOpen(false);
          setConfirmarLogoutAbierto(true);
        }}
        onAbrirCuestionario={() => {
          setIsSettingsOpen(false);
          setCuestionarioAbierto(true);
          setActiveTab("cuestionario");
        }}
      />
      <ConfirmarCerrarSesionSheet
        isOpen={confirmarLogoutAbierto}
        onClose={() => {
          setConfirmarLogoutAbierto(false);
          settingsBtnRef.current?.focus();
        }}
      />
    </div>
  );
}
