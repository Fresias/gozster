// <ControlesCargaSerie> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { TriangleAlert } from "@/components/athlete/icons";
import { campoVacio, fmtAr, parsearPesoDecimal } from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function ControlesCargaSerie({ vm }: { vm: EjercicioActivoVM }) {
  const {
    pasoPeso, atypicalPrompt, setAtypicalPrompt, serie, handleRegistrarSerie,
    handleRegistrarParUnilateral, handleAdjustPeso, handleAdjustReps, handleDirectUpdatePeso,
    pesoDraft, setPesoDraft, uniSplit, setUniSplit, uniIzqKg, setUniIzqKg, uniIzqReps,
    setUniIzqReps, uniIzqDraft, setUniIzqDraft, conCandado, ej, esUni, pesoWarn,
  } = vm;
  if (!serie) return null; // vive dentro de <TarjetaSerie>, que exige serie
  return (
    <>
      {esUni && (
        <div className="a-seg a-seg-compact" role="group" aria-label="Cargas por lado" data-testid="unilateral-indicator">
          <button
            type="button"
            aria-pressed={!uniSplit}
            aria-label="Mismo peso en Derecha e Izquierda"
            data-testid="uni-mode-same"
            onClick={() => setUniSplit(false)}
          >
            = D/I
          </button>
          <button
            type="button"
            aria-pressed={uniSplit}
            aria-label="Separar Derecha e Izquierda"
            data-testid="uni-mode-split"
            onClick={() => {
              setUniIzqKg(serie.peso_kg);
              setUniIzqReps(serie.reps_hechas);
              setUniSplit(true);
            }}
          >
            D/I
          </button>
        </div>
      )}

      {esUni && uniSplit ? (
        <div className="a-uni-split">
          <div className="a-uni-side-card" data-testid="uni-side-D">
            <span className="a-uni-side-pill">DER</span>
            <div className="a-uni-grid">
              <div className="a-mini-step">
                <button
                  type="button"
                  disabled={serie.peso_kg <= 0}
                  onClick={() => {
                    setPesoDraft(null);
                    handleAdjustPeso(-pasoPeso);
                  }}
                  aria-label={`Restar ${fmtAr.format(pasoPeso)} kg derecha`}
                  data-testid="peso-decrement-btn"
                >
                  −
                </button>
                <input
                  id={`peso-${ej.id}-${serie.numero_serie}`}
                  className="a-mini-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label="Peso derecha en kilogramos"
                  value={pesoDraft ?? fmtAr.format(serie.peso_kg)}
                  onFocus={() => setPesoDraft((d) => (campoVacio(d) ? "" : fmtAr.format(serie.peso_kg)))}
                  onChange={(e) => {
                    setPesoDraft(e.target.value);
                    handleDirectUpdatePeso(parsearPesoDecimal(e.target.value));
                  }}
                  onBlur={() => setPesoDraft((d) => (campoVacio(d) ? "" : null))}
                />
                <span className="a-mini-unit">kg</span>
                <button
                  type="button"
                  onClick={() => {
                    setPesoDraft(null);
                    handleAdjustPeso(pasoPeso);
                  }}
                  aria-label={`Sumar ${fmtAr.format(pasoPeso)} kg derecha`}
                  data-testid="peso-increment-btn"
                >
                  +
                </button>
              </div>
              <div className="a-mini-step">
                <button
                  type="button"
                  disabled={serie.reps_hechas <= 1}
                  onClick={() => handleAdjustReps(-1)}
                  aria-label="Restar una repetición derecha"
                  data-testid="reps-decrement-btn"
                >
                  −
                </button>
                <span className="a-mini-val">
                  {serie.reps_hechas} <small>reps</small>
                </span>
                <button
                  type="button"
                  onClick={() => handleAdjustReps(1)}
                  aria-label="Sumar una repetición derecha"
                  data-testid="reps-increment-btn"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="a-uni-side-card" data-testid="uni-side-I">
            <span className="a-uni-side-pill a-alt">IZQ</span>
            <div className="a-uni-grid">
              <div className="a-mini-step">
                <button
                  type="button"
                  disabled={uniIzqKg <= 0}
                  onClick={() => {
                    setUniIzqDraft(null);
                    setUniIzqKg((v) => Math.max(0, v - pasoPeso));
                  }}
                  aria-label={`Restar ${fmtAr.format(pasoPeso)} kg izquierda`}
                >
                  −
                </button>
                <input
                  className="a-mini-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label="Peso izquierda en kilogramos"
                  value={uniIzqDraft ?? fmtAr.format(uniIzqKg)}
                  onFocus={() => setUniIzqDraft((d) => (campoVacio(d) ? "" : fmtAr.format(uniIzqKg)))}
                  onChange={(e) => {
                    setUniIzqDraft(e.target.value);
                    setUniIzqKg(parsearPesoDecimal(e.target.value));
                  }}
                  onBlur={() => setUniIzqDraft((d) => (campoVacio(d) ? "" : null))}
                />
                <span className="a-mini-unit">kg</span>
                <button
                  type="button"
                  onClick={() => {
                    setUniIzqDraft(null);
                    setUniIzqKg((v) => v + pasoPeso);
                  }}
                  aria-label={`Sumar ${fmtAr.format(pasoPeso)} kg izquierda`}
                >
                  +
                </button>
              </div>
              <div className="a-mini-step">
                <button
                  type="button"
                  disabled={uniIzqReps <= 1}
                  onClick={() => setUniIzqReps((v) => Math.max(1, v - 1))}
                  aria-label="Restar una repetición izquierda"
                >
                  −
                </button>
                <span className="a-mini-val">
                  {uniIzqReps} <small>reps</small>
                </span>
                <button
                  type="button"
                  onClick={() => setUniIzqReps((v) => v + 1)}
                  aria-label="Sumar una repetición izquierda"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <label
            className="a-lbl a-t-label"
            htmlFor={`peso-${ej.id}-${serie.numero_serie}`}
            data-testid={esUni ? "badge-peso-unilateral" : undefined}
          >
            Peso{esUni ? " por lado" : ""}
          </label>
          <div className="a-stepper">
            <button
              type="button"
              disabled={serie.peso_kg <= 0}
              onClick={() => {
                setPesoDraft(null);
                handleAdjustPeso(-pasoPeso);
              }}
              aria-label={`Restar ${fmtAr.format(pasoPeso)} kg`}
              data-testid="peso-decrement-btn"
            >
              −{fmtAr.format(pasoPeso)}
            </button>
            <div className={`a-val ${pesoWarn ? "a-warn" : ""}`}>
              <input
                id={`peso-${ej.id}-${serie.numero_serie}`}
                className={`a-t-mi${(pesoDraft ?? fmtAr.format(serie.peso_kg)).length >= 5 ? " a-long" : ""}`}
                style={{ ["--n" as string]: String(Math.max(1, (pesoDraft ?? fmtAr.format(serie.peso_kg)).length)) }}
                type="text"
                inputMode="decimal"
                min="0"
                max="500"
                autoComplete="off"
                aria-label="Peso en kilogramos"
                aria-invalid={pesoWarn || undefined}
                value={pesoDraft ?? fmtAr.format(serie.peso_kg)}
                onFocus={() => setPesoDraft((d) => (campoVacio(d) ? "" : fmtAr.format(serie.peso_kg)))}
                onChange={(e) => {
                  const next = e.target.value;
                  setPesoDraft(next);
                  handleDirectUpdatePeso(parsearPesoDecimal(next));
                }}
                onBlur={() => setPesoDraft((d) => (campoVacio(d) ? "" : null))}
              />
              <span className="a-t-sec">kg</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPesoDraft(null);
                handleAdjustPeso(pasoPeso);
              }}
              aria-label={`Sumar ${fmtAr.format(pasoPeso)} kg`}
              data-testid="peso-increment-btn"
            >
              +{fmtAr.format(pasoPeso)}
            </button>
          </div>
        </>
      )}

      {atypicalPrompt && (
        <div
          className="a-kgwarn"
          role="alert"
          id="kgWarn"
          data-testid="atypical-confirmation-dialog"
          data-zona={atypicalPrompt.zona}
        >
          {atypicalPrompt.encabezado && (
            <b className="a-t-bs" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <TriangleAlert width={16} height={16} className="a-i" /> {atypicalPrompt.encabezado}
            </b>
          )}
          <span
            className={atypicalPrompt.encabezado ? "a-t-sec" : "a-t-bs"}
            style={!atypicalPrompt.encabezado ? { display: "flex", gap: 6, alignItems: "center" } : undefined}
          >
            {!atypicalPrompt.encabezado && <TriangleAlert width={16} height={16} className="a-i" />}
            {atypicalPrompt.mensaje}
          </span>
          <div className="a-two">
            <button
              type="button"
              className="a-mini a-ghost"
              onClick={() => setAtypicalPrompt(null)}
              data-testid="atypical-corregir-btn"
            >
              Corregir
            </button>
            <button
              type="button"
              className="a-mini"
              data-testid="atypical-confirmar-btn"
              onClick={() =>
                conCandado(() => {
                  setAtypicalPrompt(null);
                  if (esUni) {
                    const par = uniSplit
                      ? { D: { kg: serie.peso_kg, reps: serie.reps_hechas }, I: { kg: uniIzqKg, reps: uniIzqReps } }
                      : { D: { kg: serie.peso_kg, reps: serie.reps_hechas }, I: { kg: serie.peso_kg, reps: serie.reps_hechas } };
                    handleRegistrarParUnilateral(par, true);
                  } else handleRegistrarSerie(true);
                })
              }
            >
              Sí, es correcto
            </button>
          </div>
        </div>
      )}
    </>
  );
}
