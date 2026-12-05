// <CabeceraEjercicio> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { AnilloProgreso } from "@/components/athlete/anillo-progreso";
import { Check, Timer } from "@/components/athlete/icons";
import { etiquetaGrupoSuperserie } from "@/components/athlete/use-live-workout";
import { formatearCronometroSesion } from "@/lib/athlete/sesion-vigencia";
import { isWarmup } from "@/lib/serie-tipo";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function CabeceraEjercicio({ vm }: { vm: EjercicioActivoVM }) {
  const {
    currentSession, sessionStartedAt, currentExerciseIndex, serie, ssTooltipOpen, setSsTooltipOpen,
    segundos, ej, esTiempo, esDrop, esUni, usaBarra, ssEjercicios, esCicloSS, totalVueltasSS,
    vueltasHechasSS, vueltaActivaSS, completas, hechas,
  } = vm;
  return (
    <div className="a-ex-head" data-testid={`single-exercise-container-${ej.id}`}>
      <div className="a-ex-head-top">
        <div className="a-ex-head-main">
          {!esCicloSS && (
            <span
              className={`a-num${completas ? " a-done" : " a-active"}`}
              aria-label={completas ? "Hecho" : undefined}
            >
              {completas ? <Check width={14} height={14} className="a-i" /> : currentExerciseIndex + 1}
            </span>
          )}
          <div className="a-ex-head-copy">
            <div className="a-xmeta">
              {esCicloSS ? (
                <>
                  <div className={`a-ss-pill-wrap${ssTooltipOpen ? " a-open" : ""}`}>
                    <button
                      type="button"
                      className="a-ss-pill"
                      aria-expanded={ssTooltipOpen}
                      data-testid="superserie-circuit-banner"
                      onClick={() => setSsTooltipOpen((v) => !v)}
                    >
                      SS
                    </button>
                    <div className="a-ss-popover" role="tooltip">
                      <b>Superserie</b>
                      Hacés estos {ssEjercicios.length} ejercicios seguidos sin pausa y registrás la vuelta completa al iniciar el descanso.
                    </div>
                  </div>
                  <span className="a-eb a-t-label" style={{ margin: 0 }}>
                    {vueltaActivaSS !== null
                      ? `Vuelta ${vueltaActivaSS} de ${totalVueltasSS}`
                      : "Vueltas completas"}
                  </span>
                </>
              ) : (
                <span className="a-eb a-t-label" style={{ margin: 0 }}>
                  Ejercicio {currentExerciseIndex + 1} de {currentSession.ejercicios.length}
                </span>
              )}
              {sessionStartedAt ? (
                <span className="a-chip a-line a-t-label" data-testid="session-elapsed-chip">
                  <Timer width={12} height={12} className="a-i" /> {formatearCronometroSesion(segundos)}
                </span>
              ) : null}
            </div>
            <h1 className="a-t-h">{esCicloSS ? "Superserie" : ej.nombre}</h1>
          </div>
        </div>
        <AnilloProgreso
          completadas={esCicloSS ? vueltasHechasSS : hechas.length}
          total={esCicloSS ? totalVueltasSS : ej.series.length}
          size={40}
          strokeWidth={3.8}
          ariaLabel={
            esCicloSS
              ? `Superserie ${vueltasHechasSS} de ${totalVueltasSS} vueltas`
              : `${hechas.length} de ${ej.series.length} series`
          }
        />
      </div>
      {!esCicloSS && (
        <div className="a-tags">
          {ej.musculos_principales.map((m) => (
            <span key={m} className="a-chip a-t-sec">
              {m}
            </span>
          ))}
          {ej.es_superserie && (
            <span className="a-chip a-ss a-t-label" data-testid="superserie-circuit-banner">
              {etiquetaGrupoSuperserie(currentSession.ejercicios, ej)}
            </span>
          )}
          {esDrop && (
            <span className="a-chip a-ss a-t-label" data-testid="dropset-badge">
              Drop set
            </span>
          )}
          {usaBarra && (
            <span className="a-chip a-t-sec" data-testid="badge-barra">
              Barra
            </span>
          )}
          {esUni && (
            <span className="a-chip a-line a-t-label" data-testid="badge-unilateral">
              Por lado
            </span>
          )}
          {esTiempo && (
            <span className="a-chip a-line a-t-label" data-testid="badge-tipo-tiempo">
              <Timer width={12} height={12} className="a-i" /> Tiempo
            </span>
          )}
          {serie && isWarmup(serie.set_type) && (
            <span className="a-chip a-ap a-t-label" data-testid="warmup-badge">
              Aproximación
            </span>
          )}
          {ej.force_rpe_required && (
            <span className="a-chip a-line a-t-label" data-testid={`force-rpe-badge-${ej.id}`}>
              RPE obligatorio
            </span>
          )}
        </div>
      )}
    </div>
  );
}
