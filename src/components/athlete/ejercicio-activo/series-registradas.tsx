// <SeriesRegistradas> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { ArrowUp, Pencil, Smartphone, TriangleAlert, Trophy, Video } from "@/components/athlete/icons";
import { fmtAr } from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function SeriesRegistradas({ vm }: { vm: EjercicioActivoVM }) {
  const {
    isSimpleView, seriesRecord, uniLogs, setVideoUploadModalData, setEditingSet,
    reintentarVideoDeSerie, ej, esTiempo, sinKilos, esUni, hechas,
  } = vm;
  return (
    <>
      <p className="a-eb a-t-label">Registradas</p>
      <ol className="a-logged" data-testid="registradas">
        {hechas.map((s) => {
          const uniPar = esUni ? uniLogs[`${ej.id}-${s.numero_serie}`] : undefined;
          return (
            <li key={s.numero_serie} data-testid={`log-row-${ej.id}-${s.numero_serie}`}>
              <span className="a-t-sec">
                <b>Serie {s.numero_serie}</b> ·{" "}
                {esTiempo
                  ? `${s.reps_hechas} s`
                  : sinKilos
                    ? `${s.reps_hechas} reps${esUni ? " por lado" : ""}`
                  : esUni
                    ? uniPar
                      ? `D ${fmtAr.format(uniPar.D.kg)}×${uniPar.D.reps} · I ${fmtAr.format(uniPar.I.kg)}×${uniPar.I.reps}`
                      : `D ${fmtAr.format(s.peso_kg)}×${s.reps_hechas} · I ${fmtAr.format(s.peso_kg)}×${s.reps_hechas}`
                    : `${fmtAr.format(s.peso_kg)} kg × ${s.reps_hechas}`}
                {!isSimpleView && s.rpe_real && !esTiempo ? ` · RPE ${fmtAr.format(s.rpe_real)}` : ""}
              </span>
              {seriesRecord.has(`${ej.id}-${s.numero_serie}`) && (
                <span className="a-chip a-pr a-t-label">
                  <Trophy width={11} height={11} className="a-i" /> PR
                </span>
              )}
              {(() => {
                const videoEstado = s.videoEstado ?? (s.video_url ? "listo" : "ninguno");
                if (videoEstado === "subiendo") {
                  return (
                    <span
                      className="a-chip a-line a-t-label"
                      role="status"
                      data-testid={`serie-video-subiendo-${s.numero_serie}`}
                    >
                      <ArrowUp width={11} height={11} className="a-i" /> Subiendo…
                    </span>
                  );
                }
                if (videoEstado === "telefono") {
                  return (
                    <span
                      className="a-chip a-ap a-t-label"
                      data-testid={`serie-video-telefono-${s.numero_serie}`}
                    >
                      <Smartphone width={11} height={11} className="a-i" /> Video en el teléfono
                    </span>
                  );
                }
                if (videoEstado === "error") {
                  return (
                    <button
                      type="button"
                      className="a-vbtn"
                      onClick={() => void reintentarVideoDeSerie(ej.id, s.numero_serie)}
                      aria-label={`Reintentar el video de la serie ${s.numero_serie}`}
                      data-testid={`serie-video-reintentar-${s.numero_serie}`}
                    >
                      <TriangleAlert width={14} height={14} className="a-i" /> Reintentar video
                    </button>
                  );
                }
                if (videoEstado === "listo") {
                  return (
                    <button
                      type="button"
                      className="a-chip a-line a-t-label"
                      onClick={() =>
                        setVideoUploadModalData({
                          exerciseId: ej.id,
                          exerciseName: ej.nombre,
                          setNumber: s.numero_serie,
                        })
                      }
                      aria-label={`Video adjunto en la serie ${s.numero_serie}`}
                      data-testid={`serie-video-listo-${s.numero_serie}`}
                    >
                      <Video width={11} height={11} className="a-i" /> Video
                    </button>
                  );
                }
                return (
                  <button
                    type="button"
                    className="a-vbtn"
                    onClick={() =>
                      setVideoUploadModalData({
                        exerciseId: ej.id,
                        exerciseName: ej.nombre,
                        setNumber: s.numero_serie,
                      })
                    }
                    aria-label={`Agregar video a la serie ${s.numero_serie}`}
                    data-testid={`serie-video-btn-${s.numero_serie}`}
                  >
                    <Video width={14} height={14} className="a-i" /> Video
                  </button>
                );
              })()}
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
                data-testid={`btn-editar-serie-registrada-${ej.id}-${s.numero_serie}`}
              >
                <Pencil width={15} height={15} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}
