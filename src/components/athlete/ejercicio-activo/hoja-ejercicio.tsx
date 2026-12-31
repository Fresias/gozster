// <HojaEjercicio> — partido de ejercicio-activo.tsx (GOZS-1128).
// GOZS-1846: hoja de RPE v10 (pieza 01): valor grande, pista de tramos con marca del objetivo,
// fila rápida 6–10 y estados guardando / error / sin conexión.
import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { CloudOff, Minus, Plus, TriangleAlert } from "@/components/athlete/icons";
import { fmtAr, PASOS_RPE, RPE_TICKS, textoRpe } from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function HojaEjercicio({ vm }: { vm: EjercicioActivoVM }) {
  const {
    updateSetField, rpeSheetSS, setRpeSheetSS, rpeAyuda, setRpeAyuda, clearRpeValidationError, isOnline,
  } = vm;
  const [guardando, setGuardando] = React.useState(false);
  const [errorGuardado, setErrorGuardado] = React.useState(false);
  // isSaving atómico: el ref corta el doble toque antes de que React vuelva a pintar.
  const guardandoRef = React.useRef(false);
  const abierta = rpeSheetSS !== null;

  React.useEffect(() => {
    if (!abierta) setErrorGuardado(false);
  }, [abierta]);

  const elegir = (valor: number) => {
    setErrorGuardado(false);
    setRpeSheetSS((p) => (p ? { ...p, valor } : p));
  };

  const guardar = async () => {
    if (!rpeSheetSS || guardandoRef.current) return;
    guardandoRef.current = true;
    setGuardando(true);
    setErrorGuardado(false);
    try {
      // La escritura va al store y a la cola offline; si algún día devuelve una promesa, se espera.
      await Promise.resolve(updateSetField(rpeSheetSS.exId, rpeSheetSS.num, "rpe_real", rpeSheetSS.valor));
      clearRpeValidationError();
      setRpeSheetSS(null);
    } catch {
      // El valor elegido queda en la hoja para reintentar.
      setErrorGuardado(true);
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  return (
    <AthleteSheet
      isOpen={abierta}
      onClose={() => setRpeSheetSS(null)}
      title="Tu RPE"
      dialogTestId="ss-rpe-sheet"
    >
      {rpeSheetSS && (
        <div className="a-rpe" aria-busy={guardando || undefined}>
          <div className="a-rpe-valor">
            <span className="a-rpe-eyebrow">
              Sentí la serie · {rpeSheetSS.nombre}, serie {rpeSheetSS.num}
            </span>
            <span className="a-rpe-num" data-testid="ss-rpe-sheet-valor" aria-live="polite">
              {fmtAr.format(rpeSheetSS.valor)}
            </span>
            <span className="a-rpe-objetivo" data-testid="ss-rpe-objetivo">
              {rpeSheetSS.objetivo !== null ? `Objetivo del plan: RPE ${fmtAr.format(rpeSheetSS.objetivo)}` : ""}
            </span>
          </div>

          <div className="a-rpe-pista">
            <button
              type="button"
              className="a-rpe-paso"
              disabled={rpeSheetSS.valor <= 6 || guardando}
              aria-label="Restar 0,5 de RPE"
              data-testid="ss-rpe-minus"
              onClick={() => elegir(Math.max(6, rpeSheetSS.valor - 0.5))}
            >
              <Minus />
            </button>
            <div className="a-rpe-tramos" aria-hidden="true" data-testid="ss-rpe-tramos">
              {PASOS_RPE.map((v) => (
                <i
                  key={v}
                  data-on={v <= rpeSheetSS.valor ? "true" : "false"}
                  data-objetivo={rpeSheetSS.objetivo === v ? "true" : undefined}
                />
              ))}
            </div>
            <button
              type="button"
              className="a-rpe-paso"
              disabled={rpeSheetSS.valor >= 10 || guardando}
              aria-label="Sumar 0,5 de RPE"
              data-testid="ss-rpe-plus"
              onClick={() => elegir(Math.min(10, rpeSheetSS.valor + 0.5))}
            >
              <Plus />
            </button>
          </div>
          <div className="a-rpe-escala" aria-hidden="true">
            {RPE_TICKS.map((t) => (t % 2 === 0 ? <b key={t}>{t}</b> : <span key={t}>{t}</span>))}
          </div>

          <div className="a-rpe-rapido" role="group" aria-label="Atajos de RPE">
            {RPE_TICKS.map((v) => (
              <button
                key={v}
                type="button"
                disabled={guardando}
                aria-pressed={rpeSheetSS.valor === v}
                onClick={() => elegir(v)}
              >
                {fmtAr.format(v)}
              </button>
            ))}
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

          {errorGuardado && (
            <div className="a-v10-aviso a-v10-aviso--er" role="alert" data-testid="ss-rpe-error">
              <TriangleAlert />
              <div>
                <b>No se guardó el RPE {fmtAr.format(rpeSheetSS.valor)}.</b>
                <span>Tu valor sigue acá. Reintentá cuando quieras.</span>
              </div>
            </div>
          )}
          {!isOnline && !errorGuardado && (
            <div className="a-v10-aviso a-v10-aviso--av" role="status" data-testid="ss-rpe-offline">
              <CloudOff />
              <div>
                <b>Sin conexión</b>
                <span>Se guarda en el teléfono y se sincroniza solo.</span>
              </div>
            </div>
          )}

          <button
            type="button"
            className="a-btn a-gym a-pill a-rpe-guardar"
            data-testid="ss-rpe-guardar"
            disabled={guardando}
            aria-busy={guardando || undefined}
            onClick={() => void guardar()}
          >
            {guardando ? (
              <>
                <span className="a-v10-spin" aria-hidden="true" />
                Guardando…
              </>
            ) : errorGuardado ? (
              "Reintentar"
            ) : isOnline ? (
              "Guardar RPE"
            ) : (
              "Guardar en el teléfono"
            )}
          </button>
        </div>
      )}
    </AthleteSheet>
  );
}
