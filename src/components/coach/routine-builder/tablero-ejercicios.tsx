"use client";

import * as React from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { Dumbbell, Plus } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { BuilderExercise } from "./constructor-tipos";
import type { TableroEdicion } from "./use-tablero-edicion";

/** Ejercicio sobre el que está el puntero; entre dos tarjetas o en los bordes de la columna, el más cercano. */
function ejercicioBajoElPuntero(e: React.DragEvent<HTMLElement>): string | null {
  let cercano: string | null = null;
  let minima = Infinity;
  for (const fila of e.currentTarget.querySelectorAll<HTMLElement>("li[data-ejercicio]")) {
    const { top, bottom } = fila.getBoundingClientRect();
    const distancia = Math.max(top - e.clientY, e.clientY - bottom, 0);
    if (distancia < minima) {
      minima = distancia;
      cercano = fila.dataset.ejercicio ?? null;
    }
  }
  return cercano;
}

/**
 * Columna del día: recibe ejercicios arrastrados de la biblioteca y ordena los suyos arrastrando. Con teclado
 * se ordena con los botones de subir y bajar de cada tarjeta.
 */
export function TableroEjercicios({
  soloLectura,
  edicion,
  catalogoActivosCount,
  draggedExerciseId,
  setDraggedExerciseId,
  setIsCatalogDrawerOpen,
  renderEjercicio,
  onOpenCatalog,
}: {
  soloLectura: boolean;
  edicion: TableroEdicion;
  catalogoActivosCount: number;
  /** Fila que se arrastra; "catalogo" si viene de la biblioteca. */
  draggedExerciseId: string | null;
  setDraggedExerciseId: (id: string | null) => void;
  setIsCatalogDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  renderEjercicio: (ex: BuilderExercise, exIdx: number, lista: BuilderExercise[]) => React.ReactNode;
  onOpenCatalog?: () => void;
}) {
  const { currentDay, handleAddExerciseToCurrentDay, handleDropExercise } = edicion;
  const [destinoId, setDestinoId] = React.useState<string | null>(null);
  const ordenando = draggedExerciseId !== null && draggedExerciseId !== "catalogo";
  const terminarArrastre = () => {
    setDraggedExerciseId(null);
    setDestinoId(null);
  };
  const nombreDia = currentDay?.nombre ?? "día";
  return (
    <section
      aria-label={`Ejercicios de ${currentDay?.nombre ?? "Día"}`}
      className="col-span-1 flex flex-col gap-4 lg:col-span-8"
      data-testid="board-exercises-column"
      data-destino={draggedExerciseId === "catalogo" ? "true" : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (ordenando) setDestinoId(ejercicioBajoElPuntero(e));
      }}
      onDrop={(e) => {
        e.preventDefault();
        terminarArrastre();
        if (ordenando) {
          const destino = ejercicioBajoElPuntero(e);
          if (destino) handleDropExercise(draggedExerciseId, destino);
          return;
        }
        try {
          const raw = e.dataTransfer.getData("application/json");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.id) handleAddExerciseToCurrentDay(parsed);
          }
        } catch {
          // Ignore parse errors
        }
      }}
    >
      {/* Encabezado del día */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="s-t-bs text-foreground">{currentDay?.nombre ?? "Día de entrenamiento"}</h3>
          <p className="s-t-sec text-muted-foreground">
            {(currentDay?.ejercicios.length ?? 0) === 0
              ? "Sin ejercicios configurados"
              : `${currentDay?.ejercicios.length} ejercicio(s) en este día`}
          </p>
        </div>

        {/* Botón para abrir la biblioteca bajo 1024 */}
        <StudioButton
          variant="secondary"
          size="sm"
          className="lg:hidden"
          onClick={() => setIsCatalogDrawerOpen((prev) => !prev)}
          data-testid="board-toggle-catalog-drawer"
        >
          <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
          Biblioteca ({catalogoActivosCount})
        </StudioButton>
      </div>

      {/* Listado de tarjetas de ejercicios */}
      {currentDay?.ejercicios.length === 0 ? (
        <EmptyState
          icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
          title="No hay ejercicios en este día todavía"
          description="Seleccioná ejercicios de la biblioteca lateral con el botón + o arrastralos directamente acá."
          data-testid="board-empty-day-state"
          action={
            <StudioButton className="lg:hidden" onClick={() => setIsCatalogDrawerOpen(true)}>
              Abrir biblioteca
            </StudioButton>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {currentDay?.ejercicios.map((ex, exIdx, lista) => {
            return (
              <li
                key={ex.id}
                className="rounded-xl"
                draggable={!soloLectura}
                onDragStart={(e) => {
                  setDraggedExerciseId(ex.id);
                  e.dataTransfer.setData("text/plain", ex.id);
                }}
                onDragEnd={terminarArrastre}
                data-ejercicio={ex.id}
                data-destino={ordenando && destinoId === ex.id && destinoId !== draggedExerciseId ? "true" : undefined}
                data-arrastrando={draggedExerciseId === ex.id ? "true" : undefined}
                data-testid={`board-exercise-card-${ex.id}`}
              >
                {renderEjercicio(ex, exIdx, lista)}
              </li>
            );
          })}
        </ul>
      )}

      {/* Agregar ejercicio al final de la lista */}
      <StudioButton
        variant="outline"
        size="lg"
        block
        onClick={() => (onOpenCatalog ? onOpenCatalog() : setIsCatalogDrawerOpen(true))}
        data-testid="board-add-exercise-btn"
      >
        <Plus className="s-ic s-ic-16" aria-hidden="true" />
        Agregar ejercicio al {nombreDia}
      </StudioButton>
    </section>
  );
}
