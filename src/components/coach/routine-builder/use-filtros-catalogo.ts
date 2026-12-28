"use client";

import * as React from "react";
import { esEjercicioArchivado, filtrarCatalogoEjercicios, obtenerFamiliasDisponibles } from "@/lib/catalogo-ejercicios-v12";
import { ordenarPorRelevanciaBusqueda } from "@/lib/buscar-ejercicio";
import {
  coincideFiltrosPrincipales,
  facetasDesdeCatalogo,
  FILTROS_PRINCIPALES_VACIOS,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";
import type { Ejercicio } from "@/types/database.types";

/**
 * Búsqueda y filtros del catálogo: la ventana de la vista clásica y la biblioteca lateral del tablero.
 * `grupoInicial` es el valor «sin filtro» de cada una: "" en el desplegable, "Todos" en las fichas.
 */
export function useFiltrosCatalogo(catalogoEjercicios: Ejercicio[], grupoInicial: "" | "Todos") {
  const [busqueda, setBusqueda] = React.useState("");
  // GOZS-1501: mismos filtros principales que la pestaña Ejercicios (patrón → sub-patrón, enfoque).
  const [principales, setPrincipales] = React.useState<FiltrosPrincipales>(FILTROS_PRINCIPALES_VACIOS);
  const bloque = principales.bloque === null ? "" : String(principales.bloque);
  const [familia, setFamilia] = React.useState("");
  const [equipamiento, setEquipamiento] = React.useState("");
  const [grupo, setGrupo] = React.useState<string>(grupoInicial);
  const [nivel, setNivel] = React.useState("");
  const [molestiaExcluida, setMolestiaExcluida] = React.useState("");
  const [soloUnilateral, setSoloUnilateral] = React.useState(false);
  const [soloAltoRendimiento, setSoloAltoRendimiento] = React.useState(false);

  /** Al cambiar de patrón, la familia elegida deja de valer. */
  const cambiarPrincipales = (v: FiltrosPrincipales) => {
    if (v.bloque !== principales.bloque) setFamilia("");
    setPrincipales(v);
  };

  const activosCount = React.useMemo(
    () => catalogoEjercicios.filter((e) => !esEjercicioArchivado(e)).length,
    [catalogoEjercicios],
  );

  const familias = React.useMemo(
    () => obtenerFamiliasDisponibles(catalogoEjercicios, bloque || null),
    [catalogoEjercicios, bloque],
  );

  const facetas = React.useMemo(() => facetasDesdeCatalogo(catalogoEjercicios), [catalogoEjercicios]);

  // Biblioteca v1.2, sin archivados
  const filtrados = React.useMemo(
    () =>
      ordenarPorRelevanciaBusqueda(filtrarCatalogoEjercicios(catalogoEjercicios, {
        busqueda,
        bloque: bloque || null,
        familia: familia || null,
        equipamiento: equipamiento || null,
        grupoMuscular: grupo || null,
        nivel: nivel || null,
        excluirMolestia: molestiaExcluida || null,
        soloUnilateral,
        soloAltoRendimiento,
        incluirArchivados: false,
      }).filter((ej) => coincideFiltrosPrincipales(ej, principales)), busqueda),
    [
      catalogoEjercicios,
      busqueda,
      bloque,
      principales,
      familia,
      equipamiento,
      grupo,
      nivel,
      molestiaExcluida,
      soloUnilateral,
      soloAltoRendimiento,
    ],
  );

  return {
    busqueda, setBusqueda,
    principales, cambiarPrincipales,
    familia, setFamilia,
    equipamiento, setEquipamiento,
    grupo, setGrupo,
    nivel, setNivel,
    molestiaExcluida, setMolestiaExcluida,
    soloUnilateral, setSoloUnilateral,
    soloAltoRendimiento, setSoloAltoRendimiento,
    activosCount,
    familias,
    facetas,
    filtrados,
  };
}

export type FiltrosCatalogo = ReturnType<typeof useFiltrosCatalogo>;
