"use client";

import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import { tagToSlug } from "@/lib/rutinas-biblioteca";
import {
  GRUPOS_MUSCULARES_MACRO_V12,
  EQUIPAMIENTO_TAGS_V12,
  BLOQUES_CATALOGO_V12,
  NIVELES_CATALOGO_V12,
  MOLESTIAS_EXCLUSION_V12,
} from "@/lib/catalogo-ejercicios-v12";
import { Plus } from "@/components/ui/icons";
import { StudioInput, StudioButton, StudioSelect } from "@/components/coach/glass";
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import type { BloqueFaceta, FiltrosPrincipales } from "@/lib/filtros-ejercicios";

interface PropsFiltrosBibliotecaEjercicios {
  modoServidor: boolean;
  grupoMuscular: string;
  aplicarFiltro: (aplicar: () => void) => void;
  setGrupoMuscular: React.Dispatch<React.SetStateAction<string>>;
  setSoloBarra: React.Dispatch<React.SetStateAction<boolean>>;
  soloBarra: boolean;
  setSoloUnilateral: React.Dispatch<React.SetStateAction<boolean>>;
  soloUnilateral: boolean;
  setSoloAltoRendimiento: React.Dispatch<React.SetStateAction<boolean>>;
  soloAltoRendimiento: boolean;
  busqueda: string;
  handleBusquedaChange: (valor: string) => void;
  handleOpenCreate: () => void;
  facetas: BloqueFaceta[];
  principales: FiltrosPrincipales;
  setPrincipales: React.Dispatch<React.SetStateAction<FiltrosPrincipales>>;
  equipamientoFiltro: string;
  setEquipamientoFiltro: React.Dispatch<React.SetStateAction<string>>;
  bloqueFiltro: string;
  setBloqueFiltro: React.Dispatch<React.SetStateAction<string>>;
  setFamiliaFiltro: React.Dispatch<React.SetStateAction<string>>;
  familiaFiltro: string;
  familiasDisponibles: string[];
  nivelFiltro: string;
  setNivelFiltro: React.Dispatch<React.SetStateAction<string>>;
  molestiaExcluida: string;
  setMolestiaExcluida: React.Dispatch<React.SetStateAction<string>>;
}

