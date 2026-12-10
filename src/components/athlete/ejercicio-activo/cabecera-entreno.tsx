// <CabeceraEntreno> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { ChevronLeft, ClipboardList, TriangleAlert, Video } from "@/components/athlete/icons";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function CabeceraEntreno({ vm }: { vm: EjercicioActivoVM }) {
  const {
    datosSaludBloqueados, setVideoExercise, setNotesExercise, setPainModalData,
    ejercicioEstaBloqueado, serie, cleanDiaTitle, ej, volver, esCicloSS, tieneNotas,
  } = vm;
  return (
    <div className="a-wk-head">
      <button
        type="button"
        className="a-back"
        onClick={volver}
        aria-label={`Volver a ${cleanDiaTitle || "la rutina"}`}
        data-testid="volver-a-rutina-btn"
      >
        <ChevronLeft width={18} height={18} className="a-i" /> {cleanDiaTitle || "Rutina"}
      </button>
      <div className="a-tools">
        {tieneNotas && (
          <button
            type="button"
            className="a-tool"
            onClick={() => setNotesExercise(ej)}
            aria-label="Indicaciones del ejercicio"
            data-testid={`exercise-notes-btn-${ej.id}`}
          >
            <ClipboardList width={20} height={20} className="a-i" />
          </button>
        )}
        {/* GOZS-949: video junto a "reportar molestia" solo si existe; en SS, uno por ejercicio. */}
        {Boolean(ej.url_video?.trim()) && !esCicloSS && (
          <button
            type="button"
            className="a-tool"
            onClick={() => setVideoExercise(ej)}
            aria-label="Video del ejercicio"
            data-testid={`demo-technique-btn-${ej.id}`}
          >
            <Video width={20} height={20} className="a-i" />
          </button>
        )}
        {!ejercicioEstaBloqueado && (
          <button
            type="button"
            className="a-tool a-tool-pain"
            aria-label="Tengo una molestia"
            title={
              datosSaludBloqueados
                ? "Habilitá datos de salud para reportar molestias"
                : "Reportar molestia"
            }
            data-health-consent-disabled={datosSaludBloqueados ? "true" : undefined}
            data-testid={`exercise-pain-report-btn-${ej.id}`}
            onClick={() =>
              setPainModalData({
                exerciseId: ej.id,
                ejercicioId: ej.ejercicio_id || "",
                exerciseName: ej.nombre,
                setNumber: serie?.numero_serie || 1,
              })
            }
          >
            <TriangleAlert width={18} height={18} className="a-i" />
          </button>
        )}
      </div>
    </div>
  );
}
