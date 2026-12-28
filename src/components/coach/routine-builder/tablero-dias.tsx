"use client";

import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Pencil, X } from "@/components/ui/icons";
import type { RenombrarDia, TableroEdicion } from "./use-tablero-edicion";
import { MarcaRepetible } from "./dia-repetible";

/** Fichas de los días del tablero, con renombrar y eliminar en la activa. */
export function TableroDias({
  edicion,
  renombrar,
  accionesDia,
}: {
  edicion: TableroEdicion;
  renombrar: RenombrarDia;
  accionesDia?: React.ReactNode;
}) {
  const { days, selectedDayIdx, setSelectedDayIdx, handleAddDay, handleRemoveDay } = edicion;
  const {
    editingDayNameIdx,
    setEditingDayNameIdx,
    tempDayName,
    setTempDayName,
    handleStartRenameDay,
    handleConfirmRenameDay,
  } = renombrar;
  return (
    <nav
      aria-label="Días de la rutina"
      className="s-desplaza border-b border-border pb-3"
      data-testid="board-days-chips-container"
    >
      <div className="flex items-center gap-2">
        {days.map((dia, idx) => {
          const isSelected = selectedDayIdx === idx;
          const isEditing = editingDayNameIdx === idx;
          return (
            <div key={dia.id} className="inline-flex shrink-0 items-center gap-1">
              {isEditing ? (
                <Input
                  type="text"
                  size="sm"
                  aria-label={`Nombre del día ${idx + 1}`}
                  value={tempDayName}
                  autoFocus
                  onChange={(e) => setTempDayName(e.target.value)}
                  onBlur={() => handleConfirmRenameDay(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleConfirmRenameDay(idx);
                    if (e.key === "Escape") setEditingDayNameIdx(null);
                  }}
                  data-testid={`board-day-rename-input-${idx}`}
                />
              ) : (
                <ChipButton
                  pressed={isSelected}
                  count={dia.ejercicios.length}
                  icon={dia.repetible ? <MarcaRepetible /> : undefined}
                  onClick={() => setSelectedDayIdx(idx)}
                  onDoubleClick={() => handleStartRenameDay(idx)}
                  data-testid={`board-day-chip-${idx}`}
                >
                  {dia.nombre}
                </ChipButton>
              )}

              {/* Acciones de día en la ficha activa */}
              {isSelected && !isEditing && (
                <>
                  <IconButton
                    size="sm"
                    aria-label="Renombrar este día"
                    onClick={() => handleStartRenameDay(idx)}
                    data-testid={`board-day-rename-btn-${idx}`}
                  >
                    <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                  </IconButton>
                  {days.length > 1 && (
                    <IconButton
                      size="sm"
                      aria-label="Eliminar este día"
                      onClick={() => handleRemoveDay(idx)}
                      data-testid={`board-day-remove-${idx}`}
                    >
                      <X className="s-ic s-ic-16" aria-hidden="true" />
                    </IconButton>
                  )}
                </>
              )}
            </div>
          );
        })}

        <ChipButton variant="add" onClick={handleAddDay} className="shrink-0" data-testid="board-add-day-btn">
          Día
        </ChipButton>
        {accionesDia}
      </div>
    </nav>
  );
}
