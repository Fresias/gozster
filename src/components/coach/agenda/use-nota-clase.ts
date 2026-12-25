"use client";

import * as React from "react";
import type { Agenda } from "./use-agenda";
import type { StoreClases } from "./use-datos-agenda";

export type NotaClase = ReturnType<typeof useNotaClase>;

/** Borrador de la nota para los alumnos de la clase elegida (lo comparten el panel y la hoja). */
export function useNotaClase({ guardarNotaClase }: StoreClases, { seleccionada }: Agenda) {
  const [guardandoNota, setGuardandoNota] = React.useState(false);
  const [notaDraft, setNotaDraft] = React.useState(seleccionada?.nota ?? "");
  React.useEffect(() => {
    setNotaDraft(seleccionada?.nota ?? "");
  }, [seleccionada?.id, seleccionada?.nota]);

  const handleGuardarNota = React.useCallback(async () => {
    if (!seleccionada || guardandoNota) return;
    setGuardandoNota(true);
    try {
      await guardarNotaClase(seleccionada.id, notaDraft);
    } finally {
      setGuardandoNota(false);
    }
  }, [seleccionada, guardandoNota, guardarNotaClase, notaDraft]);

  return { notaDraft, setNotaDraft, guardandoNota, handleGuardarNota };
}
