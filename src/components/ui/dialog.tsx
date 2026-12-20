import * as React from "react";
import { cn } from "@/lib/utils";
import { X } from "./icons";
import { usePresencia } from "./use-presencia";

interface DialogContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: React.MutableRefObject<HTMLElement | null>;
}

const DialogContext = React.createContext<DialogContextValue | null>(null);

export function useDialog() {
  const context = React.useContext(DialogContext);
  if (!context) {
    throw new Error("Dialog subcomponents must be used within a <Dialog>");
  }
  return context;
}

export function Dialog({
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const triggerRef = React.useRef<HTMLElement | null>(null);

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
      if (!next && triggerRef.current) {
        triggerRef.current.focus();
      }
    },
    [isControlled, onOpenChange],
  );

  return (
    <DialogContext.Provider value={{ open, setOpen, triggerRef }}>
      {children}
    </DialogContext.Provider>
  );
}

export const DialogTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }
>(({ className, children, onClick, ...props }, ref) => {
  const { setOpen, triggerRef } = useDialog();

  const handleRef = (node: HTMLButtonElement | null) => {
    triggerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as React.MutableRefObject<HTMLButtonElement | null>).current = node;
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    onClick?.(e);
    setOpen(true);
  };

  return (
    <button
      ref={handleRef}
      type="button"
      aria-haspopup="dialog"
      onClick={handleClick}
      className={className}
      {...props}
    >
      {children}
    </button>
  );
});

DialogTrigger.displayName = "DialogTrigger";

/**
 * Studio v3 (K9). `free` (por defecto) es la composición de siempre: contenido libre con
 * relleno propio. `sections` arma cabecera, cuerpo con scroll y pie fijos con
 * `DialogHeader`, `DialogBody` y `DialogFooter`.
 */
export type DialogLayout = "free" | "sections";
export type DialogSize = "sm" | "md" | "lg" | "xl" | "work";

const DialogLayoutContext = React.createContext<DialogLayout>("free");

/** `true` dentro de la ventana de un `DialogContent` (no en su disparador). GOZS-1689. */
const EnDialogoContext = React.createContext(false);
export function useEnDialogo(): boolean {
  return React.useContext(EnDialogoContext);
}

const v3DialogSize: Record<DialogSize, string> = {
  sm: "s-dialogo--chico",
  md: "",
  lg: "s-dialogo--grande",
  xl: "s-dialogo--ancho",
  work: "s-dialogo--trabajo",
};

/**
 * Token que dice cuánto dura la salida (M3): mientras tanto la ventana sigue montada con
 * `data-saliendo`. Es el más largo de los que corren al salir: el velo y, bajo 640 px, la hoja
 * que baja. `usePresencia` lo lee del perfil de velocidad activo.
 */
const SALIDA = "--s-d-velo-sale";

export const DialogContent = React.forwardRef<
  HTMLDialogElement,
  React.HTMLAttributes<HTMLDivElement> & {
    onCloseAutoFocus?: () => void;
    forceMount?: boolean;
    layout?: DialogLayout;
    size?: DialogSize;
    /** Studio v3 (R2): bajo 768 px ocupa toda la pantalla en lugar de ser una hoja inferior. */
    fullOnMobile?: boolean;
    /**
     * Studio v3 (K49): `false` = ni Escape ni el clic en el velo cierran (ventana de proceso).
     * El cierre queda en los botones de la propia pantalla.
     */
    dismissible?: boolean;
    /** Escape cierra aunque el velo no lo haga (teclado: siempre hay salida). Por omisión sigue a `dismissible`. */
    closeOnEscape?: boolean;
    /** Studio v3 (K49): no dibuja el botón de cierre propio; la pantalla trae el suyo. */
    hideClose?: boolean;
    /** Studio v3 (K9): nombre accesible y `data-testid` del botón de cierre propio de la ventana. */
    closeLabel?: string;
    closeTestId?: string;
  }
