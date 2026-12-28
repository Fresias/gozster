"use client";

import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ArrowRightLeft, Check, ChevronLeft, ChevronRight, Copy, Plus } from "@/components/ui/icons";
import { StudioIconButton } from "@/components/coach/glass";
import { Ayuda } from "./constructor-comunes";
import { TAGS_RUTINA_PREDEFINIDAS } from "./constructor-tipos";
import type { BorradorRutina } from "./use-borrador-rutina";
import type { EdicionDias } from "./use-edicion-dias";

// GOZS-1488: comentarios, etiquetas y orden de días, compartidos con el Tablero semanal

export function ComentariosYEtiquetas({ borrador }: { borrador: BorradorRutina }) {
  const { comentarios, setComentarios, selectedTags, handleToggleTag } = borrador;
  return (
    <>
      <Field label="Comentarios y recomendaciones">
        <Input
          type="text"
          value={comentarios}
          onChange={(e) => setComentarios(e.target.value)}
          placeholder="Ej.: Enfocarse en sobrecarga progresiva y control excéntrico"
        />
      </Field>
      {/* Selector de etiquetas del plan (GOZS-360) */}
      <div className="space-y-2 md:col-span-2">
        <p id="routine-tags-rotulo" className="s-t-strong text-foreground">
          Etiquetas de la rutina
        </p>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-labelledby="routine-tags-rotulo"
          data-testid="routine-tags-selector"
        >
          {TAGS_RUTINA_PREDEFINIDAS.map((tag) => {
            const isSelected = selectedTags.includes(tag);
            return (
              <ChipButton
                key={tag}
                pressed={isSelected}
                icon={
                  isSelected ? (
                    <Check className="s-ic s-ic-16" aria-hidden="true" />
                  ) : (
                    <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  )
                }
                onClick={() => handleToggleTag(tag)}
                data-testid={`tag-${tag.toLowerCase().replace(/\s+/g, "-")}`}
              >
                {tag}
              </ChipButton>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Mover, duplicar y copiar el día elegido. */
export function AccionesDia({
  dias,
  soloLectura,
  edicion,
  onCopiarARutina,
}: {
  dias: number;
  soloLectura: boolean;
  edicion: EdicionDias;
  onCopiarARutina: () => void;
}) {
  const { selectedDayIdx, currentDay, handleMoveDay, handleDuplicateDay } = edicion;
  return (
    <>
      <StudioIconButton
        variant="outline"
        disabled={selectedDayIdx === 0}
        onClick={() => handleMoveDay(selectedDayIdx, "UP")}
        aria-label="Mover día a la izquierda"
        data-testid="move-day-up"
      >
        <ChevronLeft className="s-ic s-ic-20" aria-hidden="true" />
      </StudioIconButton>
      <StudioIconButton
        variant="outline"
        disabled={selectedDayIdx >= dias - 1}
        onClick={() => handleMoveDay(selectedDayIdx, "DOWN")}
        aria-label="Mover día a la derecha"
        data-testid="move-day-down"
      >
        <ChevronRight className="s-ic s-ic-20" aria-hidden="true" />
      </StudioIconButton>
      {!soloLectura && currentDay && (
        <>
          <Ayuda texto="Duplicar día">
            <StudioIconButton
              variant="outline"
              onClick={() => handleDuplicateDay(selectedDayIdx)}
              aria-label="Duplicar día"
              data-testid="duplicate-day"
            >
              <Copy className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
          </Ayuda>
          <Ayuda texto="Copiar día a otra rutina">
            <StudioIconButton
              variant="outline"
              onClick={onCopiarARutina}
              aria-label="Copiar día a otra rutina"
              data-testid="copy-day-to-routine"
            >
              <ArrowRightLeft className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
          </Ayuda>
        </>
      )}
    </>
  );
}
