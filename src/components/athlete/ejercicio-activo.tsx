"use client";

import * as React from "react";
import { calcularProgresoAlCerrar } from "@/lib/athlete-dias";
import { AvisoMolestia } from "@/components/athlete/aviso-molestia";
import { AvisoRecord } from "@/components/athlete/aviso-record";
import { CierreDiaModal } from "@/components/athlete/cierre-dia-modal";
import { CorregirSerieSheet } from "@/components/athlete/corregir-serie-sheet";
import { ExerciseNotesModal } from "@/components/athlete/exercise-notes-modal";
import { ExerciseVideoModal } from "@/components/athlete/exercise-video-modal";
import { ArrowRight, Check, Info, TriangleAlert } from "@/components/athlete/icons";
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import { VideoUploadModal } from "@/components/athlete/video-upload-modal";
import { HojaEjercicio } from "./ejercicio-activo/hoja-ejercicio";
import { SeriesRegistradas } from "./ejercicio-activo/series-registradas";
import { TarjetaSerie } from "./ejercicio-activo/tarjeta-serie";
import { CicloSuperserie } from "./ejercicio-activo/ciclo-superserie";
import { SeccionAproximacion } from "./ejercicio-activo/seccion-aproximacion";
import { CabeceraEjercicio } from "./ejercicio-activo/cabecera-ejercicio";
import { CabeceraEntreno } from "./ejercicio-activo/cabecera-entreno";
import { useEjercicioActivo } from "./ejercicio-activo/use-ejercicio-activo";
import { findNextExerciseInWorkout } from "@/components/athlete/use-live-workout";

export { findNextExerciseInWorkout };
export {
  parsearPesoDecimal, parsearRepsEntero, draftRepsInvalido, DURACION_FEEDBACK_SERIE_MS, campoVacio,
  VENTANA_CANDADO_REGISTRO_MS, crearCandadoRegistro, resolverDescansoRondaSuperserie,
  discosPorLado, formatearObjetivoSerie,
} from "./ejercicio-activo/helpers";

