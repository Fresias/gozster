"use client";

import * as React from "react";
import type { Ejercicio } from "@/types/database.types";
import { Button } from "@/components/ui/button";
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
import { Field } from "@/components/ui/field";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { StudioButton } from "@/components/coach/glass";
import { afinidadSustituto, sugerirSustitutos } from "@/lib/sugerir-sustitutos";
import { useVolverFoco } from "../use-volver-foco";

const MAX_RESULTADOS = 30;
const ETIQUETA_AFINIDAD = ["Mismo patrón y enfoque", "Mismo patrón", "Mismo grupo muscular", null] as const;

export interface SustituirEjercicioModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Ejercicio del catálogo que hoy ocupa la fila (puede faltar si ya no está en el catálogo). */
  ejercicioActual: Ejercicio | null;
  nombreActual: string;
  catalogoEjercicios: Ejercicio[];
  onSustituir: (nuevo: Ejercicio) => void;
}

/** GOZS-1500: sustituir un ejercicio de la rutina conservando la prescripción, con sugerencias. */
export function SustituirEjercicioModal({
  isOpen,
  onClose,
  ejercicioActual,
  nombreActual,
  catalogoEjercicios,
  onSustituir,
}: SustituirEjercicioModalProps) {
  const [busqueda, setBusqueda] = React.useState("");
  useVolverFoco(isOpen);

  React.useEffect(() => {
    if (isOpen) setBusqueda("");
  }, [isOpen]);

  const resultados = React.useMemo(
    () => sugerirSustitutos(ejercicioActual, catalogoEjercicios, busqueda).slice(0, MAX_RESULTADOS),
    [ejercicioActual, catalogoEjercicios, busqueda],
  );
  const hayBusqueda = busqueda.trim() !== "";

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        layout="sections"
        size="lg"
        fullOnMobile
        aria-labelledby="sustituir-ejercicio-title"
        data-testid="sustituir-ejercicio-modal"
      >
        <DialogHeader>
          <DialogTitle id="sustituir-ejercicio-title">Sustituir {nombreActual}</DialogTitle>
          <DialogDescription>
            El nuevo ejercicio conserva series, repeticiones, descanso, notas y superserie. Lo ya
            registrado por el alumno no cambia.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          <Field label="Buscar otro ejercicio" htmlFor="sustituir-ejercicio-busqueda">
            <SearchInput
              id="sustituir-ejercicio-busqueda"
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onClear={() => setBusqueda("")}
              placeholder="Nombre, código, músculo o alias…"
              data-testid="sustituir-ejercicio-busqueda"
            />
          </Field>

          <div className="space-y-2">
            <span className="s-t-label block text-muted-foreground">
              {hayBusqueda ? "Resultados" : "Sugerencias"}
            </span>
            {resultados.length === 0 ? (
              <EmptyState
                title={hayBusqueda ? "Sin resultados" : "Sin sugerencias"}
                description={
                  hayBusqueda
                    ? "Probá con otro nombre o músculo."
                    : "No hay ejercicios con el mismo patrón o grupo muscular. Buscá uno en la biblioteca."
                }
                data-testid="sustituir-ejercicio-vacio"
              />
            ) : (
              <ul className="space-y-1" data-testid="sustituir-ejercicio-lista">
                {resultados.map((ej) => {
                  const afinidad = ejercicioActual ? ETIQUETA_AFINIDAD[afinidadSustituto(ejercicioActual, ej)] : null;
                  return (
                    <li key={ej.id}>
                      <ListRow
                        as="div"
                        size="compact"
                        title={ej.codigo ? `${ej.codigo} · ${ej.nombre}` : ej.nombre}
                        detail={[afinidad, ej.patron_movimiento, ej.enfoque].filter(Boolean).join(" · ")}
                        trailing={
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onSustituir(ej)}
                            aria-label={`Sustituir por ${ej.nombre}`}
                            data-testid={`sustituir-ejercicio-opcion-${ej.id}`}
                          >
                            Elegir
                          </Button>
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </DialogBody>

        <DialogFooter>
          <StudioButton variant="secondary" onClick={onClose}>
            Cancelar
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
