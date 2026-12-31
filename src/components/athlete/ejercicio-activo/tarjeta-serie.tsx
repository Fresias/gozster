// <TarjetaSerie> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { Check, History, Pause, Play, TrendingUp } from "@/components/athlete/icons";
import { formatearCarga, formatearFechaCorta } from "@/lib/historial-ejercicio";
import { motivoSugerencia, partesTitulo } from "@/lib/sugerencia-carga";
import { fmtAr, mmss, RPE_OBLIGATORIO_ERROR_ID, RPE_TICKS } from "./helpers";
import { VistaTecnica } from "./vista-tecnica";
import { ControlesCargaSerie } from "./controles-carga-serie";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

function TicksRpe({ valor }: { valor: number }) {
  return (
    <span className="a-goal-ticks" aria-hidden="true">
      {RPE_TICKS.map((lvl) => (
        <i key={lvl} className={valor >= lvl ? "a-on" : valor >= lvl - 0.5 ? "a-half" : undefined} />
      ))}
    </span>
  );
}

export function TarjetaSerie({ vm }: { vm: EjercicioActivoVM }) {
  const {
    updateSetField, isSimpleView, cargandoUltimaVez, isOnline, ejercicioEstaBloqueado,
    setTiempoCountdown, timerTiempoActivo, setTimerTiempoActivo, timerTiempoPausado,
    setTimerTiempoPausado, timerTiempoCompletado, setTimerTiempoCompletado, tiempoObjetivo, serie,
    repRange, sugerencia, handleRegistrarSerie, handleRegistrarParUnilateral, handleAdjustReps,
    handleDirectUpdateReps, setPesoDraft, uniSplit, uniIzqKg, uniIzqReps, repsVacio, setRepsVacio,
    justLogged, ejecutarRegistroConFeedback, ej, esTiempo, sinKilos, esDrop, esUni, ultima, refUltima,
    displayTiempo, meta, rpeObjetivo, camposSerieVacios, setRpeSheetSS, rpeValidationError, rpeValidationExId,
  } = vm;
  if (!serie) return null; // el padre solo lo monta con abierta && serie
  // GOZS-1579: Vista técnica siempre; Vista normal solo si el coach exige RPE. Nunca en ejercicios por tiempo.
  const mostrarRpeReg = !esTiempo && (!isSimpleView || Boolean(ej.force_rpe_required));
  const rpeReal = serie.rpe_real && serie.rpe_real >= 6 && serie.rpe_real <= 10 ? serie.rpe_real : null;
  // El aviso solo se ve en el ejercicio cuyo registro se intentó (no queda pegado al abrir otro).
  const avisoRpe =
    mostrarRpeReg && Boolean(ej.force_rpe_required) && !rpeReal && Boolean(rpeValidationError) && rpeValidationExId === ej.id;
  return (
    <section
      className={`a-setcard ${esDrop ? "a-drop" : ""}`}
      aria-label={`Serie ${serie.numero_serie} de ${ej.series.length}`}
      data-testid={`single-set-card-${ej.id}-${serie.numero_serie}`}
    >
      <div className="a-sc-top">
        <span className="a-pill a-t-label">
          Serie {serie.numero_serie} de {ej.series.length}
        </span>
        {rpeObjetivo === null && !mostrarRpeReg && meta && <span className="a-t-label a-muted">{meta}</span>}
      </div>

      {mostrarRpeReg ? (
        // GOZS-1579: banda Objetivo | RPE obj (si hay) | RPE reg; "RPE reg" es el único lugar donde se carga el RPE.
        <div className={`a-tri${rpeObjetivo === null ? " a-tri-2" : ""}`} data-testid={`rpe-tri-${ej.id}`}>
          <div className="a-tri-cell">
            <span className="a-goal-lbl">Objetivo</span>
            <span className="a-goal-val">{meta || ej.repeticiones_objetivo || "—"}</span>
          </div>
          {rpeObjetivo !== null && (
            <div
              className="a-tri-cell"
              data-testid="input-rpe"
              role="note"
              aria-label={`RPE objetivo ${fmtAr.format(rpeObjetivo)}, prescrito por tu coach`}
            >
              <span className="a-goal-lbl">RPE obj</span>
              <div className="a-goal-rpe-row">
                <span className="a-goal-rpe-num" data-testid="rpe-prescribed-badge">
                  {fmtAr.format(rpeObjetivo)}
                </span>
                <TicksRpe valor={rpeObjetivo} />
              </div>
            </div>
          )}
          <button
            type="button"
            className={`a-tri-cell a-tri-reg${rpeReal ? " a-set" : ej.force_rpe_required ? " a-req" : ""}`}
            aria-label={`RPE registrado de ${ej.nombre}`}
            aria-invalid={avisoRpe || undefined}
            aria-describedby={avisoRpe ? RPE_OBLIGATORIO_ERROR_ID : undefined}
            data-testid={`rpe-reg-${ej.id}`}
            onClick={() =>
              setRpeSheetSS({
                exId: ej.id,
                nombre: ej.nombre,
                num: serie.numero_serie,
                valor: rpeReal ?? rpeObjetivo ?? 8,
                objetivo: rpeObjetivo,
              })
            }
          >
            <span className="a-goal-lbl">RPE reg</span>
            <span className="a-goal-rpe-num">{rpeReal ? fmtAr.format(rpeReal) : "—"}</span>
            <small className="a-goal-lbl">
              {rpeReal ? "Editar" : ej.force_rpe_required ? "Oblig." : "Opcional"}
            </small>
          </button>
        </div>
      ) : rpeObjetivo !== null && (
        <div className={meta ? "a-goal-band" : "a-goal-band a-goal-single"}>
          {meta && (
            <div className="a-goal-cell">
              <span className="a-goal-lbl">Objetivo</span>
              <span className="a-goal-val">{meta}</span>
            </div>
          )}
          <div
            className="a-goal-cell"
            data-testid="input-rpe"
            role="note"
            aria-label={`RPE objetivo ${fmtAr.format(rpeObjetivo)}, prescrito por tu coach`}
          >
            <span className="a-goal-lbl">{meta ? "RPE obj · Coach" : "RPE objetivo · Coach"}</span>
            <div className="a-goal-rpe-row">
              <span className="a-goal-rpe-num" data-testid="rpe-prescribed-badge">
                {fmtAr.format(rpeObjetivo)}
              </span>
              <TicksRpe valor={rpeObjetivo} />
            </div>
          </div>
        </div>
      )}

      {refUltima ? (
        <p className="a-last a-t-sec" data-testid="ultima-vez">
          <History width={14} height={14} className="a-i" /> Última vez:{" "}
          <b>{formatearCarga(refUltima)}</b>
          {ultima?.fecha ? ` · ${formatearFechaCorta(ultima.fecha)}` : ""}
        </p>
      ) : cargandoUltimaVez && ultima === undefined ? (
        <p className="a-last a-t-sec" data-testid="ultima-vez-cargando" aria-hidden="true">
          …
        </p>
      ) : (
        <p className="a-last a-t-sec" data-testid="ultima-vez-vacia">
          Primera vez con este ejercicio
        </p>
      )}

      {/* GOZS-873: "repetir" es redundante con "Última vez" + precarga; solo se muestra la progresión. */}
      {!sinKilos && sugerencia && sugerencia.tipo === "subir" && serie.numero_serie === 1 && (
        <button
          type="button"
          className="a-sug"
          data-testid="sugerencia-carga"
          data-tipo={sugerencia.tipo}
          onClick={() => {
            setPesoDraft(null);
            updateSetField(ej.id, serie.numero_serie, "peso_kg", sugerencia.pesoSugerido);
            updateSetField(ej.id, serie.numero_serie, "reps_hechas", sugerencia.repsSugeridas);
          }}
        >
          <span className="a-sug-ic">
            <TrendingUp width={18} height={18} className="a-i" />
          </span>
          <span className="a-rt">
            <b className="a-t-bs">
              {partesTitulo(sugerencia).prefijo} {partesTitulo(sugerencia).valor}
            </b>
            <small className="a-t-sec">{motivoSugerencia(sugerencia, isSimpleView ? "SIMPLE" : "TECNICA")}</small>
          </span>
        </button>
      )}

      {esTiempo && (
        <div className="a-clock" data-testid="timer-ejercicio-tiempo">
          <span className="a-t-label a-muted">Temporizador del ejercicio</span>
          <div className="a-t-ml" data-testid="timer-tiempo-countdown">
            {mmss(displayTiempo)}
          </div>
          {timerTiempoCompletado && (
            <span className="a-chip a-ok a-t-label" data-testid="timer-tiempo-completado-badge">
              <Check width={12} height={12} className="a-i" /> Tiempo completado
            </span>
          )}
          {!timerTiempoActivo ? (
            <button
              type="button"
              className="a-btn a-gym"
              disabled={ejercicioEstaBloqueado}
              data-testid="timer-tiempo-iniciar-btn"
              onClick={() => {
                if (displayTiempo === 0 || timerTiempoCompletado) setTiempoCountdown(tiempoObjetivo);
                setTimerTiempoActivo(true);
                setTimerTiempoPausado(false);
                setTimerTiempoCompletado(false);
              }}
            >
              <Play width={16} height={16} className="a-i" />{" "}
              {displayTiempo === 0 || timerTiempoCompletado ? "Reiniciar e iniciar" : "Iniciar"}
            </button>
          ) : timerTiempoPausado ? (
            <button
              type="button"
              className="a-btn a-gym"
              data-testid="timer-tiempo-reanudar-btn"
              onClick={() => setTimerTiempoPausado(false)}
            >
              <Play width={16} height={16} className="a-i" /> Reanudar
            </button>
          ) : (
            <button
              type="button"
              className="a-btn a-gym"
              data-testid="timer-tiempo-pausar-btn"
              onClick={() => setTimerTiempoPausado(true)}
            >
              <Pause width={16} height={16} className="a-i" /> Detener
            </button>
          )}
          {(timerTiempoActivo || displayTiempo !== tiempoObjetivo) && (
            <button
              type="button"
              className="a-btn a-ghost"
              data-testid="timer-tiempo-reset-btn"
              onClick={() => {
                setTimerTiempoActivo(false);
                setTimerTiempoPausado(false);
                setTimerTiempoCompletado(false);
                setTiempoCountdown(tiempoObjetivo);
              }}
            >
              Reiniciar
            </button>
          )}
        </div>
      )}

      {!esTiempo && !sinKilos && (
        <ControlesCargaSerie vm={vm} />
      )}

      {(!esUni || !uniSplit || esTiempo) && (
        <>
          <label className="a-lbl a-t-label" htmlFor={`reps-${ej.id}-${serie.numero_serie}`}>
            {esTiempo ? "Segundos" : "Repeticiones"}
          </label>
          <div className="a-stepper a-sm">
            <button
              type="button"
              disabled={serie.reps_hechas <= 1}
              onClick={() => {
                setRepsVacio(false);
                handleAdjustReps(esTiempo ? -5 : -1);
              }}
              aria-label={esTiempo ? "Restar 5 segundos" : "Restar una repetición"}
              data-testid="reps-decrement-btn"
            >
              {esTiempo ? "−5" : "−1"}
            </button>
            <div className="a-val">
              <input
                id={`reps-${ej.id}-${serie.numero_serie}`}
                className="a-t-mi"
                style={{ ["--n" as string]: String(serie.reps_hechas).length }}
                type="text"
                inputMode="numeric"
                min="0"
                max="100"
                autoComplete="off"
                aria-label={esTiempo ? "Tiempo en segundos" : "Cantidad de repeticiones"}
                value={repsVacio ? "" : serie.reps_hechas}
                onChange={(e) => {
                  const digitos = e.target.value.replace(/\D/g, "");
                  setRepsVacio(digitos === "");
                  const v = parseInt(digitos, 10);
                  handleDirectUpdateReps(Number.isNaN(v) ? 0 : v);
                }}
              />
              <span className="a-t-sec">{esTiempo ? "s" : "reps"}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setRepsVacio(false);
                handleAdjustReps(esTiempo ? 5 : 1);
              }}
              aria-label={esTiempo ? "Sumar 5 segundos" : "Sumar una repetición"}
              data-testid="reps-increment-btn"
            >
              {esTiempo ? "+5" : "+1"}
            </button>
          </div>
        </>
      )}

      {!esTiempo && repRange?.isRange && (
        <small className="a-t-sec a-muted" data-testid="rep-range-badge">
          Rango: {repRange.min} a {repRange.max} reps
        </small>
      )}

      {!isSimpleView && !esTiempo && (
        <VistaTecnica vm={vm} />
      )}

      {avisoRpe && (
        <p id={RPE_OBLIGATORIO_ERROR_ID} className="a-ferr a-t-sec" role="alert" data-testid="rpe-obligatorio-error">
          {rpeValidationError}
        </p>
      )}

      <button
        type="button"
        className="a-btn a-gym a-pill"
        disabled={ejercicioEstaBloqueado || camposSerieVacios}
        data-just-logged={justLogged ? "true" : undefined}
        aria-busy={justLogged || undefined}
        onClick={() => {
          if (camposSerieVacios || justLogged) return;
          ejecutarRegistroConFeedback(() => {
            if (esUni) {
              const par = uniSplit
                ? { D: { kg: serie.peso_kg, reps: serie.reps_hechas }, I: { kg: uniIzqKg, reps: uniIzqReps } }
                : { D: { kg: serie.peso_kg, reps: serie.reps_hechas }, I: { kg: serie.peso_kg, reps: serie.reps_hechas } };
              handleRegistrarParUnilateral(par, false);
            } else {
              handleRegistrarSerie(false);
            }
          });
        }}
        data-testid="registrar-serie-btn"
      >
        {justLogged ? (
          isOnline ? "✓ Serie guardada" : "✓ Guardada local"
        ) : (
          <>
            <Check width={18} height={18} className="a-i" />{" "}
            {esTiempo
              ? `Registrar ${serie.reps_hechas} s`
              : esDrop
                ? `Registrar drop ${serie.numero_serie}`
                : `Registrar serie ${serie.numero_serie}`}
          </>
        )}
      </button>
    </section>
  );
}
