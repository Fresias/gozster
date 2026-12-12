import * as React from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertCircle, Clapperboard, Plus } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { esEjercicioPropio, TEXTO_EJERCICIO_PROPIO } from "@/lib/catalogo-ejercicios-v12";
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
      {ejercicios.map((ej) => {
        const esPropio = esEjercicioPropio(ej);
        const detallePartes = [
          ej.codigo ?? null,
          ej.nivel ?? null,
          (ej.grupo_muscular_macro && ej.grupo_muscular_macro.length > 0
            ? ej.grupo_muscular_macro
            : ej.musculos_principales
          ).join(", "),
        ].filter(Boolean);

        return (
          <ListRow
            key={ej.id}
            as="div"
            title={
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => onPreview(ej)}
                  aria-label={`Ver técnica de ${ej.nombre}`}
                  data-testid={`catalog-preview-${ej.id}`}
                >
                  <Clapperboard className="s-ic s-ic-16" aria-hidden="true" />{" "}
                  <span>{ej.nombre}</span>
                </Button>
                {esPropio && (
                  <Chip
                    variant="warning"
                    icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                    title={TEXTO_EJERCICIO_PROPIO}
                    data-testid={`catalog-propio-${ej.id}`}
                  >
                    (!) Propio
                  </Chip>
                )}
              </div>
            }
            detail={detallePartes.join(" · ")}
            trailing={
              <Button size="sm" onClick={() => onAgregar(ej)} data-testid={`catalog-add-${ej.id}`}>
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Agregar
              </Button>
            }
          />
        );
      })}
      {ejercicios.length === 0 && (
        <EmptyState
          size="compact"
          bordered={false}
          title={
            busqueda
              ? `No se encontraron ejercicios para “${busqueda}”.`
              : "No hay ejercicios que coincidan con los filtros seleccionados."
          }
          data-testid="catalog-empty-state"
        />
      )}
    </div>
  );
}
