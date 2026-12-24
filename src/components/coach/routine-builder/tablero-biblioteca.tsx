"use client";

import * as React from "react";
import { Chip, ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { AlertCircle, Plus, Video, X } from "@/components/ui/icons";
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import {
  EQUIPAMIENTO_TAGS_V12,
  esEjercicioPropio,
  GRUPOS_MUSCULARES_MACRO_V12,
  MOLESTIAS_EXCLUSION_V12,
  NIVELES_CATALOGO_V12,
  TEXTO_EJERCICIO_PROPIO,
} from "@/lib/catalogo-ejercicios-v12";
import type { Ejercicio } from "@/types/database.types";
import { ChipsFiltroCatalogo } from "./constructor-comunes";
import { ExerciseHoverPreview } from "./exercise-preview-modal";
import type { FiltrosCatalogo } from "./use-filtros-catalogo";
import type { TableroEdicion } from "./use-tablero-edicion";

const CATEGORIAS_MUSCULARES = [
  "Todos",
  "Pecho",
  "Espalda",
  "Piernas",
  "Hombros",
  "Brazos",
  "Core",
] as const;

/** Lo que la biblioteca recuerda aunque el tablero se cierre: panel abierto en celular y ficha bajo el mouse. */
export function useBibliotecaTablero() {
  const catalogSearchRef = React.useRef<HTMLInputElement>(null);
  const [catalogHover, setCatalogHover] = React.useState<Ejercicio | null>(null);
  const [isCatalogDrawerOpen, setIsCatalogDrawerOpen] = React.useState(false);
  return { catalogSearchRef, catalogHover, setCatalogHover, isCatalogDrawerOpen, setIsCatalogDrawerOpen };
}

/** Biblioteca lateral del tablero: buscar, filtrar, agregar o arrastrar al día. */
export function TableroBiblioteca({
  soloLectura,
  filtros,
  edicion,
  panel,
  setDraggedExerciseId,
}: {
  soloLectura: boolean;
  filtros: FiltrosCatalogo;
  edicion: TableroEdicion;
  panel: ReturnType<typeof useBibliotecaTablero>;
  setDraggedExerciseId: (id: string | null) => void;
}) {
  const { currentDay, handleAddExerciseToCurrentDay } = edicion;
  const { catalogSearchRef, catalogHover, setCatalogHover, isCatalogDrawerOpen, setIsCatalogDrawerOpen } = panel;
  const { filtrados: catalogoFiltrado } = filtros;
  return (
    <aside
      aria-label="Biblioteca de ejercicios del catálogo"
      // `sticky` también es el bloque contenedor de la vista previa absoluta (GOZS-1486), como lo era `relative`.
      className={`col-span-1 flex-col gap-3 border-t border-border pt-4 lg:sticky lg:top-4 lg:col-span-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0 ${
        isCatalogDrawerOpen ? "flex" : "hidden lg:flex"
      }`}
      data-testid="board-catalog-panel"
    >
      {/* Encabezado del catálogo */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="s-t-label text-subtle-foreground">Catálogo</div>
          <h4 className="s-t-bs text-foreground">Tu biblioteca</h4>
        </div>
        <IconButton
          size="sm"
          className="lg:hidden"
          aria-label="Cerrar biblioteca"
          onClick={() => setIsCatalogDrawerOpen(false)}
        >
          <X className="s-ic s-ic-16" aria-hidden="true" />
        </IconButton>
      </div>

      {/* Búsqueda en catálogo */}
      <SearchInput
        ref={catalogSearchRef}
        value={filtros.busqueda}
        onChange={(e) => filtros.setBusqueda(e.target.value)}
        onClear={() => filtros.setBusqueda("")}
        placeholder="Buscar por nombre, alias o código…"
        aria-label="Buscar ejercicio en la biblioteca"
        data-testid="board-catalog-search-input"
      />

      {/* Filtro por grupo muscular (legado + 12 macro v1.2) */}
      <div className="s-desplaza flex items-center gap-2 pb-1">
        {CATEGORIAS_MUSCULARES.map((cat) => (
          <ChipButton
            key={cat}
            pressed={filtros.grupo === cat}
            onClick={() => filtros.setGrupo(cat)}
            className="shrink-0"
            data-testid={`board-catalog-cat-${cat}`}
          >
            {cat}
          </ChipButton>
        ))}
        {GRUPOS_MUSCULARES_MACRO_V12.filter(
          (g) => !(CATEGORIAS_MUSCULARES as readonly string[]).includes(g),
        ).map((cat) => (
          <ChipButton
            key={cat}
            pressed={filtros.grupo === cat}
            onClick={() => filtros.setGrupo(cat)}
            className="shrink-0"
            data-testid={`board-catalog-cat-${cat}`}
          >
            {cat}
          </ChipButton>
        ))}
      </div>

      <FiltrosPrincipalesEjercicios
        facetas={filtros.facetas}
        valor={filtros.principales}
        onChange={filtros.cambiarPrincipales}
        testIdPrefix="board"
      />

      {/* Filtros v1.2 del panel lateral */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="board-catalog-filtros-v12">
        <Select
          size="sm"
          aria-label="Filtrar por familia"
          value={filtros.familia}
          onChange={(e) => filtros.setFamilia(e.target.value)}
          placeholder="Familia"
          options={filtros.familias}
          data-testid="board-filtro-familia"
        />
        <Select
          size="sm"
          aria-label="Filtrar por equipamiento"
          value={filtros.equipamiento}
          onChange={(e) => filtros.setEquipamiento(e.target.value)}
          placeholder="Equipamiento (12)"
          options={EQUIPAMIENTO_TAGS_V12}
          data-testid="board-filtro-equipamiento"
        />
        <Select
          size="sm"
          aria-label="Filtrar por nivel"
          value={filtros.nivel}
          onChange={(e) => filtros.setNivel(e.target.value)}
          placeholder="Nivel"
          options={NIVELES_CATALOGO_V12}
          data-testid="board-filtro-nivel"
        />
        <Select
          size="sm"
          className="sm:col-span-2"
          aria-label="Excluir ejercicios por molestia"
          value={filtros.molestiaExcluida}
          onChange={(e) => filtros.setMolestiaExcluida(e.target.value)}
          placeholder="Sin exclusión por molestia"
          options={MOLESTIAS_EXCLUSION_V12.map((m) => ({
            value: m,
            label: `Excluir: ${m}`,
          }))}
          data-testid="board-filtro-excluir-molestia"
        />
      </div>

      <ChipsFiltroCatalogo filtros={filtros} testIdPrefix="board" />
      {/* Vista previa al pasar el mouse (solo desktop), al costado de la biblioteca: no tapa ni agrega */}
      {catalogHover && catalogoFiltrado.some((e) => e.id === catalogHover.id) && (
        <div className="pointer-events-none absolute right-full top-0 z-10 mr-4 hidden w-72 lg:block">
          <ExerciseHoverPreview exercise={catalogHover} />
        </div>
      )}

      {/* Listado de ejercicios del catálogo */}
      <div className="flex-1 overflow-y-auto" onMouseLeave={() => setCatalogHover(null)}>
        {catalogoFiltrado.length === 0 ? (
          <EmptyState
            size="compact"
            bordered={false}
            title={`No se encontraron ejercicios para “${filtros.busqueda}”.`}
          />
        ) : (
          <ul className="flex flex-col">
            {catalogoFiltrado.map((ej) => (
              <li
                key={ej.id}
                draggable={!soloLectura}
                onDragStart={(e) => {
                  setDraggedExerciseId("catalogo");
                  e.dataTransfer.setData("application/json", JSON.stringify(ej));
                }}
                onDragEnd={() => setDraggedExerciseId(null)}
                onMouseEnter={() => setCatalogHover(ej)}
                data-testid={`board-catalog-item-${ej.id}`}
              >
                <ListRow
                  as="div"
                  size="double"
                  title={
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <span>{ej.nombre}</span>
                      {esEjercicioPropio(ej) && (
                        <Chip
                          variant="warning"
                          icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                          title={TEXTO_EJERCICIO_PROPIO}
                          data-testid={`board-catalog-propio-${ej.id}`}
                        >
                          (!) Propio
                        </Chip>
                      )}
                    </span>
                  }
                  detail={[ej.codigo, ej.musculos_principales?.[0]].filter(Boolean).join(" · ")}
                  meta={
                    ej.url_video ? (
                      <Chip icon={<Video className="s-ic s-ic-16" aria-hidden="true" />}>Video</Chip>
                    ) : undefined
                  }
                  trailing={
                    <IconButton
                      variant="outline"
                      aria-label={`Agregar ${ej.nombre} a ${currentDay?.nombre ?? "este día"}`}
                      onClick={() => {
                        handleAddExerciseToCurrentDay(ej);
                        // GOZS-1486: listo para buscar el siguiente sin borrar a mano.
                        filtros.setBusqueda("");
                        catalogSearchRef.current?.focus();
                      }}
                      data-testid={`board-catalog-add-${ej.id}`}
                    >
                      <Plus className="s-ic s-ic-16" aria-hidden="true" />
                    </IconButton>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
