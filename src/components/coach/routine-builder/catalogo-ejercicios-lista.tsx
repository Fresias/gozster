import * as React from "react";
import { Button } from "@/components/ui/button";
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
    <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
      {ejercicios.map((ej) => (
        <div
          key={ej.id}
          className="flex items-center justify-between p-2 rounded-lg border border-border/50 bg-secondary/10 hover:bg-secondary/30 transition-colors"
        >
          <div>
            <button
              type="button"
              onClick={() => onPreview(ej)}
              aria-label={`Ver técnica de ${ej.nombre}`}
              className="font-bold text-xs text-foreground block text-left hover:underline cursor-pointer"
              data-testid={`catalog-preview-${ej.id}`}
            >
              <span aria-hidden="true">🎬</span> <span>{ej.nombre}</span>
            </button>
            <span className="text-[10px] text-muted-foreground">
              {ej.musculos_principales.join(", ")}
            </span>
          </div>
          <Button
            size="sm"
            className="h-7 text-xs font-semibold"
            onClick={() => onAgregar(ej)}
          >
            + Agregar
          </Button>
        </div>
      ))}
      {ejercicios.length === 0 && (
        <p
          className="py-6 text-center text-xs text-muted-foreground"
          data-testid="catalog-empty-state"
        >
          No se encontraron ejercicios para “{busqueda}”.
        </p>
      )}
    </div>
  );
}