export function EjercicioActivo() {
  const vm = useEjercicioActivo();
  if (!vm) return null;
  const {
    setConsentimientoModalAbierto, datosSaludBloqueados, currentSession, reportPainForSet,
    attachVideoForSet, reportarMolestia, isSimpleView, setEjercicioAbiertoId,
    setSelectedExerciseId, volverAlInicio, sesionesCompletadas, planAlumno, optimisticBanner,
    setOptimisticBanner, sessionPRs, duracionCierreMinutos, syncError, clearSyncError,
    plausibilityError, setPlausibilityError, showCelebrationModal, setShowCelebrationModal,
    videoExercise, setVideoExercise, notesExercise, setNotesExercise, painModalData,
    setPainModalData, avisoMolestia, stopTimer, videoUploadModalData, setVideoUploadModalData,
    totalSets, completedSetsCount, totalVolumeKg, serie, editingSet, setEditingSet,
    validarEdicionSerie, handleSaveEdit, handleTerminarEntrenamiento, isFinishing, cleanDiaTitle,
    isAllWorkoutCompleted, setCierreAbierto, setToastSesion, nombrePreferido, adjuntarVideoASerie,
    quitarVideoDeSerie, ej, esDrop, esCicloSS, totalVueltasSS, vueltaActivaSS, hechas, siguiente,
    abierta, filasAprox,
  } = vm;
  const progresoSemana = calcularProgresoAlCerrar(planAlumno?.dias, sesionesCompletadas, currentSession);

  return (
    <div className="a-view" data-testid="live-workout-container">
      <CabeceraEntreno vm={vm} />

      <CabeceraEjercicio vm={vm} />

      {syncError && (
        <div className="a-errbar" role="alert" data-testid="sync-error-notice">
          <TriangleAlert width={20} height={20} className="a-i" />
          <span className="a-rt">
            <b className="a-t-bs">No pudimos guardar en el servidor</b>
            <small className="a-t-sec">Tus datos siguen en el teléfono. Se reintenta solo.</small>
          </span>
          <button type="button" onClick={clearSyncError} aria-label="Cerrar aviso de error">
            Cerrar
          </button>
        </div>
      )}

      {plausibilityError && (
        <div className="a-errbar" role="alert" data-testid="plausibility-validation-banner">
          <TriangleAlert width={20} height={20} className="a-i" />
          <span className="a-rt">
            <b className="a-t-bs">{plausibilityError}</b>
          </span>
          <button type="button" onClick={() => setPlausibilityError(null)} aria-label="Cerrar aviso">
            Cerrar
          </button>
        </div>
      )}

      <AvisoMolestia
        aviso={avisoMolestia}
        onTerminarSesion={() => void handleTerminarEntrenamiento()}
        isFinishing={isFinishing}
      />

      {filasAprox.length > 0 && (
        <SeccionAproximacion vm={vm} />
      )}

      {optimisticBanner?.record && (
        <AvisoRecord
          resultado={optimisticBanner.record.resultado}
          serie={{
            peso_kg: optimisticBanner.record.peso_kg,
            reps_hechas: optimisticBanner.record.reps_hechas,
            set_type: serie?.set_type,
          }}
          nombreEjercicio={optimisticBanner.record.exerciseName}
          tecnica={!isSimpleView}
          onClose={() => setOptimisticBanner(null)}
        />
      )}

      {abierta && esDrop && (
        <p className="a-info a-t-sec" data-testid="dropset-banner">
          <Info width={18} height={18} className="a-i" />
          <span>
            <b>Drop set:</b> al terminar, bajás el peso sin descanso para extender la fatiga.
          </span>
        </p>
      )}

      {abierta && esCicloSS && vueltaActivaSS !== null ? (
        <CicloSuperserie vm={vm} />
      ) : abierta && serie ? (
        <TarjetaSerie vm={vm} />
      ) : (
        <section className="a-card a-donecard">
          <b className="a-t-title" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Check width={20} height={20} className="a-i" /> {esCicloSS ? "Superserie completa" : "Ejercicio completo"}
          </b>
          <span className="a-t-sec a-muted">
            {esCicloSS
              ? `${totalVueltasSS} ${totalVueltasSS === 1 ? "vuelta registrada" : "vueltas registradas"}.`
              : `${ej.series.length} ${ej.series.length === 1 ? "serie registrada" : "series registradas"}.`}
          </span>
          {siguiente ? (
            <button
              type="button"
              className="a-btn a-gym a-pill"
              onClick={() => {
                setSelectedExerciseId(siguiente.id);
                setEjercicioAbiertoId(siguiente.id);
              }}
            >
              Siguiente: {siguiente.nombre} <ArrowRight width={18} height={18} className="a-i" />
            </button>
          ) : (
            <button
              type="button"
              className="a-btn a-gym a-pill"
              disabled={isFinishing}
              onClick={isAllWorkoutCompleted ? () => setShowCelebrationModal(true) : handleTerminarEntrenamiento}
              data-testid="terminar-entrenamiento-btn-entrenar"
            >
              {isFinishing ? "Guardando…" : "Terminar sesión"}
            </button>
          )}
        </section>
      )}

      {hechas.length > 0 && (
        <SeriesRegistradas vm={vm} />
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
          tituloId="registradas-fix-titulo"
          aviso="El cambio se guarda en tu sesión y se sincroniza con tu coach."
        />
      )}

      {videoExercise && (
        <ExerciseVideoModal exercise={videoExercise} isOpen onClose={() => setVideoExercise(null)} />
      )}
      {notesExercise && (
        <ExerciseNotesModal exercise={notesExercise} isOpen onClose={() => setNotesExercise(null)} />
      )}
      {painModalData && (
        <PainReportModal
          isOpen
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
                ejercicioId: report.ejercicioId || painModalData.ejercicioId || targetExerciseId,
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
      {videoUploadModalData && (
        <VideoUploadModal
          isOpen
          onClose={() => setVideoUploadModalData(null)}
          exerciseName={videoUploadModalData.exerciseName}
          setNumber={videoUploadModalData.setNumber}
          currentVideoUrl={
            currentSession.ejercicios
              .find((e) => e.id === videoUploadModalData.exerciseId)
              ?.series.find((s) => s.numero_serie === videoUploadModalData.setNumber)?.video_url ??
            null
          }
          onAttachVideo={async (origen) => {
            if (origen.tipo === "archivo") {
              const offlineAhora = typeof navigator !== "undefined" && navigator.onLine === false;
              const setNum = videoUploadModalData.setNumber;
              void adjuntarVideoASerie(videoUploadModalData.exerciseId, setNum, origen);
              setToastSesion({
                mensaje: offlineAhora
                  ? "Sin señal: el video se envía cuando vuelva la conexión."
                  : `Video adjunto a la serie ${setNum}`,
                tipo: "ok",
              });
              return "ok";
            }
            const res = await adjuntarVideoASerie(
              videoUploadModalData.exerciseId,
              videoUploadModalData.setNumber,
              origen,
            );
            if (res === "ok") {
              setToastSesion({
                mensaje: `Video adjunto a la serie ${videoUploadModalData.setNumber}`,
                tipo: "ok",
              });
            }
            return res;
          }}
          onRemoveVideo={() => {
            quitarVideoDeSerie(videoUploadModalData.exerciseId, videoUploadModalData.setNumber);
          }}
          onSaveVideoUrl={(url) =>
            attachVideoForSet(videoUploadModalData.exerciseId, videoUploadModalData.setNumber, url)
          }
        />
      )}
      <HojaEjercicio vm={vm} />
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
          setToastSesion(
            completedSetsCount > 0
              ? { mensaje: "Sesión guardada en tu historial", tipo: "ok", irAHistorial: true }
              : { mensaje: "Sesión cerrada sin series", tipo: "neutral", irAHistorial: false },
          );
        }}
        tonelajeKg={totalVolumeKg}
        seriesCompletadas={completedSetsCount}
        totalSeries={totalSets}
        duracionMinutos={duracionCierreMinutos}
        rachaDias={Math.max(1, (sesionesCompletadas?.length || 0) + 1)}
        rachaPrevia={Math.max(0, sesionesCompletadas?.length || 0)}
        metaDiasSemana={progresoSemana?.total}
        diasCompletadosSemana={progresoSemana?.hechos}
        entrenamientosRepetibles={progresoSemana?.soloRepetibles ? progresoSemana.sesionesRepetibles : undefined}
        recordsObtenidos={sessionPRs}
        studentName={currentSession.studentName}
        nombrePreferido={nombrePreferido}
        diaNombre={cleanDiaTitle || "DÍA 1"}
      />
    </div>
  );
}
