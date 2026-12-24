"use client";

import * as React from "react";
import type { Ejercicio } from "@/types/database.types";
import { CatalogoDialog } from "./catalogo-dialog";
import { QuickSwapDeRutina } from "./constructor-comunes";
import { CopiarDiaDialog } from "./copiar-dia-dialog";
import { ExercisePreviewModal } from "./exercise-preview-modal";
import { SustituirEjercicioModal } from "./sustituir-ejercicio-modal";
import type { CopiarDia } from "./use-copiar-dia";
import type { EdicionDias } from "./use-edicion-dias";
import type { FiltrosCatalogo } from "./use-filtros-catalogo";
import type { VentanasConstructor as EstadoVentanas } from "./use-ventanas-constructor";

/** Ventanas del constructor, las mismas en la vista clásica y en el Tablero semanal. */
export function VentanasConstructor({
  ventanas,
  filtros,
  edicion,
  copia,
  catalogoEjercicios,
  catalogoPorId,
  alumnoId,
  alumnoNombre,
  soloLectura,
  onAgregar,
}: {
  ventanas: EstadoVentanas;
  filtros: FiltrosCatalogo;
  edicion: EdicionDias;
  copia: CopiarDia;
  catalogoEjercicios: Ejercicio[];
  catalogoPorId: Map<string, Ejercicio>;
  alumnoId?: string;
  alumnoNombre: string;
  soloLectura: boolean;
  onAgregar: (ej: Ejercicio) => void;
}) {
  const {
    showCatalogModal, setShowCatalogModal,
    swapTarget, setSwapTarget,
    sustituirTarget, setSustituirTarget,
    previewEjercicio, setPreviewEjercicio,
  } = ventanas;
  const { currentDay, handleReplaceExerciseFromSwap } = edicion;
  return (
    <>
      <CatalogoDialog
        abierto={showCatalogModal}
        onCerrar={() => setShowCatalogModal(false)}
        filtros={filtros}
        onPreview={(ej) => setPreviewEjercicio({ data: ej, catalogo: ej })}
        onAgregar={onAgregar}
      />

      <ExercisePreviewModal
        exercise={previewEjercicio?.data ?? null}
        isOpen={previewEjercicio !== null}
        onClose={() => setPreviewEjercicio(null)}
        catalogoEjercicios={catalogoEjercicios}
        onQuickSwap={
          previewEjercicio?.builderEx && !soloLectura
            ? () => setSwapTarget(previewEjercicio.builderEx!)
            : undefined
        }
        onAddExercise={
          previewEjercicio?.catalogo
            ? (elegido) => {
                const ejObj =
                  (elegido.id ? catalogoPorId.get(elegido.id) : undefined) ??
                  previewEjercicio.catalogo!;
                onAgregar(ejObj);
              }
            : undefined
        }
      />

      <QuickSwapDeRutina
        swapTarget={swapTarget}
        setSwapTarget={setSwapTarget}
        alumnoId={alumnoId}
        alumnoNombre={alumnoNombre}
        catalogoEjercicios={catalogoEjercicios}
        onReemplazar={handleReplaceExerciseFromSwap}
      />

      <CopiarDiaDialog currentDay={currentDay} copia={copia} />
      <SustituirEjercicioModal
        isOpen={sustituirTarget !== null}
        onClose={() => setSustituirTarget(null)}
        ejercicioActual={sustituirTarget ? catalogoPorId.get(sustituirTarget.ejercicio_id) ?? null : null}
        nombreActual={sustituirTarget?.nombre ?? ""}
        catalogoEjercicios={catalogoEjercicios}
        onSustituir={(nuevo) => {
          if (sustituirTarget) handleReplaceExerciseFromSwap(sustituirTarget.id, nuevo);
          setSustituirTarget(null);
        }}
      />
    </>
  );
}