>((
  {
    className,
    children,
    forceMount = false,
    layout = "free",
    size = "md",
    fullOnMobile = false,
    dismissible = true,
    closeOnEscape = dismissible,
    hideClose = false,
    closeLabel = "Cerrar",
    closeTestId,
    // El rol y el nombre accesible son de la ventana modal: van al <dialog>, no al panel de adentro.
    role = "dialog",
    "aria-labelledby": ariaLabelledBy,
    "aria-describedby": ariaDescribedBy,
    "aria-label": ariaLabel,
    ...props
  },
  ref,
) => {
  const { open: abierto, setOpen, triggerRef } = useDialog();
  const presencia = usePresencia(abierto ? true : null, SALIDA);
  /** Abierta o saliendo. Sin movimiento (o en servidor) coincide con `abierto`. */
  const open = presencia.item !== null;
  const dialogRef = React.useRef<HTMLDialogElement | null>(null);

  const handleDialogRef = (node: HTMLDialogElement | null) => {
    dialogRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as React.MutableRefObject<HTMLDialogElement | null>).current = node;
  };

  /** Lo que tenía el foco al abrir: vuelve ahí al cerrar aunque no se haya usado `DialogTrigger`. */
  const focoPrevioRef = React.useRef<HTMLElement | null>(null);

  // Sync open state with HTML5 <dialog> showModal / close
  React.useEffect(() => {
    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    if (open) {
      // Fuera del `if`: en StrictMode el efecto corre dos veces y la segunda ya lo encuentra abierto.
      const previo = document.activeElement;
      if (!focoPrevioRef.current && previo instanceof HTMLElement && !dialogEl.contains(previo) && previo !== document.body) {
        focoPrevioRef.current = previo;
      }
      if (!dialogEl.open) {
        const activo = document.activeElement;
        // Un control que ya tomó el foco al montar (autoFocus) lo conserva.
        const enfocadoAdentro = activo instanceof HTMLElement && dialogEl.contains(activo) ? activo : null;
        if (typeof dialogEl.showModal === "function") {
          try {
            dialogEl.showModal();
          } catch {
            dialogEl.setAttribute("open", "");
          }
        } else {
          dialogEl.setAttribute("open", "");
        }
        if (enfocadoAdentro) {
          enfocadoAdentro.focus();
          return;
        }
      } else {
        return;
      }

      // Focus first focusable element inside dialog or dialog itself
      const focusableElements = dialogEl.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusableElements.length > 0 && focusableElements[0]) {
        focusableElements[0].focus();
      } else {
        dialogEl.focus();
      }
    } else {
      if (dialogEl.open) {
        if (typeof dialogEl.close === "function") {
          dialogEl.close();
        } else {
          dialogEl.removeAttribute("open");
        }
      }
    }
  }, [open]);

  // Al cerrar, el foco vuelve a lo que lo tenía al abrir (si sigue en la página y nadie lo movió).
  // Va con `open` (no `abierto`): mientras sale, el <dialog> modal sigue abierto y lo de afuera es inerte.
  React.useEffect(() => {
    if (open) return;
    const previo = focoPrevioRef.current;
    focoPrevioRef.current = null;
    if (!previo || !previo.isConnected) return;
    const activo = document.activeElement;
    if (!activo || activo === document.body || dialogRef.current?.contains(activo)) previo.focus();
  }, [open]);

  // Si quien lo usa lo desmonta estando abierto (`if (!isOpen) return null`), no hay salida: el foco vuelve igual.
  React.useEffect(
    () => () => {
      // No se borra: en StrictMode esta limpieza corre con el diálogo aún montado y la referencia debe sobrevivir.
      const previo = focoPrevioRef.current;
      if (!previo || !previo.isConnected) return;
      const activo = document.activeElement;
      if (!activo || activo === document.body) previo.focus();
    },
    [],
  );

  // Handle native cancel event (Escape) and keydown
  const handleCancel = (e: React.SyntheticEvent<HTMLDialogElement, Event>) => {
    e.preventDefault();
    if (closeOnEscape) setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (closeOnEscape) setOpen(false);
      return;
    }

    // Focus trap inside modal
    if (e.key === "Tab") {
      const dialogEl = dialogRef.current;
      if (!dialogEl) return;
      const focusable = Array.from(
        dialogEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (first && last) {
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    // If user clicked directly on the <dialog> element (which acts as the backdrop)
    if (dismissible && e.target === dialogRef.current) {
      setOpen(false);
    }
  };

  if (!open && !forceMount) return null;

  return (
    <dialog
      ref={handleDialogRef}
      role={role}
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-label={ariaLabel}
      onCancel={handleCancel}
      onKeyDown={handleKeyDown}
      onClick={handleBackdropClick}
      data-saliendo={presencia.saliendo || undefined}
      className={cn(
        "fixed inset-0 z-50 m-0 h-full w-full max-h-none max-w-none border-0 p-0 backdrop-blur-sm items-center justify-center overflow-y-auto",
        open ? "flex" : "hidden",
        "s-velo",
      )}
    >
      <div
        className={cn(
          "relative w-full max-w-lg rounded-xl border border-border bg-background text-foreground shadow-[0_8px_24px_rgb(0_0_0/.08)] duration-200 sm:my-8",
          layout === "free" ? "max-h-[90vh] overflow-y-auto p-6" : "max-h-[90vh] flex flex-col overflow-hidden",
          "s-dialogo",
          layout === "free" && "s-dialogo--libre",
          v3DialogSize[size],
          fullOnMobile && "s-dialogo--completa",
          className,
        )}
        {...props}
      >
        <EnDialogoContext.Provider value>
          <DialogLayoutContext.Provider value={layout}>{children}</DialogLayoutContext.Provider>
        </EnDialogoContext.Provider>
        {hideClose ? null : (
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={closeLabel}
            data-testid={closeTestId}
            className="absolute right-4 top-4 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring s-icon-btn s-icon-btn--sm s-dialogo__cerrar"
          >
            <X className="h-4 w-4 s-ic s-ic-16" />
          </button>
        )}
      </div>
    </dialog>
  );
});

