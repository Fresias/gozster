import * as React from "react";

/**
 * Lo que el encabezado de un panel (`IslaCardShell`) necesita del lienzo de la ficha y no le llega por props.
 * Cada isla reenvía a mano las props del lienzo: esto evita sumarle tres más a cada una. Fuera de la ficha no
 * hay proveedor y el asa queda como un asa sola (flechas y arrastre).
 */
export interface LienzoFicha {
  /** El panel levantado con el asa o arrastrado con el mouse, si hay alguno. */
  levantadoId: string | null;
  /** Clic, toque o Enter en el asa: levanta el panel, lo apoya o deja debajo de este el que estaba levantado. */
  alTocarAsa: (id: string) => void;
  /** Esc: apoya el panel levantado donde está. */
  apoyar: () => void;
}

export const LienzoFichaContexto = React.createContext<LienzoFicha | null>(null);
