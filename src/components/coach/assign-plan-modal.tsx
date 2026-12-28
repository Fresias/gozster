import * as React from "react";
import type { Perfil } from "@/types/database.types";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { CheckCircle, Zap } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { StudioButton } from "@/components/coach/glass";
import { ActivityLabels } from "@/components/coach/activity-labels";
import type { LabelActividadItem } from "@/lib/alumno-actividades";
import { PersonaAvatar } from "@/components/coach/persona-fila";

export interface AssignPlanModalProps {
  isOpen: boolean;
  onClose: () => void;
  alumnosSinPlan: Perfil[];
  onAssignPlan: (alumnoId: string) => Promise<void>;
  onSelectAlumno: (alumnoId: string) => void;
  onOpenAssignRoutine?: (alumno: Perfil) => void;
  getLabelsAlumno?: (alumnoId: string) => LabelActividadItem[];
}

export function AssignPlanModal({
  isOpen,
  onClose,
  alumnosSinPlan,
  onAssignPlan,
  onSelectAlumno,
  onOpenAssignRoutine,
  getLabelsAlumno,
}: AssignPlanModalProps) {
  const [loadingId, setLoadingId] = React.useState<string | null>(null);

  const handleAssign = async (alumno: Perfil) => {
    if (onOpenAssignRoutine) {
      onOpenAssignRoutine(alumno);
      return;
    }
    setLoadingId(alumno.id);
    try {
      await onAssignPlan(alumno.id);
    } finally {
      setLoadingId(null);
    }
  };


  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => !abierto && onClose()}>
      <DialogContent
        layout="sections"
        size="md"
        fullOnMobile
        aria-labelledby="assign-plan-modal-title"
        closeLabel="Cerrar modal de asignación"
      >
        <DialogHeader>
          <DialogTitle id="assign-plan-modal-title" className="flex items-center gap-2">
            <Zap className="s-ic s-ic-24" />
            Asignación urgente de rutina
          </DialogTitle>
          <DialogDescription className="s-t-sec">
            Alumnos con la cuota al día que necesitan una rutina activa para entrenar.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3">
          {alumnosSinPlan.length === 0 ? (
            <EmptyState
              bordered={false}
              icon={<CheckCircle className="s-ic s-ic-24 text-success-soft-foreground" />}
              title="Todos los alumnos tienen una rutina activa"
              description="No hay alumnos con la cuota al día que esperen una rutina."
              action={
                <StudioButton type="button" variant="outline" size="sm" onClick={onClose}>
                  Entendido
                </StudioButton>
              }
            />
          ) : (
            alumnosSinPlan.map((alumno) => (
              <Card
                key={alumno.id}
                className="s-card__cuerpo flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <PersonaAvatar nombre={alumno.nombre_completo} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="truncate s-t-strong text-foreground">
                        {alumno.nombre_completo}
                      </h3>
                      {getLabelsAlumno && <ActivityLabels labels={getLabelsAlumno(alumno.id)} />}
                    </div>
                    <p className="truncate s-t-sec text-muted-foreground">
                      {alumno.email ?? "Sin email registrado"}
                    </p>
                    <div className="mt-1 flex items-center gap-2">
                      <StatusBadge variant="warning" size="sm">Sin rutina activa</StatusBadge>
                      <StatusBadge variant="success" size="sm">Cuota al día</StatusBadge>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <StudioButton
                    plano
                    type="button"
                    variant="default"
                    size="sm"
                    loading={loadingId === alumno.id}
                    disabled={loadingId === alumno.id}
                    onClick={() => handleAssign(alumno)}
                    className="flex-1 sm:flex-none"
                  >
                    {loadingId === alumno.id ? "Asignando…" : "Asignar rutina"}
                  </StudioButton>
                  <StudioButton
                    plano
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onClose();
                      onSelectAlumno(alumno.id);
                    }}
                    className="flex-1 sm:flex-none"
                  >
                    Ver ficha
                  </StudioButton>
                </div>
              </Card>
            ))
          )}
        </DialogBody>

        <DialogFooter>
          <StudioButton type="button" variant="outline" size="sm" onClick={onClose}>
            Cerrar
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
