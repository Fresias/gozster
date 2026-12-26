import * as React from "react";

/** Mismo corte que el armazón del Studio: la cabecera y la barra de celular van por debajo de 768. */
export const CONSULTA_CELULAR = "(max-width: 767px)";

/** `matchMedia` del navegador; en Node (tests de arranque) no hay y se toma escritorio. */
const consultar = (): MediaQueryList | null => globalThis.matchMedia?.(CONSULTA_CELULAR) ?? null;

function suscribir(avisar: () => void) {
  const consulta = consultar();
  if (!consulta) return () => {};
  consulta.addEventListener?.("change", avisar);
  return () => consulta.removeEventListener?.("change", avisar);
}

/**
 * GOZS-1742: true en el ancho de celular. En el servidor (y en la hidratación) es false: se pinta lo de
 * escritorio y el cliente cambia en el primer cuadro si hace falta.
 */
export function useEsCelular(): boolean {
  return React.useSyncExternalStore(
    suscribir,
    () => Boolean(consultar()?.matches),
    () => false,
  );
}
