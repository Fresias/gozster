"use client";

import * as React from "react";
import type { Ejercicio } from "@/types/database.types";
import type { BuilderExercise } from "./constructor-tipos";
import type { ExercisePreviewData } from "./exercise-preview-modal";

/** Qué ventana del constructor está abierta y sobre qué ejercicio. */
export function useVentanasConstructor(catalogoEjercicios: Ejercicio[]) {
  const [showCatalogModal, setShowCatalogModal] = React.useState(false);
  const [swapTarget, setSwapTarget] = React.useState<BuilderExercise | null>(null);
  // GOZS-1500: sustitución general (sin molestia) conservando la prescripción
  const [sustituirTarget, setSustituirTarget] = React.useState<BuilderExercise | null>(null);
  const [previewEjercicio, setPreviewEjercicio] = React.useState<{
    data: ExercisePreviewData;
    catalogo: Ejercicio | null;
    builderEx?: BuilderExercise | null;
  } | null>(null);
  const abrirPreviewRutina = (ej: BuilderExercise) => {
    const cat = catalogoEjercicios.find((c) => c.id === ej.ejercicio_id);
    setPreviewEjercicio({
      data: {
        ...(cat ?? {}),
        id: ej.ejercicio_id,
        nombre: ej.nombre,
        musculos_principales: cat?.musculos_principales ?? [],
        musculos_secundarios: cat?.musculos_secundarios ?? [],
        url_video: ej.url_video ?? cat?.url_video ?? null,
        url_video_2: cat?.url_video_2 ?? null,
        comentario: cat?.comentario ?? null,
        notas: ej.notas || null,
      },
      catalogo: null,
      builderEx: ej,
    });
  };

  return {
    showCatalogModal, setShowCatalogModal,
    swapTarget, setSwapTarget,
    sustituirTarget, setSustituirTarget,
    previewEjercicio, setPreviewEjercicio,
    abrirPreviewRutina,
  };
}

export type VentanasConstructor = ReturnType<typeof useVentanasConstructor>;
