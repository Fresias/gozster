import type * as React from "react";

/**
 * GOZS-1375 · Cascada de entrada de la ficha (13-transiciones-vista.css §4b). Solo durante `ficha-entra`
 * cada bloque toma su propio `view-transition-name` (`--s-vt-bloque`) y su paso (`data-vt-cascada`):
 * cabecera 0 → resumen 1 → rutina 2 → salud 3 → el resto 4. Se hace por CSS y no con un
 * <ViewTransition> por bloque porque los bloques viven dentro de la grilla y de un <div> que entra con
 * la ficha: un límite anidado debajo de un nodo que se inserta no dispara `enter`.
 */
export function bloqueCascada(bloque: string, paso: 0 | 1 | 2 | 3 | 4) {
  return {
    "data-vt-cascada": paso,
    style: { "--s-vt-bloque": `s-vt-ficha-${bloque}` } as React.CSSProperties,
  };
}
