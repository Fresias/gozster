"use client";

import * as React from "react";
import { useAthleteStore } from "@/store/use-athlete-store";
import { debeBloquearPorCuestionario } from "@/lib/cuestionario-inicial";
import { CuestionarioInicial } from "@/components/athlete/cuestionario-inicial";

/**
 * GOZS-1495: el coach pidió el cuestionario en el alta y todavía no se envió. Se evalúa con el plan
 * persistido (perfil del alumno) y el cuestionario local, así que también rige y se levanta sin señal.
 */
export function useCuestionarioPendiente(): boolean {
  const requerido = useAthleteStore((s) => s.planAlumno?.alumnos?.[0]?.cuestionario_requerido);
  const cuestionario = useAthleteStore((s) => s.cuestionarioInicial);
  const onboardingCompletado = useAthleteStore((s) => s.onboardingCompletado);
  return onboardingCompletado === true && debeBloquearPorCuestionario(requerido, cuestionario);
}

/** Pantalla bloqueante: tapa toda la app (sin navegación) hasta que el alumno envía el cuestionario. */
export function CuestionarioInicialGate() {
  const pendiente = useCuestionarioPendiente();
  const [montado, setMontado] = React.useState(false);
  React.useEffect(() => setMontado(true), []);

  if (!montado || !pendiente) return null;

  return (
    <div
      className="a-onb-wrap"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cuestionario-inicial-titulo"
      data-testid="cuestionario-gate"
    >
      <div className="a-scroll">
        <div className="a-view">
          <div className="a-onb">
            <CuestionarioInicial obligatorio />
          </div>
        </div>
      </div>
    </div>
  );
}
