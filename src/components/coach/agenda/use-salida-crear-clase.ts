"use client";

import * as React from "react";
import type { CrearClase } from "./use-crear-clase";

export type SalidaCrearClase = ReturnType<typeof useSalidaCrearClase>;

/**
 * Salir de «Crear clase» con datos cargados pregunta antes, también con «Atrás» y al recargar. Igual que en el
 * constructor de rutinas: la ventana no vive en la URL, así que se empuja una entrada centinela.
 */
export function useSalidaCrearClase({ hayCambios, creandoClase, setCrearAbierto }: CrearClase) {
  const [pregunta, setPregunta] = React.useState<"cerrar" | "atras" | null>(null);
  const creandoRef = React.useRef(creandoClase);
  React.useLayoutEffect(() => {
    creandoRef.current = creandoClase;
  });
  /** Retira la centinela y vuelve a la página anterior, la que pidió el coach. */
  const salirPorAtrasRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (!hayCambios) return;
    const alRecargar = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const empujarCentinela = () =>
      window.history.pushState({ ...window.history.state, crearClaseSinGuardar: true }, "");
    let centinela = true;
    empujarCentinela();
    const alVolver = () => {
      empujarCentinela();
      // Mientras guarda no se sale ni se pregunta.
      if (!creandoRef.current) setPregunta("atras");
    };
    salirPorAtrasRef.current = () => {
      centinela = false;
      window.history.go(-2);
    };
    window.addEventListener("beforeunload", alRecargar);
    window.addEventListener("popstate", alVolver);
    return () => {
      window.removeEventListener("beforeunload", alRecargar);
      window.removeEventListener("popstate", alVolver);
      salirPorAtrasRef.current = null;
      if (centinela) window.history.back(); // se cerró por otra vía: no dejar la entrada
    };
  }, [hayCambios]);

  return {
    preguntando: pregunta !== null,
    /** «Cancelar», Escape, el velo y el botón de cierre. */
    pedirCerrar: () => (hayCambios ? setPregunta("cerrar") : setCrearAbierto(false)),
    seguirEditando: () => setPregunta(null),
    descartar: () => {
      if (pregunta === "atras") salirPorAtrasRef.current?.();
      setPregunta(null);
      setCrearAbierto(false);
    },
  };
}
