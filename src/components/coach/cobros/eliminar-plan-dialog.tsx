import * as React from "react";
import { Alert } from "@/components/ui/alert";
import type { EliminacionPlan } from "@/components/coach/cobros/use-eliminar-plan";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";

/** Confirmar la eliminación de un plan (GOZS-420). El estado vive en `useEliminarPlan`. */
export function EliminarPlanDialog({ eliminacion }: { eliminacion: EliminacionPlan }): React.JSX.Element {
  const { abierto, plan, tieneAlumnosActivos, eliminando, error, cerrar, confirmar } = eliminacion;

  return (
    <ConfirmacionStudio
      open={abierto}
      onOpenChange={(sigueAbierto) => !sigueAbierto && cerrar()}
      forceMount
      title={plan ? `¿Estás seguro de eliminar el plan ${plan.nombre}?` : "¿Estás seguro de eliminar el plan?"}
      titleId="eliminar-plan-titulo"
      description={
        tieneAlumnosActivos
          ? undefined
          : "Sale del catálogo y ya no se puede asignar. Los pagos registrados se conservan."
      }
      confirmLabel="Eliminar plan"
      busyLabel="Eliminando…"
      destructive
      busy={eliminando}
      confirmDisabled={tieneAlumnosActivos}
      error={error}
      onConfirm={() => void confirmar()}
      testIds={{
        cancel: "btn-cancelar-eliminar-plan",
        confirm: "btn-confirmar-eliminar-plan",
        error: "alerta-error-eliminar-plan",
      }}
      data-testid="dialog-eliminar-plan"
    >
      {tieneAlumnosActivos ? (
        <Alert variant="warning" data-testid="alerta-plan-con-contrataciones">
          No podés eliminarlo: hay alumnos con este plan.
        </Alert>
      ) : null}
    </ConfirmacionStudio>
  );
}
