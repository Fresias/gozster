"use client";

import * as React from "react";
import { StudioInput, StudioSelect } from "@/components/coach/glass";
import { StudioTabsSeccion } from "@/components/coach/glass/studio-tabs-seccion";
import { TAGS_FILTRO_BIBLIOTECA, tagToSlug } from "@/lib/rutinas-biblioteca";
import type { PlanEntrenamiento } from "@/types/database.types";

interface PropsFiltrosRutinas {
  subTab: string;
  setSubTab: React.Dispatch<React.SetStateAction<string>>;
  misPlantillasFiltradas: PlanEntrenamiento[];
  vigentesFiltradas: PlanEntrenamiento[];
  compartidasFiltradas: PlanEntrenamiento[];
  borradoresFiltrados: PlanEntrenamiento[];
  archivadasFiltradas: PlanEntrenamiento[];
  busqueda: string;
  setBusqueda: React.Dispatch<React.SetStateAction<string>>;
  selectedTag: string;
  setSelectedTag: React.Dispatch<React.SetStateAction<string>>;
}

/** Pestañas, buscador y etiquetas de la biblioteca de rutinas. */
export function FiltrosRutinas({
  subTab,
  setSubTab,
  misPlantillasFiltradas,
  vigentesFiltradas,
  compartidasFiltradas,
  borradoresFiltrados,
  archivadasFiltradas,
  busqueda,
  setBusqueda,
  selectedTag,
  setSelectedTag,
}: PropsFiltrosRutinas) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <div
      className="flex flex-col gap-3 border-b border-border pb-4"
      data-testid="rutinas-filters-container"
    >
      {/* Si pestañas y filtros no entran en una fila, los filtros bajan a la siguiente (GOZS-1282). */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        {/* Selectores de pestañas */}
        <div className="s-desplaza w-full min-w-0 py-0.5 sm:w-auto">
          <StudioTabsSeccion
            variante="segmentado"
            value={subTab}
            onChange={setSubTab}
            aria-label="Vistas de rutinas"
            data-testid="rutinas-sub-tabs"
            options={[
              { value: "plantillas", label: "Mis plantillas", "aria-label": "Mis plantillas", cuenta: misPlantillasFiltradas.length, testId: "tab-plantillas-maestras" },
              { value: "alumnos", label: "De alumnos", "aria-label": "De alumnos", cuenta: vigentesFiltradas.length, testId: "tab-de-alumnos" },
              { value: "compartidas", label: "Compartidas conmigo", "aria-label": "Compartidas conmigo", cuenta: compartidasFiltradas.length, testId: "tab-compartidas-conmigo" },
              { value: "borradores", label: "Borradores", cuenta: borradoresFiltrados.length, testId: "tab-borradores" },
              { value: "archivadas", label: "Archivadas", cuenta: archivadasFiltradas.length, testId: "tab-archivadas" },
            ]}
          />
        </div>

        {/* Filtros: Búsqueda y Chips de Objetivos */}
        <div className="flex shrink-0 flex-col gap-2.5 sm:flex-row sm:items-center">
          {/* Buscador reactivo */}
          <StudioInput
            busqueda
            className="w-full md:w-72"
            type="search"
            value={busqueda}
            onValueChange={setBusqueda}
            placeholder="Buscar por nombre o alumno"
            aria-label="Buscar rutinas"
            data-testid="search-rutinas-input"
          />

          {/* Filtro por objetivo (objetivo Rutinas.html: selector "Todos los objetivos") */}
          <div className="shrink-0" data-testid="rutinas-tags-filter">
            <StudioSelect
              value={selectedTag || "Todos"}
              onValueChange={setSelectedTag}
              aria-label="Filtrar por objetivo"
              data-testid="rutinas-objetivo-select"
              size="md"
              options={TAGS_FILTRO_BIBLIOTECA.map((tag) => ({
                value: tag,
                label: tag === "Todos" ? "Todos los objetivos" : tag,
                "data-testid": `tag-filter-${tagToSlug(tag)}`,
              }))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
