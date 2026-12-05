// <SeccionAproximacion> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { Check } from "@/components/athlete/icons";
import { fmtAr } from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function SeccionAproximacion({ vm }: { vm: EjercicioActivoVM }) {
  const {
    applyWarmupSetsToExercise, registerWarmupSet, setAproxSaltada, setAproxHechasPorEj,
    setPesoDraft, ej, pesoTrabajo, filasAprox, aproxHechas,
  } = vm;
  return (
    <section className="a-card a-appr" aria-label="Aproximación" data-testid="warmup-sets-section">
      <div className="a-appr-h">
        <div>
          <h2 className="a-t-title">Aproximación</h2>
          <span className="a-t-sec a-muted">
            Calculada desde tu peso de trabajo ({fmtAr.format(pesoTrabajo)} kg) · opcional
          </span>
        </div>
        <button
          type="button"
          className="a-link"
          onClick={() => setAproxSaltada((p) => ({ ...p, [ej.id]: true }))}
          data-testid={`warmup-btn-${ej.id}`}
        >
          Saltar
        </button>
      </div>
      {filasAprox.map((a, i) => (
        <div className="a-wrow" key={a.setNumber} data-testid={`warmup-set-card-${a.setNumber}`}>
          <span className="a-w a-t-label">W{a.setNumber}</span>
          <span>
            <b className="a-t-bs">
              {fmtAr.format(a.peso_kg)} × {a.reps}
            </b>{" "}
            <span className="a-t-sec a-muted">{a.descripcion}</span>
          </span>
          <button
            type="button"
            className={`a-mini ${aproxHechas[i] ? "a-done" : ""}`}
            aria-pressed={aproxHechas[i]}
            onClick={() => {
              if (aproxHechas[i]) return;
              registerWarmupSet(ej.id, { peso_kg: a.peso_kg, reps: a.reps });
              setAproxHechasPorEj((prev) => {
                const base = prev[ej.id] ?? [false, false, false, false];
                return { ...prev, [ej.id]: base.map((v, j) => (j === i ? true : v)) };
              });
            }}
          >
            {aproxHechas[i] ? (
              <>
                <Check width={14} height={14} className="a-i" /> Hecha
              </>
            ) : (
              "Registrar"
            )}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="a-btn"
        data-testid={`aproximacion-btn-${ej.id}`}
        onClick={() => {
          setPesoDraft(null);
          applyWarmupSetsToExercise(ej.id, filasAprox);
          setAproxSaltada((p) => ({ ...p, [ej.id]: true }));
        }}
      >
        Cargar {filasAprox.length} series
      </button>
    </section>
  );
}
