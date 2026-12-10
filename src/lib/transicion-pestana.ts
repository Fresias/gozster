import { addTransitionType, startTransition } from "react";

/**
 * GOZS-1376 (F3, filas 13 y 17): cambio de pestaña o de opción de un segmentado con dirección.
 *
 * El cambio va dentro de `startTransition` + `addTransitionType` para que React dispare la transición de
 * vista (los `<ViewTransition>` de la pastilla, la tinta y el panel) y 13-transiciones-vista.css lea el
 * sentido con `:active-view-transition-type(adelante | atras)`. Ojo: si quien recibe el cambio lo guarda
 * en un store de Zustand, la actualización es síncrona, no entra en la Transition y no anima.
 */
export const TIPO_ADELANTE = "adelante";
export const TIPO_ATRAS = "atras";
/** Se suma cuando cambia un control con pastilla: nombra las etiquetas para que queden por encima de ella. */
export const TIPO_SEGMENTADO = "segmentado";

export type DireccionPestana = typeof TIPO_ADELANTE | typeof TIPO_ATRAS;

/** A una opción de más a la derecha (o la misma) es `adelante`; a una anterior, `atras`. */
export function direccionPestana(orden: readonly string[], actual: string, nueva: string): DireccionPestana {
  return orden.indexOf(nueva) < orden.indexOf(actual) ? TIPO_ATRAS : TIPO_ADELANTE;
}

export function cambiarConDireccion(
  orden: readonly string[],
  actual: string,
  nueva: string,
  aplicar: () => void,
  tipoExtra?: string,
): void {
  startTransition(() => {
    addTransitionType(direccionPestana(orden, actual, nueva));
    if (tipoExtra) addTransitionType(tipoExtra);
    aplicar();
  });
}

/** `useId` devuelve caracteres que no valen en un `view-transition-name`: se dejan solo letras, dígitos, `-` y `_`. */
export function nombreVt(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "");
}
