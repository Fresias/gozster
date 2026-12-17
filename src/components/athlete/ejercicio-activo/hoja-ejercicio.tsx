// <HojaEjercicio> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { fmtAr, PASOS_RPE, textoRpe } from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function HojaEjercicio({ vm }: { vm: EjercicioActivoVM }) {
  const {
    updateSetField, rpeSheetSS, setRpeSheetSS, rpeAyuda, setRpeAyuda, clearRpeValidationError,
  } = vm;
  return (
    <AthleteSheet
      isOpen={rpeSheetSS !== null}
      onClose={() => setRpeSheetSS(null)}
      title="Tu RPE"
      subtitle={rpeSheetSS?.nombre}
      dialogTestId="ss-rpe-sheet"
    >
      {rpeSheetSS && (
        <>
          <div className="a-tri-stepper">
            <button
              type="button"
              disabled={rpeSheetSS.valor <= 6}
              aria-label="Restar 0,5 de RPE"
              data-testid="ss-rpe-minus"
              onClick={() => setRpeSheetSS((p) => (p ? { ...p, valor: Math.max(6, p.valor - 0.5) } : p))}
            >
              −0,5
            </button>
            <span className="a-goal-rpe-num" data-testid="ss-rpe-sheet-valor" aria-live="polite">
              {fmtAr.format(rpeSheetSS.valor)}
            </span>
            <button
              type="button"
              disabled={rpeSheetSS.valor >= 10}
              aria-label="Sumar 0,5 de RPE"
              data-testid="ss-rpe-plus"
              onClick={() => setRpeSheetSS((p) => (p ? { ...p, valor: Math.min(10, p.valor + 0.5) } : p))}
            >
              +0,5
            </button>
          </div>
          {/* GOZS-1579: la ayuda de RPE vive en la hoja, único lugar donde se registra. */}
          <div className="a-lblrow">
            <span className="a-t-label a-muted">Qué es RPE</span>
            <button
              type="button"
              className="a-q"
              aria-label="Qué es RPE"
              aria-expanded={rpeAyuda}
              onClick={() => setRpeAyuda((v) => !v)}
            >
              ?
            </button>
          </div>
          {rpeAyuda && <div className="a-tip a-t-sec">{textoRpe(rpeSheetSS.valor)}</div>}
          <div className="a-rpe-row" role="group" aria-label="Atajos de RPE">
            {PASOS_RPE.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={rpeSheetSS.valor === v}
                onClick={() => setRpeSheetSS((p) => (p ? { ...p, valor: v } : p))}
              >
                {fmtAr.format(v)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="a-btn a-gym a-pill"
            data-testid="ss-rpe-guardar"
            onClick={() => {
              updateSetField(rpeSheetSS.exId, rpeSheetSS.num, "rpe_real", rpeSheetSS.valor);
              clearRpeValidationError();
              setRpeSheetSS(null);
            }}
          >
            Guardar RPE
          </button>
        </>
      )}
    </AthleteSheet>
  );
}
