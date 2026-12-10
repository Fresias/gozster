import * as React from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Clapperboard, Plus } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import type { Ejercicio } from "@/types/database.types";

interface CatalogoEjerciciosListaProps {
  ejercicios: Ejercicio[];
  busqueda: string;
  onPreview: (ej: Ejercicio) => void;
  onAgregar: (ej: Ejercicio) => void;
}

/** Lista del catálogo del constructor, con estado vacío cuando la búsqueda no coincide. */
export function CatalogoEjerciciosLista({
  ejercicios,
  busqueda,
  onPreview,
  onAgregar,
}: CatalogoEjerciciosListaProps) {
  return (
    <div className="max-h-72 overflow-y-auto pr-1">
      {ejercicios.map((ej) => (
        <ListRow
          key={ej.id}
          as="div"
          title={
            <Button
              variant="link"
              size="sm"
              onClick={() => onPreview(ej)}
              aria-label={`Ver técnica de ${ej.nombre}`}
              data-testid={`catalog-preview-${ej.id}`}
            >
              <Clapperboard className="s-ic s-ic-16" aria-hidden="true" /> <span>{ej.nombre}</span>
            </Button>
          }
          detail={ej.musculos_principales.join(", ")}
          trailing={
            <Button size="sm" onClick={() => onAgregar(ej)}>
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              Agregar
            </Button>
          }
        />
      ))}
      {ejercicios.length === 0 && (
        <EmptyState
          size="compact"
          bordered={false}
          title={`No se encontraron ejercicios para “${busqueda}”.`}
          data-testid="catalog-empty-state"
        />
      )}
    </div>
  );
}
