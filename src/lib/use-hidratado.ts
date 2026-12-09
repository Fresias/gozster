import * as React from "react";

const sinSuscripcion = () => () => {};

/**
 * false en el render del servidor y en el de hidratación; true después (GOZS-1095).
 * Para texto que depende del reloj o la zona horaria del navegador: el servidor corre en
 * UTC y el coach en Argentina, y renderizarlo en ambos lados da "Minified React error #418".
 */
export function useHidratado(): boolean {
  return React.useSyncExternalStore(
    sinSuscripcion,
    () => true,
    () => false,
  );
}
