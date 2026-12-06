// <VistaTecnica> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { Tooltip1RM } from "@/components/athlete/tooltip-1rm";
import { isWarmup } from "@/lib/serie-tipo";
import { BARRAS, fmtAr, parsearPesoDecimal, PASOS_RPE, textoRpe } from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function VistaTecnica({ vm }: { vm: EjercicioActivoVM }) {
  const {
    updateSetField, serie, rpeAyuda, setRpeAyuda, barra, setBarra, barraKg, setBarraKg, barraDraft,
    setBarraDraft, ej, esDrop, usaBarra, t,
  } = vm;
  if (!serie) return null; // vive dentro de <TarjetaSerie>, que exige serie
  return (
    <details className="a-tec a-fold" data-testid="vista-tecnica">
      <summary className="a-fold-sum a-t-label" data-testid="vista-tecnica-resumen">
        Vista técnica
      </summary>
      <div className="a-tec-body">
      <div className="a-kv">
        <span className="a-t-label a-muted">Tipo de serie</span>
        <span
          className="a-chip a-t-label"
          data-testid={
            esDrop
              ? "fixed-dropset-badge"
              : isWarmup(serie.set_type)
                ? "fixed-warmup-badge"
                : "fixed-normal-badge"
          }
        >
          {esDrop ? "Drop set" : isWarmup(serie.set_type) ? "Aproximación" : "Normal"}
        </span>
      </div>
      <div className="a-kv">
        <span className="a-t-label a-muted">1RM estimado</span>
        <span className="a-t-sec">
          <b>{Math.round(serie.estimated1RM)} kg</b> <Tooltip1RM size="sm" />
        </span>
      </div>
      <div className="a-lblrow">
        <span className="a-t-label a-muted">Tu RPE</span>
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
      {rpeAyuda && <div className="a-tip a-t-sec">{textoRpe(serie.rpe_real)}</div>}
      <div className="a-rpe-row" role="group" aria-label="Tu RPE">
        {PASOS_RPE.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={serie.rpe_real === v}
            onClick={() => updateSetField(ej.id, serie.numero_serie, "rpe_real", v)}
          >
            {fmtAr.format(v)}
          </button>
        ))}
      </div>
      {usaBarra && (
      <details className="a-fold a-fold-sub" data-testid="calculadora-barra">
      <summary className="a-fold-sum a-t-label">Calculadora de barra y discos</summary>
      <div className="a-tec-body">
      <span className="a-t-label a-muted">Barra</span>
      <div className="a-seg a-stack" role="group" aria-label="Tipo de barra">
        {BARRAS.map((b) => (
          <button
            key={b.id}
            type="button"
            aria-pressed={barra === b.id}
            onClick={() => {
              setBarra(b.id);
              setBarraDraft(null);
              if (b.kg != null) setBarraKg(b.kg);
            }}
          >
            <span>{b.label}</span>
            <small>{b.kg != null ? `${b.kg} kg` : "a medida"}</small>
          </button>
        ))}
      </div>
      {barra === "otra" && (
        <label className="a-barkg a-t-sec" htmlFor="barIn">
          Peso de la barra{" "}
          <input
            id="barIn"
            inputMode="decimal"
            value={barraDraft ?? fmtAr.format(barraKg)}
            onFocus={() => setBarraDraft(fmtAr.format(barraKg))}
            onChange={(e) => {
              const next = e.target.value;
              setBarraDraft(next);
              setBarraKg(parsearPesoDecimal(next));
            }}
            onBlur={() => setBarraDraft(null)}
          />{" "}
          kg
        </label>
      )}
      {t && (
        <div className="a-plates" style={{ display: "grid", gap: 6 }}>
          <span className="a-t-label a-muted">Carga por lado</span>
          <span className="a-t-mm">
            {t.perSide >= 0 ? fmtAr.format(t.perSide) : "—"} <span className="a-t-sec a-muted">kg</span>
          </span>
          {t.discos.length > 0 && (
            <div className="a-pchips" aria-label="Discos por lado">
              {t.discos.map((p, i) => (
                <span key={i} className={`a-pchip a-t-label ${p >= 10 ? "a-big" : ""}`}>
                  {fmtAr.format(p)}
                </span>
              ))}
            </div>
          )}
          {t.perSide < 0 && <small className="a-t-sec a-muted">El peso es menor que la barra.</small>}
          {t.resto > 0.01 && (
            <small className="a-t-sec a-muted">Quedan {fmtAr.format(t.resto)} kg sin disco exacto.</small>
          )}
        </div>
      )}
      </div>
      </details>
      )}
      </div>
    </details>
  );
}
