"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Alert } from "./alert";
import { Button, type ButtonProps } from "./button";
import {
  Dialog,
  DialogBody,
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
  /** El verbo en curso mientras `busy` («Eliminando…»). Sin él queda `confirmLabel`. */
  busyLabel?: React.ReactNode;
  cancelLabel?: React.ReactNode;
  /** No cierra la ventana: quien la usa la cierra cuando la acción termina. */
  onConfirm: () => void;
  /** Se llama al cancelar por cualquier vía: botón, Escape, velo o cerrar. */
  onCancel?: () => void;
  /** Acción destructiva: botón de peligro, ícono en rojo y foco inicial en «Cancelar». */
  destructive?: boolean;
  /** Guardando: la acción queda con `aria-busy` y deshabilitada, y la ventana no se cierra. */
  busy?: boolean;
  /** La acción no se puede hacer (falta un dato o algo la bloquea): queda deshabilitada. */
  confirmDisabled?: boolean;
  /** La acción falló: el motivo queda a la vista y la ventana sigue abierta para reintentar. */
  error?: React.ReactNode;
  /** Reemplaza el ícono del círculo. Va con `s-ic s-ic-20`. */
  icon?: React.ReactNode;
  /** Deja la ventana en el HTML aunque esté cerrada. */
  forceMount?: boolean;
  /** Contenido extra entre la descripción y los botones. */
  children?: React.ReactNode;
  /** Bajo 768 px ocupa toda la pantalla (confirmaciones con campos). */
  fullOnMobile?: boolean;
  /** Id propio del título, si algo de afuera lo referencia. */
  titleId?: string;
  /** Botón de las acciones; Studio pasa el suyo (`ConfirmacionStudio`). */
  buttonComponent?: React.ElementType<ButtonProps & React.RefAttributes<HTMLButtonElement>>;
  /** `data-testid` de cada parte cuando no sigue la regla de abajo. */
  testIds?: { cancel?: string; confirm?: string; error?: string };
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
  busyLabel,
  cancelLabel = "Cancelar",
  onConfirm,
  onCancel,
  destructive = false,
  busy = false,
  confirmDisabled = false,
  error,
  icon,
  forceMount,
  children,
  fullOnMobile,
  titleId: titleIdPropio,
  buttonComponent: Boton = Button,
  testIds,
  "data-testid": dataTestId,
}: ConfirmDialogProps) {
  const baseId = React.useId();
  const titleId = titleIdPropio ?? `${baseId}-titulo`;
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
    if (!next) onCancel?.();
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} busy={busy}>
      <DialogContent
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={hasDescription ? descriptionId : undefined}
        forceMount={forceMount}
        data-testid={dataTestId}
        layout="sections"
        size="sm"
        fullOnMobile={fullOnMobile}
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
        {children || error ? (
          <DialogBody>
            {error ? (
              <Alert variant="destructive" data-testid={testIds?.error}>
                {error}
              </Alert>
            ) : null}
            {children}
          </DialogBody>
        ) : null}
        <DialogFooter>
          <Boton
            type="button"
            ref={cancelRef}
            variant="secondary"
            disabled={busy}
            onClick={() => handleOpenChange(false)}
            data-testid={testIds?.cancel ?? (dataTestId ? `${dataTestId}-cancelar` : undefined)}
          >
            {cancelLabel}
          </Boton>
          <Boton
            type="button"
            ref={confirmRef}
            variant={destructive ? "destructive" : "default"}
            disabled={busy || confirmDisabled}
            aria-busy={busy ? true : undefined}
            onClick={onConfirm}
            data-testid={testIds?.confirm ?? (dataTestId ? `${dataTestId}-confirmar` : undefined)}
          >
            {busy && busyLabel ? busyLabel : confirmLabel}
          </Boton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

ConfirmDialog.displayName = "ConfirmDialog";
