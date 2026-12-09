import * as React from "react";

const suscribirNada = () => () => {};

/**
 * `false` en el servidor y en el render de hidratación; `true` después (GOZS-1095, A2).
 * Sirve para leer stores persistidos en localStorage (cobros, clases, cola offline)
 * o la hora local sin provocar `Minified React error #418` (hydration mismatch):
 * el primer render del cliente coincide con el HTML del servidor.
 */
export function useHidratado(): boolean {
  return React.useSyncExternalStore(
    suscribirNada,
    () => true,
    () => false,
  );
}
