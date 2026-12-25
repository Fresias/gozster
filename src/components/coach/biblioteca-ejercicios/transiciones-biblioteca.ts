// Transiciones de vista y tamaño del lote de la biblioteca de ejercicios.
import * as React from "react";
import { addTransitionType } from "react";

/**
 * GOZS-1377 (F3, filas 14 y 15): tipos de transición de vista de la Biblioteca.
 * `filtro`: las tarjetas que quedan se reacomodan y las que se van salen (ficha 03).
 * `visor`: la tarjeta y su nombre viajan al visor de técnica y vuelven (fichas 04 y 05).
 * Los dos cambios van en `startTransition` sobre estado de React: un store de Zustand no animaría.
 */
export const TIPO_FILTRO = "filtro";

export const TIPO_VISOR = "visor";

/** Cantidad de tarjetas renderizadas por lote en la grilla de la Biblioteca (GOZS-1395). */
export const LOTE_EJERCICIOS_BIBLIOTECA = 48;

/**
 * Umbral máximo de ejercicios activos para animar el filtro con `<ViewTransition>` por tarjeta.
 * Con listas cortas (≤ 48, como GOZS-1377) todas las tarjetas caben en el primer lote y animan;
 * con el catálogo v1.2 de 825 ejercicios evita capturar 1.650 límites en Chromium.
 */
export const UMBRAL_VIEW_TRANSITION_FILTRO = 48;

/** Solo el filtro anima las tarjetas: al cambiar de pestaña o de sección quedan quietas. */
export const VT_FILTRO = { [TIPO_FILTRO]: "s-vt-filtro", default: "none" } as const;

export function cambiarFiltro(aplicar: () => void, animar: boolean) {
  if (!animar) {
    aplicar();
    return;
  }
  React.startTransition(() => {
    addTransitionType(TIPO_FILTRO);
    aplicar();
  });
}
