"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";
import { AlertTriangle } from "./icons";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** La pregunta, por ejemplo «¿Dar de baja a Julián Paz?». */
  title: React.ReactNode;
  /** La consecuencia, en una frase. */
  description?: React.ReactNode;
  /** El verbo de la acción («Dar de baja»), no «Aceptar». */
  confirmLabel: React.ReactNode;
  cancelLabel?: React.ReactNode;
  /** No cierra la ventana: quien la usa la cierra cuando la acción termina. */
  onConfirm: () => void;
  /** Se llama al cancelar por cualquier vía: botón, Escape, velo o cerrar. */
  onCancel?: () => void;
  /** Acción destructiva: botón de peligro, ícono en rojo y foco inicial en «Cancelar». */
  destructive?: boolean;
  /** Guardando: la acción queda con `aria-busy` y deshabilitada, y la ventana no se cierra. */
  busy?: boolean;
  /** Reemplaza el ícono del círculo. Va con `s-ic s-ic-20`. */
  icon?: React.ReactNode;
  /** Deja la ventana en el HTML aunque esté cerrada. */
  forceMount?: boolean;
  /** Contenido extra entre la descripción y los botones. */
  children?: React.ReactNode;
  /** Los botones reciben `<data-testid>-cancelar` y `<data-testid>-confirmar`. */
  "data-testid"?: string;
}

/**
 * K14 · Confirmación: K9 chico con `role="alertdialog"`, ícono en círculo, la pregunta como
 * título, la consecuencia en una frase, «Cancelar» y la acción con su verbo.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancelar",
  onConfirm,
  onCancel,
  destructive = false,
  busy = false,
  icon,
  forceMount,
  children,
  "data-testid": dataTestId,
}: ConfirmDialogProps) {
  const baseId = React.useId();
  const titleId = `${baseId}-titulo`;
  const descriptionId = `${baseId}-descripcion`;
  const hasDescription = description !== undefined && description !== null;

  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const confirmRef = React.useRef<HTMLButtonElement>(null);

  // Este efecto corre después del de DialogContent (que abre la ventana y enfoca el primer
  // control): en una acción destructiva el foco inicial queda en «Cancelar».
  React.useEffect(() => {
    if (!open) return;
    (destructive ? cancelRef : confirmRef).current?.focus();
  }, [open, destructive]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (busy) return;
      onCancel?.();
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={hasDescription ? descriptionId : undefined}
        forceMount={forceMount}
        data-testid={dataTestId}
        size="sm"
        className="s-confirma"
      >
        <DialogHeader>
          <div
            className={cn("s-confirma__ic", !destructive && "s-confirma__ic--aviso")}
            aria-hidden="true"
          >
            {icon ?? <AlertTriangle className="s-ic s-ic-20" />}
          </div>
          <DialogTitle id={titleId}>{title}</DialogTitle>
          {hasDescription ? (
            <DialogDescription id={descriptionId}>{description}</DialogDescription>
          ) : null}
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button
            ref={cancelRef}
            variant="secondary"
            disabled={busy}
            onClick={() => handleOpenChange(false)}
            data-testid={dataTestId ? `${dataTestId}-cancelar` : undefined}
          >
            {cancelLabel}
          </Button>
          <Button
            ref={confirmRef}
            variant={destructive ? "destructive" : "default"}
            disabled={busy}
            aria-busy={busy ? true : undefined}
            onClick={onConfirm}
            data-testid={dataTestId ? `${dataTestId}-confirmar` : undefined}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

ConfirmDialog.displayName = "ConfirmDialog";
