import * as React from "react";
import type { FuenteFicha, VistaPanel } from "@/lib/ficha-carga";

/**
 * Lo que el cuerpo de un panel (`IslaCardShell`) necesita saber de la carga de la ficha y no le llega por
 * props: si muestra su contenido, la silueta o la falla de su fuente. Va por contexto, como el lienzo, para
 * que cualquier panel —también el que sume otra pieza— lo tenga sin escribir nada propio. Fuera de la ficha
 * no hay proveedor y el panel muestra siempre su contenido.
 */
export interface CargaFicha {
  /**
   * Qué va en el cuerpo del panel: depende de las fuentes de datos de las que sale. Sin `fuentes`, las que le
   * corresponden por su id (`fuentesDePanel`); un panel que lee por su cuenta pasa las suyas (o ninguna).
   */
  vistaDe: (panelId: string, fuentes?: readonly FuenteFicha[]) => VistaPanel;
  /** Alto que reserva la silueta (o la falla): el último que tuvo ese panel o uno típico. */
  altoDe: (panelId: string) => number;
  /** El panel tiene su contenido a la vista y mide esto: se recuerda para la próxima primera apertura. */
  alMedir: (panelId: string, alto: number) => void;
  /** Vuelve a pedir una fuente que falló. */
  reintentar: (fuente: FuenteFicha) => void;
  /** Sin red: la falla de un panel lo dice y «Reintentar» espera a que vuelva la conexión. */
  sinConexion?: boolean;
}

export const CargaFichaContexto = React.createContext<CargaFicha | null>(null);
