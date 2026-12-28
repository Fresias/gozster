"use client";

import * as React from "react";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import {
  EQUIPAMIENTO_TAGS_V12,
  GRUPOS_MUSCULARES_MACRO_V12,
  MOLESTIAS_EXCLUSION_V12,
  NIVELES_CATALOGO_V12,
} from "@/lib/catalogo-ejercicios-v12";
import type { Ejercicio } from "@/types/database.types";
import { CatalogoEjerciciosLista } from "./catalogo-ejercicios-lista";
import { CatalogoNoHabilitado, useCatalogoBloqueado } from "@/components/coach/organizacion/catalogo-no-habilitado";
import { ChipsFiltroCatalogo } from "./constructor-comunes";
import type { FiltrosCatalogo } from "./use-filtros-catalogo";

/** Catálogo de ejercicios en ventana. Los filtros viven en el constructor: sobreviven a cerrarla. */
export function CatalogoDialog({
  abierto: estaAbierto,
  onCerrar,
  filtros,
  onPreview,
  onAgregar,
}: {
  abierto: boolean;
  onCerrar: () => void;
  filtros: FiltrosCatalogo;
  onPreview: (ej: Ejercicio) => void;
  onAgregar: (ej: Ejercicio) => void;
}) {
  // GOZS-1769 (spec §7): sin catálogo habilitado para la org, aviso en lugar de la lista. La rutina sigue
  // con los ejercicios que ya tiene.
  const bloqueado = useCatalogoBloqueado();
  return (
    <Dialog open={estaAbierto} onOpenChange={(abierto) => !abierto && onCerrar()}>
      <DialogContent layout="sections" size="lg" fullOnMobile aria-labelledby="catalogo-maestro-titulo">
        <DialogHeader>
          <DialogTitle id="catalogo-maestro-titulo">
            Catálogo de ejercicios ({filtros.activosCount})
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {bloqueado ? <CatalogoNoHabilitado /> : <>
          <SearchInput
            placeholder="Buscar ejercicio por nombre, alias o código…"
            aria-label="Buscar ejercicio por nombre, alias o código"
            autoFocus
            value={filtros.busqueda}
            onChange={(e) => filtros.setBusqueda(e.target.value)}
            onClear={() => filtros.setBusqueda("")}
            data-testid="catalog-search-input"
          />
          <FiltrosPrincipalesEjercicios
            facetas={filtros.facetas}
            valor={filtros.principales}
            onChange={filtros.cambiarPrincipales}
            testIdPrefix="catalog"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="catalog-filtros-v12">
            <Select
              size="sm"
              aria-label="Filtrar catálogo por familia"
              value={filtros.familia}
              onChange={(e) => filtros.setFamilia(e.target.value)}
              placeholder="Todas las familias"
              options={filtros.familias}
              data-testid="catalog-filtro-familia"
            />
            <Select
              size="sm"
              aria-label="Filtrar catálogo por equipamiento"
              value={filtros.equipamiento}
              onChange={(e) => filtros.setEquipamiento(e.target.value)}
              placeholder="Todo el equipamiento (12)"
              options={EQUIPAMIENTO_TAGS_V12}
              data-testid="catalog-filtro-equipamiento"
            />
            <Select
              size="sm"
              aria-label="Filtrar catálogo por grupo muscular"
              value={filtros.grupo}
              onChange={(e) => filtros.setGrupo(e.target.value)}
              placeholder="Todos los grupos (12)"
              options={GRUPOS_MUSCULARES_MACRO_V12}
              data-testid="catalog-filtro-grupo"
            />
            <Select
              size="sm"
              aria-label="Filtrar catálogo por nivel"
              value={filtros.nivel}
              onChange={(e) => filtros.setNivel(e.target.value)}
              placeholder="Todos los niveles"
              options={NIVELES_CATALOGO_V12}
              data-testid="catalog-filtro-nivel"
            />
            <Select
              size="sm"
              aria-label="Excluir ejercicios por molestia"
              value={filtros.molestiaExcluida}
              onChange={(e) => filtros.setMolestiaExcluida(e.target.value)}
              placeholder="Sin exclusión por molestia"
              options={MOLESTIAS_EXCLUSION_V12.map((m) => ({
                value: m,
                label: `Excluir: ${m}`,
              }))}
              data-testid="catalog-filtro-excluir-molestia"
            />
          </div>
          <ChipsFiltroCatalogo filtros={filtros} testIdPrefix="catalog" />
          <CatalogoEjerciciosLista
            ejercicios={filtros.filtrados}
            busqueda={filtros.busqueda}
            onPreview={onPreview}
            onAgregar={onAgregar}
          />
          </>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
