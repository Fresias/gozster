import * as React from "react";
import type { Perfil } from "@/types/database.types";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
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

  const getInitials = (name: string) =>
    name
      .split(" ")
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();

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
            Asignación Urgente de Rutina
          </DialogTitle>
          <DialogDescription className="s-t-sec">
            Alumnos con membresía al día que necesitan plan activo para entrenar.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3">
          {alumnosSinPlan.length === 0 ? (
            <EmptyState
              bordered={false}
              icon={<CheckCircle className="s-ic s-ic-24 text-success-soft-foreground" />}
              title="¡Todos los alumnos tienen plan activo!"
              description="No hay atletas con cuota activa pendientes de rutina."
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
                  <Avatar size="md" aria-hidden="true">
                    <AvatarFallback>{getInitials(alumno.nombre_completo)}</AvatarFallback>
                  </Avatar>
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
                      <StatusBadge variant="warning" size="sm">Sin Plan Activo</StatusBadge>
                      <StatusBadge variant="success" size="sm">Cuota al día</StatusBadge>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    loading={loadingId === alumno.id}
                    disabled={loadingId === alumno.id}
                    onClick={() => handleAssign(alumno)}
                    className="flex-1 sm:flex-none"
                  >
                    {loadingId === alumno.id ? "Asignando..." : "Asignar Rutina"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onClose();
                      onSelectAlumno(alumno.id);
                    }}
                    className="flex-1 sm:flex-none"
                  >
                    Ver Ficha
                  </Button>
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