/** Buscador y filtros de la biblioteca. */
export function FiltrosBibliotecaEjercicios({
  modoServidor,
  grupoMuscular,
  aplicarFiltro,
  setGrupoMuscular,
  setSoloBarra,
  soloBarra,
  setSoloUnilateral,
  soloUnilateral,
  setSoloAltoRendimiento,
  soloAltoRendimiento,
  busqueda,
  handleBusquedaChange,
  handleOpenCreate,
  facetas,
  principales,
  setPrincipales,
  equipamientoFiltro,
  setEquipamientoFiltro,
  bloqueFiltro,
  setBloqueFiltro,
  setFamiliaFiltro,
  familiaFiltro,
  familiasDisponibles,
  nivelFiltro,
  setNivelFiltro,
  molestiaExcluida,
  setMolestiaExcluida,
}: PropsFiltrosBibliotecaEjercicios) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <div
      className="flex flex-col gap-3 border-b border-border pb-4"
      data-testid="ejercicios-filters-container"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Fichas de filtro por grupo muscular (R6: se desplazan dentro de su contenedor) */}
        {!modoServidor && (
        <div className="s-desplaza w-full min-w-0 py-0.5 sm:w-auto">
          <div
            className="flex w-max items-center gap-1.5"
            data-testid="ejercicios-musculo-filter"
          >
            {["Todos", ...GRUPOS_MUSCULARES_MACRO_V12].map((grupo) => {
              const isSelected = grupoMuscular === grupo;
              const slug = tagToSlug(grupo);
              return (
                <ChipButton
                  key={grupo}
                  onClick={() => aplicarFiltro(() => setGrupoMuscular(grupo))}
                  data-testid={`filtro-musculo-${slug}`}
                  pressed={isSelected}
                >
                  {grupo}
                </ChipButton>
              );
            })}
            <ChipButton
              onClick={() => aplicarFiltro(() => setSoloBarra((v) => !v))}
              data-testid="filtro-barra"
              pressed={soloBarra}
            >
              Barra
            </ChipButton>
            <ChipButton
              onClick={() => aplicarFiltro(() => setSoloUnilateral((v) => !v))}
              data-testid="filtro-unilateral"
              pressed={soloUnilateral}
            >
              Unilateral
            </ChipButton>
            <ChipButton
              onClick={() => aplicarFiltro(() => setSoloAltoRendimiento((v) => !v))}
              data-testid="filtro-alto-rendimiento"
              pressed={soloAltoRendimiento}
            >
              Alto rendimiento
            </ChipButton>
          </div>
        </div>
        )}

        {/* Búsqueda y botón de acción */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <StudioInput
            busqueda
            className="w-full sm:w-64"
            value={busqueda}
            onValueChange={handleBusquedaChange}
            placeholder="Buscar por nombre, alias o código…"
            aria-label="Buscar ejercicios"
            data-testid="search-ejercicios-input"
          />
          <StudioButton className="shrink-0" onClick={handleOpenCreate} data-testid="btn-nuevo-ejercicio">
            <Plus className="s-ic s-ic-16" aria-hidden="true" />
            Nuevo ejercicio
          </StudioButton>
        </div>
      </div>

      {modoServidor && (
        <>
          {/* GOZS-1501: principales patrón y enfoque; secundarios grupo muscular y equipamiento. */}
          <FiltrosPrincipalesEjercicios
            facetas={facetas}
            valor={principales}
            onChange={(v) => setPrincipales(v)}
            testIdPrefix="biblioteca"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="biblioteca-secundarios">
            <StudioSelect
              size="sm"
              aria-label="Filtrar por grupo muscular"
              value={grupoMuscular === "Todos" ? "" : grupoMuscular}
              onValueChange={(v) => setGrupoMuscular(v || "Todos")}
              placeholder="Todos los grupos musculares"
              options={GRUPOS_MUSCULARES_MACRO_V12}
              data-testid="biblioteca-filtro-grupo"
            />
            <StudioSelect
              size="sm"
              aria-label="Filtrar por equipamiento"
              value={equipamientoFiltro}
              onValueChange={setEquipamientoFiltro}
              placeholder="Todo el equipamiento"
              options={EQUIPAMIENTO_TAGS_V12}
              data-testid="biblioteca-filtro-equipamiento"
            />
          </div>
        </>
      )}

      {/* Filtros avanzados v1.2: bloque, familia, equipamiento (12), nivel y exclusión por molestia */}
      {!modoServidor && (
      <div
        className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5"
        data-testid="ejercicios-filtros-v12"
      >
        <StudioSelect
          size="sm"
          aria-label="Filtrar por bloque"
          value={bloqueFiltro}
          onValueChange={(v) =>
            aplicarFiltro(() => {
              setBloqueFiltro(v);
              setFamiliaFiltro("");
            })
          }
          placeholder="Todos los bloques (11)"
          options={BLOQUES_CATALOGO_V12.map((b) => ({
            value: String(b.num),
            label: `${b.num}. ${b.nombre}`,
          }))}
          data-testid="filtro-bloque"
        />
        <StudioSelect
          size="sm"
          aria-label="Filtrar por familia"
          value={familiaFiltro}
          onValueChange={(v) => aplicarFiltro(() => setFamiliaFiltro(v))}
          placeholder="Todas las familias"
          options={familiasDisponibles}
          data-testid="filtro-familia"
        />
        <StudioSelect
          size="sm"
          aria-label="Filtrar por equipamiento"
          value={equipamientoFiltro}
          onValueChange={(v) => aplicarFiltro(() => setEquipamientoFiltro(v))}
          placeholder="Todo el equipamiento (12)"
          options={EQUIPAMIENTO_TAGS_V12}
          data-testid="filtro-equipamiento"
        />
        <StudioSelect
          size="sm"
          aria-label="Filtrar por nivel"
          value={nivelFiltro}
          onValueChange={(v) => aplicarFiltro(() => setNivelFiltro(v))}
          placeholder="Todos los niveles"
          options={NIVELES_CATALOGO_V12}
          data-testid="filtro-nivel"
        />
        <StudioSelect
          size="sm"
          aria-label="Excluir ejercicios según molestia"
          value={molestiaExcluida}
          onValueChange={(v) => aplicarFiltro(() => setMolestiaExcluida(v))}
          placeholder="Sin exclusión por molestia"
          options={MOLESTIAS_EXCLUSION_V12.map((m) => ({
            value: m,
            label: `Excluir: ${m}`,
          }))}
          data-testid="filtro-excluir-molestia"
        />
      </div>
      )}
    </div>
  );
}
