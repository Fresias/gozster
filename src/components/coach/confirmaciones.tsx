"use client";

import * as React from "react";
import { ConfirmDialog, type ConfirmDialogProps } from "@/components/ui/confirm-dialog";
import { StudioButton } from "@/components/coach/glass";

/** Confirmación de Studio: `ConfirmDialog` con los botones de Studio, como el resto de las ventanas. */
export function ConfirmacionStudio(props: Omit<ConfirmDialogProps, "buttonComponent">) {
  return <ConfirmDialog buttonComponent={StudioButton} {...props} />;
}

export interface ConfirmarDescarteProps {
  open: boolean;
  /** Sigue en el formulario: botón, Escape, velo o cerrar. */
  onSeguir: () => void;
  onDescartar: () => void;
  /** Qué se pierde, en una frase. */
  descripcion?: React.ReactNode;
  testIds?: ConfirmDialogProps["testIds"];
  "data-testid"?: string;
}

/** Salir de un formulario con cambios sin guardar: la misma pregunta en todo Studio. */
export function ConfirmarDescarte({
  open,
  onSeguir,
  onDescartar,
  descripcion = "Tenés cambios sin guardar. Si salís ahora, se pierden.",
  testIds,
  "data-testid": dataTestId,
}: ConfirmarDescarteProps) {
  return (
    <ConfirmacionStudio
      open={open}
      onOpenChange={(abierto) => !abierto && onSeguir()}
      title="¿Descartar los cambios?"
      description={descripcion}
      cancelLabel="Seguir editando"
      confirmLabel="Descartar cambios"
      destructive
      onConfirm={onDescartar}
      testIds={testIds}
      data-testid={dataTestId}
    />
  );
}
