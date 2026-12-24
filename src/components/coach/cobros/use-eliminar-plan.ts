import * as React from "react";
import { mensajeDeError } from "@/lib/mensaje-error";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";

/** Estado de la eliminación de un plan (GOZS-420). */
export function useEliminarPlan() {
  const eliminarPlan = useCobrosStore((s) => s.eliminarPlan);
  const tieneContratacionesActivas = useCobrosStore((s) => s.tieneContratacionesActivas);
  const contratacionesStudio = useCoachStudioStore((s) => s.contrataciones);

  const [abierto, setAbierto] = React.useState(false);
  const [plan, setPlan] = React.useState<PlanMembresiaConVigencia | null>(null);
  const [eliminando, setEliminando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const tieneAlumnosActivos = React.useMemo(() => {
    if (!plan) return false;
    return tieneContratacionesActivas(plan.id, contratacionesStudio);
  }, [plan, tieneContratacionesActivas, contratacionesStudio]);

  const abrir = (elegido: PlanMembresiaConVigencia) => {
    setPlan(elegido);
    setError(null);
    setAbierto(true);
  };

  const cerrar = () => {
    // El plan queda cargado: si se vaciara acá, la pregunta cambiaría durante la animación de salida.
    setAbierto(false);
  };

  const confirmar = async () => {
    if (!plan) return;
    try {
      setEliminando(true);
      setError(null);
      await eliminarPlan(plan.id);
      cerrar();
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(mensajeDeError(err, "No pudimos eliminar el plan.", "coach.cobros.eliminar_plan"));
      } else {
        setError("No pudimos eliminar el plan. Intentá de nuevo.");
      }
    } finally {
      setEliminando(false);
    }
  };

  return { abierto, plan, tieneAlumnosActivos, eliminando, error, abrir, cerrar, confirmar };
}

export type EliminacionPlan = ReturnType<typeof useEliminarPlan>;
