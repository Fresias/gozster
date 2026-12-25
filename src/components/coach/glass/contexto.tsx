"use client";

import * as React from "react";
import { VIDRIO_POR_ENTORNO } from "./interruptor";

type ModuloVidrio = typeof import("./vidrio");
type Promesa = Promise<ModuloVidrio> & { status?: "fulfilled"; value?: ModuloVidrio };

const ContextoVidrio = React.createContext<boolean>(VIDRIO_POR_ENTORNO);

/** Prende o apaga el vidrio para un subárbol (la galería de desarrollo y las pruebas lo usan). */
export function ProveedorVidrio({
  activo,
  children,
}: {
  activo: boolean;
  children: React.ReactNode;
}) {
  return <ContextoVidrio.Provider value={activo}>{children}</ContextoVidrio.Provider>;
}

/** `true` si el vidrio está prendido para este subárbol. */
export function useVidrio(): boolean {
  return React.useContext(ContextoVidrio);
}

/**
 * Lo de adentro de un diálogo es de vidrio recién desde la primera vez que el diálogo se abre. Para los
 * diálogos que están siempre montados (`forceMount`): sin esto, sus botones montan lentes que nadie ve.
 * Cerrado y sin abrir, se dibuja el control de siempre. Con el vidrio apagado no cambia nada.
 */
export function VidrioAlAbrir({ abierto, children }: { abierto: boolean; children: React.ReactNode }) {
  const vidrio = useVidrio();
  const [visto, setVisto] = React.useState(abierto);
  if (abierto && !visto) setVisto(true);
  return <ProveedorVidrio activo={vidrio && (visto || abierto)}>{children}</ProveedorVidrio>;
}

let promesa: Promesa | undefined;

/**
 * Pide el módulo del vidrio (la librería, sus dependencias y su hoja) una sola vez.
 * Marca la promesa como resuelta al terminar para que `React.use` la lea sin suspender.
 */
export function precargarVidrio(): Promise<ModuloVidrio> {
  if (!promesa) {
    const nueva: Promesa = import("./vidrio");
    void nueva.then((modulo) => {
      nueva.status = "fulfilled";
      nueva.value = modulo;
    });
    promesa = nueva;
  }
  return promesa;
}

// Con el vidrio prendido el armazón no hidrata hasta tener el módulo: se pide apenas carga este archivo, no
// recién cuando React llega al riel. Apagado, la condición es falsa al compilar y no queda nada.
if (VIDRIO_POR_ENTORNO) void precargarVidrio();

/**
 * Las piezas de vidrio, o `null` con el vidrio apagado. Con el vidrio prendido suspende hasta que
 * el módulo llega: en el servidor el HTML ya sale con vidrio y en el cliente no hay parpadeo.
 */
export function useModuloVidrio(): ModuloVidrio | null {
  const activo = useVidrio();
  if (!activo) return null;
  return React.use(precargarVidrio());
}
