"use client";

import * as React from "react";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";

/** Confirmación para borrar un día con ejercicios. La comparten la vista diaria y el tablero semanal. */
export function ConfirmarBorrarDia({
  dia,
  onCancelar,
  onConfirmar,
}: {
  /** El día a borrar; sin día, la ventana está cerrada. */
  dia: { nombre: string; ejercicios: ReadonlyArray<unknown> } | undefined;
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  // El último día queda guardado para que el texto no se vacíe durante la animación de salida.
  const [ultimo, setUltimo] = React.useState(dia);
  if (dia && dia !== ultimo) setUltimo(dia);
  const cantidad = ultimo?.ejercicios.length ?? 0;
  return (
    <ConfirmacionStudio
      open={dia !== undefined}
      onOpenChange={(abierto) => !abierto && onCancelar()}
      title={`¿Borrar «${ultimo?.nombre ?? ""}»?`}
      description={`Se ${cantidad === 1 ? "borra también su ejercicio" : `borran también sus ${cantidad} ejercicios`}. Esta acción no se puede deshacer.`}
      confirmLabel="Borrar día"
      destructive
      onConfirm={onConfirmar}
      data-testid="constructor-borrar-dia"
    />
  );
}