DialogContent.displayName = "DialogContent";

export function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const layout = React.useContext(DialogLayoutContext);
  return (
    <div
      className={cn(
        layout === "sections"
          ? "flex flex-col text-left s-dialogo__cab s-dialogo__cab--col"
          : "flex flex-col space-y-1.5 text-left sm:text-left mb-4",
        className,
      )}
      {...props}
    />
  );
}

DialogHeader.displayName = "DialogHeader";

/** Studio v3 (K9): cuerpo con scroll propio. Solo con `layout="sections"`. */
export function DialogBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("s-dialogo__cuerpo", className)} {...props} />;
}

DialogBody.displayName = "DialogBody";

export function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const layout = React.useContext(DialogLayoutContext);
  return (
    <div
      className={cn(
        layout === "sections"
          ? "s-dialogo__pie"
          : "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 gap-2 mt-6",
        className,
      )}
      {...props}
    />
  );
}

DialogFooter.displayName = "DialogFooter";

export const DialogTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h2
    ref={ref}
    className={cn("text-lg font-bold leading-none tracking-tight text-foreground", "s-dialogo__titulo", className)}
    {...props}
  />
));

DialogTitle.displayName = "DialogTitle";

export const DialogDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-muted-foreground", "s-dialogo__desc", className)}
    {...props}
  />
));

DialogDescription.displayName = "DialogDescription";

export const DialogClose = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, onClick, ...props }, ref) => {
  const { setOpen } = useDialog();
  return (
    <button
      ref={ref}
      type="button"
      onClick={(e) => {
        onClick?.(e);
        setOpen(false);
      }}
      className={className}
      {...props}
    />
  );
});

DialogClose.displayName = "DialogClose";
