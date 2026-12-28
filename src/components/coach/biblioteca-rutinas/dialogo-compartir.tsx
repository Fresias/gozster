"use client";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Users } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { StudioButton } from "@/components/coach/glass";
import type { PlanEntrenamiento, EntrenadorStaff } from "@/types/database.types";

interface PropsDialogoCompartirPlantilla {
  compartiendo: PlanEntrenamiento | null;
  cerrarCompartir: () => void;
  entrenadoresElegibles: EntrenadorStaff[];
  compartidosActualesSet: Set<string>;
  mutatingCoachId: string | null;
  revocarAccesoCoach: (plan: PlanEntrenamiento, coach: EntrenadorStaff) => Promise<void>;
  compartirConCoach: (plan: PlanEntrenamiento, coach: EntrenadorStaff) => Promise<void>;
  shareError: string | null;
}

/** Con qué entrenadores se comparte una plantilla. */
export function DialogoCompartirPlantilla({
  compartiendo,
  cerrarCompartir,
  entrenadoresElegibles,
  compartidosActualesSet,
  mutatingCoachId,
  revocarAccesoCoach,
  compartirConCoach,
  shareError,
}: PropsDialogoCompartirPlantilla) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <Dialog open={compartiendo !== null} onOpenChange={(o) => !o && cerrarCompartir()}>
      <DialogContent
        layout="sections"
        aria-labelledby="rutinas-compartir-titulo"
        data-testid="dialog-compartir-plantilla"
      >
        {compartiendo && (
          <>
            <DialogHeader>
              <DialogTitle id="rutinas-compartir-titulo">Compartir “{compartiendo.nombre}”</DialogTitle>
              <DialogDescription>
                Seleccioná los entrenadores que van a poder ver esta plantilla en modo solo lectura para duplicarla o asignarla.
              </DialogDescription>
            </DialogHeader>

            <DialogBody className="space-y-3">
              {entrenadoresElegibles.length === 0 ? (
                <EmptyState
                  size="compact"
                  bordered={false}
                  icon={<Users className="s-ic s-ic-24" aria-hidden="true" />}
                  title="No hay otros entrenadores activos disponibles para compartir."
                />
              ) : (
                <ul className="m-0 list-none p-0">
                  {entrenadoresElegibles.map((coach) => {
                    const estaCompartida = compartidosActualesSet.has(coach.id);
                    const cargando = mutatingCoachId === coach.id;
                    return (
                      <ListRow
                        key={coach.id}
                        as="li"
                        data-testid={`share-coach-row-${coach.id}`}
                        title={coach.nombre_completo}
                        meta={
                          estaCompartida ? (
                            <Badge variant="success" data-testid={`badge-coach-compartido-${coach.id}`}>
                              Compartida
                            </Badge>
                          ) : undefined
                        }
                        trailing={
                          estaCompartida ? (
                            <StudioButton
                              plano
                              size="sm"
                              variant="outline"
                              disabled={mutatingCoachId !== null}
                              data-testid={`btn-revocar-coach-${coach.id}`}
                              onClick={() => void revocarAccesoCoach(compartiendo, coach)}
                            >
                              {cargando ? "Revocando…" : "Revocar"}
                            </StudioButton>
                          ) : (
                            <StudioButton
                              plano
                              size="sm"
                              variant="default"
                              disabled={mutatingCoachId !== null}
                              data-testid={`btn-compartir-coach-${coach.id}`}
                              onClick={() => void compartirConCoach(compartiendo, coach)}
                            >
                              {cargando ? "Compartiendo…" : "Compartir"}
                            </StudioButton>
                          )
                        }
                      />
                    );
                  })}
                </ul>
              )}

              {shareError && (
                <Alert variant="destructive" data-testid="error-compartir-plantilla">
                  {shareError}
                </Alert>
              )}
            </DialogBody>

            <DialogFooter>
              <StudioButton variant="outline" data-testid="btn-cerrar-compartir" onClick={cerrarCompartir}>
                Cerrar
              </StudioButton>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
