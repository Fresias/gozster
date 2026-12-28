"use client";

import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Calendar, Dumbbell, Plus, Trash2 } from "@/components/ui/icons";
import { StudioButton, StudioIconButton } from "@/components/coach/glass";
import { claveDia, claveRutina } from "@/lib/validar-rutina";
import type { Ejercicio } from "@/types/database.types";
import { AlertaArchivados, Ayuda } from "./constructor-comunes";
import type { BuilderExercise } from "./constructor-tipos";
import { InterruptorRepetible, MarcaRepetible } from "./dia-repetible";
import type { BorradorRutina } from "./use-borrador-rutina";
import type { EdicionDias } from "./use-edicion-dias";
import type { ValidacionRutina } from "./use-validacion-rutina";

/** Cuerpo de la vista clásica: datos de la rutina, tira de días y ejercicios del día elegido. */
export function VistaDiaria({
  embedded,
  borrador,
  edicion,
  validacion,
  ejerciciosArchivados,
  comentariosYEtiquetas,
  accionesDia,
  renderEjercicio,
  onAbrirCatalogo,
  bloqueado = false,
}: {
  embedded: boolean;
  borrador: BorradorRutina;
  edicion: EdicionDias;
  validacion: ValidacionRutina;
  ejerciciosArchivados: Ejercicio[];
  comentariosYEtiquetas: React.ReactNode;
  accionesDia: React.ReactNode;
  renderEjercicio: (ej: BuilderExercise, index: number) => React.ReactNode;
  onAbrirCatalogo: () => void;
  /** Solo lectura o guardando: el interruptor «Repetible» no se puede tocar. */
  bloqueado?: boolean;
}) {
  const { planName, setPlanName, days, setDays } = borrador;
  const { selectedDayIdx, currentDay, openCircuit, irADia, handleAddDay, handleRemoveDay, renombrarDiaActual } = edicion;
  const { avisos, errorDe, propsCampo } = validacion;
  const diaId = currentDay?.id ?? "";

  // Studio v3 (L08): las fichas del mismo grupo de superserie comparten un riel de tinta (K46)
  const bloquesDelDia: Array<{ grupo: number | null; items: Array<{ ej: BuilderExercise; index: number }> }> = [];
  (currentDay?.ejercicios ?? []).forEach((ej, index) => {
    const ultimo = bloquesDelDia[bloquesDelDia.length - 1];
    if (ej.grupo_superserie !== null && ultimo && ultimo.grupo === ej.grupo_superserie) {
      ultimo.items.push({ ej, index });
    } else {
      bloquesDelDia.push({ grupo: ej.grupo_superserie, items: [{ ej, index }] });
    }
  });

  return (
    <div className="space-y-5">
      <AlertaArchivados
        ejercicios={ejerciciosArchivados}
        consejo=". Podés conservarlos para mantener el historial o reemplazarlos por un ejercicio vigente de la biblioteca oficial."
      />

      {/* Formulario de metadatos del plan */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Nombre de la rutina" error={errorDe(claveRutina)}>
          <Input
            type="text"
            value={planName}
            onChange={(e) => setPlanName(e.target.value)}
            placeholder="Ej.: Bloque de hipertrofia y fuerza"
            data-testid="plan-name-input"
            {...propsCampo(claveRutina)}
          />
        </Field>
        {comentariosYEtiquetas}
      </div>

      {/* Tira de días: las pestañas se desplazan solas; las acciones quedan fijas a la derecha (R6).
          En celular van debajo: al lado no le dejaban ancho a la tira y no se podía cambiar de día. */}
      <div className="flex flex-col gap-3 border-b border-border pb-3 md:flex-row md:items-center">
        <div className="s-desplaza flex min-w-0 items-center gap-2 md:flex-1">
          {days.map((d, idx) => (
            <ChipButton
              key={d.id}
              pressed={idx === selectedDayIdx}
              onClick={() => irADia(idx)}
              className="shrink-0"
              icon={d.repetible ? <MarcaRepetible /> : undefined}
            >
              {d.nombre.trim() || "Sin nombre"} ({d.ejercicios.length})
            </ChipButton>
          ))}
        </div>
        {/* `Ayuda` envuelve en un bloque de ancho completo: sin `w-auto` cada botón caía en su propio renglón. */}
        <div className="flex shrink-0 flex-wrap items-center gap-1 [&>div]:w-auto">
          {accionesDia}
          <Ayuda texto={days.length <= 1 ? "Una rutina necesita al menos un día" : undefined}>
            <span className="inline-flex">
              <StudioIconButton
                variant="outline"
                disabled={days.length <= 1}
                onClick={() => handleRemoveDay(selectedDayIdx)}
                aria-label="Borrar día"
                data-testid="remove-day"
              >
                <Trash2 className="s-ic s-ic-20 text-danger-soft-foreground" aria-hidden="true" />
              </StudioIconButton>
            </span>
          </Ayuda>
          <StudioButton size="sm" variant="outline" onClick={handleAddDay} data-testid="add-day-btn">
            <Plus className="s-ic s-ic-16" aria-hidden="true" />
            Agregar día
          </StudioButton>
        </div>
      </div>

      {/* Contenido del día seleccionado */}
      <div className="space-y-4">
        {days.length === 0 ? (
          <EmptyState
            icon={<Calendar className="s-ic s-ic-24" aria-hidden="true" />}
            title="No hay días precargados en la rutina."
            description="Creá un día para empezar a armar la rutina."
            data-testid="no-days-message"
            action={
              <StudioButton onClick={handleAddDay} data-testid="add-first-day-btn">
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Agregar día
              </StudioButton>
            }
          />
        ) : (
          <>
            {/* Fija al hacer scroll (md+): el acceso a la búsqueda de ejercicios queda a mano (GOZS-1489) */}
            <div
              className={`flex flex-wrap items-end justify-between gap-3 md:sticky md:top-0 md:z-10 md:py-2 ${
                embedded ? "bg-card" : "bg-background"
              }`}
              data-testid="builder-exercise-search-bar"
            >
              <Field
                label="Nombre del día:"
                className="w-full md:max-w-sm md:flex-1"
                error={errorDe(claveDia(diaId))}
              >
                <Input
                  id="day-name-input"
                  type="text"
                  value={currentDay?.nombre || ""}
                  onChange={(e) => renombrarDiaActual(e.target.value)}
                  placeholder="Ej.: Día 1 - Torso"
                  data-testid="day-name-input"
                  aria-label="Nombre del día"
                  {...propsCampo(claveDia(diaId))}
                />
              </Field>
              <div className="w-full md:w-auto">
                <StudioButton block onClick={() => onAbrirCatalogo()} data-testid="open-exercise-catalog-btn">
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  Agregar ejercicio del catálogo
                </StudioButton>
              </div>
            </div>

            <InterruptorRepetible
              repetible={currentDay?.repetible ?? false}
              disabled={bloqueado}
              onChange={(repetible) =>
                setDays((prev) => prev.map((d, idx) => (idx === selectedDayIdx ? { ...d, repetible } : d)))
              }
            />

            {currentDay?.ejercicios.length === 0 ? (
              <EmptyState
                size="compact"
                icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
                title="Día sin ejercicios"
                description={'No hay ejercicios cargados en este día. Hacé clic en «Agregar ejercicio del catálogo» para sumar el primero.'}
              >
                <p className="s-t-sec text-warning-soft-foreground" data-testid="dia-vacio-aviso">
                  {avisos[claveDia(diaId)]}.{" "}
                  <StudioButton variant="link" size="sm" onClick={() => handleRemoveDay()} data-testid="quitar-dia-btn">
                    Quitar este día
                  </StudioButton>
                </p>
              </EmptyState>
            ) : (
              <div className="space-y-3">
                {bloquesDelDia.map((bloque) => {
                  const tarjetas = bloque.items.map(({ ej, index }) => renderEjercicio(ej, index));

                  return bloque.grupo !== null ? (
                    <div
                      key={bloque.items[0]!.ej.id}
                      className="s-ss"
                      data-abierto={openCircuit !== null && openCircuit === bloque.grupo ? "true" : undefined}
                    >
                      {tarjetas}
                    </div>
                  ) : (
                    tarjetas
                  );
                })}

                <StudioButton
                  variant="outline"
                  size="lg"
                  block
                  onClick={() => onAbrirCatalogo()}
                  data-testid="add-another-exercise-btn"
                >
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  Agregar otro ejercicio
                </StudioButton>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
