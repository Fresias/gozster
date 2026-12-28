"use client";

import * as React from "react";
import { obtenerEjerciciosArchivadosEnRutina } from "@/lib/catalogo-ejercicios-v12";
import type { Ejercicio } from "@/types/database.types";
import type { BuilderDay } from "./constructor-tipos";

/** Cruce de la rutina con el catálogo: ficha por id y ejercicios archivados que todavía usa. */
export function useCatalogoDeRutina(days: BuilderDay[], catalogoEjercicios: Ejercicio[]) {
  const catalogoPorId = React.useMemo(
    () => new Map(catalogoEjercicios.map((c) => [c.id, c])),
    [catalogoEjercicios],
  );

  const ejerciciosArchivadosEnRutina = React.useMemo(
    () =>
      obtenerEjerciciosArchivadosEnRutina(
        days.flatMap((d) => d.ejercicios.map((e) => e.ejercicio_id)),
        catalogoEjercicios,
      ),
    [days, catalogoEjercicios],
  );

  return { catalogoPorId, ejerciciosArchivadosEnRutina };
}
