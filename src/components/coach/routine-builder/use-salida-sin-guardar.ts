"use client";

import * as React from "react";
import type { BorradorRutina } from "./use-borrador-rutina";

/** Confirmaciones propias (`ConfirmDialog`), en lugar de las ventanas nativas del navegador. */
export type ConfirmacionConstructor =
  | { tipo: "salir"; desdeAtras: boolean }
  | { tipo: "borrar-dia"; index: number }
  | null;

/** Protege los cambios sin guardar ante recargar, cerrar la pestaña o volver atrás. */
export function useSalidaSinGuardar({
  isOpen,
  saveSuccess,
  borrador,
  onClose,
  setConfirmacion,
}: {
  isOpen: boolean;
  saveSuccess: boolean;
  borrador: BorradorRutina;
  onClose: () => void;
  setConfirmacion: (c: ConfirmacionConstructor) => void;
}) {
  // La línea base es un ref: se compara acá, en cada render, para que React Compiler no guarde el resultado.
  const isDirty = isOpen && borrador.baselineLista && !saveSuccess && borrador.difiereDeLaBase();

  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  /** Salir por «atrás»: retira la entrada centinela y vuelve a la página anterior, la que pidió el coach. */
  const salirPorAtrasRef = React.useRef<(() => void) | null>(null);

  // Con cambios sin guardar: aviso nativo al recargar/cerrar la pestaña y, al volver atrás, la misma
  // confirmación que "Cancelar". El modal no vive en la URL, así que se empuja una entrada centinela
  // (conservando el state de Next) para poder interceptar el "atrás" sin salir de la página.
  React.useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const empujarCentinela = () =>
      window.history.pushState({ ...window.history.state, constructorSinGuardar: true }, "");
    let centinela = true;
    empujarCentinela();
    // `ConfirmDialog` no frena el código como la ventana nativa: la centinela se repone enseguida (un
    // segundo «atrás» vuelve a caer acá) y, si el coach descarta, se retroceden las dos entradas juntas.
    const onPopState = () => {
      empujarCentinela();
      setConfirmacion({ tipo: "salir", desdeAtras: true });
    };
    salirPorAtrasRef.current = () => {
      centinela = false;
      onCloseRef.current();
      window.history.go(-2);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("popstate", onPopState);
      salirPorAtrasRef.current = null;
      if (centinela) window.history.back(); // se cerró por otra vía (guardar/cancelar): no dejar la entrada
    };
  }, [isDirty]);

  return salirPorAtrasRef;
}
