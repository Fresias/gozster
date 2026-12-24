import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertCircle, Clapperboard, Plus } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { esEjercicioPropio, TEXTO_EJERCICIO_PROPIO } from "@/lib/catalogo-ejercicios-v12";
import type { Ejercicio } from "@/types/database.types";
import { ExerciseHoverPreview } from "./exercise-preview-modal";

interface CatalogoEjerciciosListaProps {
  ejercicios: Ejercicio[];
  busqueda: string;
  onPreview: (ej: Ejercicio) => void;
  onAgregar: (ej: Ejercicio) => void;
}

/**
 * Lista del catálogo del constructor, con estado vacío cuando la búsqueda no coincide.
 * En desktop, pasar el mouse por un resultado muestra su vista previa al costado (GOZS-1486).
 */
export function CatalogoEjerciciosLista({
  ejercicios,
  busqueda,
  onPreview,
  onAgregar,
}: CatalogoEjerciciosListaProps) {
  const [enVistaPrevia, setEnVistaPrevia] = React.useState<Ejercicio | null>(null);
  // Si la búsqueda cambió y el ejercicio ya no está en la lista, no se muestra.
  const vistaPrevia =
    enVistaPrevia && ejercicios.some((e) => e.id === enVistaPrevia.id) ? enVistaPrevia : null;

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_16rem] lg:gap-4">
      <div className="max-h-72 overflow-y-auto pr-1" onMouseLeave={() => setEnVistaPrevia(null)}>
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
            <div key={ej.id} onMouseEnter={() => setEnVistaPrevia(ej)} data-testid={`catalog-row-${ej.id}`}>
              <ListRow
                as="div"
                title={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StudioButton
                      plano
                      variant="link"
                      size="sm"
                      onClick={() => onPreview(ej)}
                      aria-label={`Ver técnica de ${ej.nombre}`}
                      data-testid={`catalog-preview-${ej.id}`}
                    >
                      <Clapperboard className="s-ic s-ic-16" aria-hidden="true" />{" "}
                      <span>{ej.nombre}</span>
                    </StudioButton>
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
                  <StudioButton plano size="sm" onClick={() => onAgregar(ej)} data-testid={`catalog-add-${ej.id}`}>
                    <Plus className="s-ic s-ic-16" aria-hidden="true" />
                    Agregar
                  </StudioButton>
                }
              />
            </div>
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
      {/* Solo desktop: en táctil no hay hover y la ficha se abre con el nombre.
          Alto fijo (= la lista): si creciera, el diálogo se re-centra y la fila bajo el mouse cambia. */}
      <div className="hidden lg:block lg:h-72 lg:overflow-y-auto">
        {vistaPrevia ? (
          <ExerciseHoverPreview exercise={vistaPrevia} />
        ) : (
          <p className="s-t-sec p-3 text-muted-foreground">
            Pasá el mouse sobre un ejercicio para ver su vista previa.
          </p>
        )}
      </div>
    </div>
  );
}
