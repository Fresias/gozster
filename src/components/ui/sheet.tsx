import * as React from "react";
import { cn } from "@/lib/utils";
import { X } from "./icons";
import { usePresencia } from "./use-presencia";

interface SheetContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: React.MutableRefObject<HTMLElement | null>;
}

const SheetContext = React.createContext<SheetContextValue | null>(null);

export function useSheet() {
  const context = React.useContext(SheetContext);
  if (!context) {
    throw new Error("Sheet subcomponents must be used within a <Sheet>");
  }
  return context;
}

export function Sheet({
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
    <SheetContext.Provider value={{ open, setOpen, triggerRef }}>
      {children}
    </SheetContext.Provider>
  );
}

export const SheetTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }
>(({ className, children, onClick, ...props }, ref) => {
  const { setOpen, triggerRef } = useSheet();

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

SheetTrigger.displayName = "SheetTrigger";

export type SheetSide = "top" | "bottom" | "left" | "right";

const sideClasses: Record<SheetSide, string> = {
  top: "inset-x-0 top-0 border-b shadow-[0_8px_24px_rgb(0_0_0/.08)] duration-300",
  bottom: "inset-x-0 bottom-0 border-t shadow-[0_-8px_24px_rgb(0_0_0/.08)] duration-300",
  left: "inset-y-0 left-0 h-full w-full max-w-[400px] sm:w-[400px] sm:max-w-[400px] border-r shadow-[8px_0_24px_rgb(0_0_0/.08)] duration-300",
  right: "inset-y-0 right-0 h-full w-full max-w-[400px] sm:w-[400px] sm:max-w-[400px] border-l shadow-[-8px_0_24px_rgb(0_0_0/.08)] duration-300",
};

/** Token que dice cuánto dura la salida (M4): mientras tanto el panel sigue montado con `data-saliendo`. */
const SALIDA = "--s-d-velo-sale";

export const SheetContent = React.forwardRef<
  HTMLDialogElement,
  React.HTMLAttributes<HTMLDivElement> & {
    side?: SheetSide;
    /** Studio v3 (K0 d): deja el contenido montado al cerrar. */
    forceMount?: boolean;
    /** Studio v3 (K10): 560 px en lugar de 400. */
    wide?: boolean;
    /**
     * Studio v3 (K10, L10 §9): `false` = panel acoplado sin velo. Se abre con `show()`: la página de
     * atrás sigue usable y el clic afuera no lo cierra. Escape y el foco atrapado se conservan.
     */
    modal?: boolean;
    /** Studio v3: no dibuja el botón de cierre propio; la pantalla trae el suyo. */
    hideClose?: boolean;
    /** Studio v3 (K10): nombre accesible y `data-testid` del botón de cierre propio del panel. */
    closeLabel?: string;
    closeTestId?: string;
    /**
     * Studio v3 (K10): `free` (por defecto) es la composición de siempre, con relleno y scroll en el
     * panel entero. `sections` deja el panel sin relleno para cabecera, cuerpo con scroll y pie propios.
     */
    layout?: "free" | "sections";
  }
>((
  {
    className,
    side = "right",
    forceMount = false,
    wide = false,
    modal = true,
    hideClose = false,
    closeLabel = "Cerrar",
    closeTestId,
    layout = "free",
    children,
    // El rol y el nombre accesible son de la ventana: van al <dialog>, no al panel de adentro.
    "aria-labelledby": ariaLabelledBy,
    "aria-label": ariaLabel,
    ...props
  },
  ref,
) => {
  const { open: abierto, setOpen, triggerRef } = useSheet();
  const presencia = usePresencia(abierto ? true : null, SALIDA);
  /** Abierto o saliendo. Sin movimiento (o en servidor) coincide con `abierto`. */
  const open = presencia.item !== null;
  const dialogRef = React.useRef<HTMLDialogElement | null>(null);

  const handleDialogRef = (node: HTMLDialogElement | null) => {
    dialogRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as React.MutableRefObject<HTMLDialogElement | null>).current = node;
  };

  /** Lo que tenía el foco al abrir: vuelve ahí al cerrar aunque no se haya usado `SheetTrigger`. */
  const focoPrevioRef = React.useRef<HTMLElement | null>(null);

  // Sync open state with HTML5 <dialog>
  React.useEffect(() => {
    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    if (open) {
      if (!dialogEl.open) {
        const activo = document.activeElement;
        if (activo instanceof HTMLElement && !dialogEl.contains(activo)) focoPrevioRef.current = activo;
        const abrir = modal ? dialogEl.showModal : dialogEl.show;
        if (typeof abrir === "function") {
          try {
            abrir.call(dialogEl);
          } catch {
            dialogEl.setAttribute("open", "");
          }
        } else {
          dialogEl.setAttribute("open", "");
        }
      }

      // Focus first focusable element inside sheet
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
  }, [open, modal]);

  // Al cerrar, el foco vuelve a lo que lo tenía al abrir (si sigue en la página y nadie lo movió).
  // Va con `open` (no `abierto`): mientras sale, un <dialog> modal sigue abierto y lo de afuera es inerte.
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
      const previo = focoPrevioRef.current;
      focoPrevioRef.current = null;
      if (!previo || !previo.isConnected) return;
      const activo = document.activeElement;
      if (!activo || activo === document.body) previo.focus();
    },
    [],
  );

  // Handle Escape key
  const handleCancel = (e: React.SyntheticEvent<HTMLDialogElement, Event>) => {
    e.preventDefault();
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }

    // Focus trap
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
    if (modal && e.target === dialogRef.current) {
      setOpen(false);
    }
  };

  if (!open && !forceMount) return null;

  // El panel v3 (hoja inferior bajo 768 px) está resuelto para el lado derecho, el único que usa Studio.
  const v3 = side === "right";
  const secciones = layout === "sections";

  return (
    <dialog
      ref={handleDialogRef}
      role="dialog"
      aria-modal={modal ? "true" : undefined}
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabel}
      onCancel={handleCancel}
      onKeyDown={handleKeyDown}
      onClick={handleBackdropClick}
      data-saliendo={presencia.saliendo || undefined}
      className={cn(
        "fixed inset-0 z-50 m-0 h-full w-full max-h-none max-w-none border-0 p-0 backdrop-blur-sm text-foreground",
        !open && "hidden",
        v3 ? "s-velo s-velo--lado" : "s-velo s-velo--suelto",
        !modal && "s-velo--sin",
      )}
    >
      <div
        className={cn(
          "fixed z-50 bg-background text-foreground transition ease-in-out border-border flex flex-col",
          secciones ? "overflow-hidden" : "p-6 overflow-y-auto justify-between",
          sideClasses[side],
          v3 && "s-panel",
          v3 && (secciones ? "s-panel--secciones" : "s-panel--libre"),
          v3 && wide && "s-panel--ancho",
          className,
        )}
        {...props}
      >
        <div className={secciones ? "relative flex min-h-0 flex-1 flex-col" : "relative"}>
          {children}
          {hideClose ? null : (
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={closeLabel}
              data-testid={closeTestId}
              className="absolute right-0 top-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring s-icon-btn s-icon-btn--sm s-panel__cerrar"
            >
              <X className="h-4 w-4 s-ic s-ic-16" />
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
});

SheetContent.displayName = "SheetContent";

export function SheetHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col space-y-2 text-left mb-6 pr-8", className)}
      {...props}
    />
  );
}

SheetHeader.displayName = "SheetHeader";

export function SheetFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 gap-2 mt-auto pt-6 border-t border-border/50", className)}
      {...props}
    />
  );
}

SheetFooter.displayName = "SheetFooter";

export const SheetTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h2
    ref={ref}
    className={cn("text-lg font-bold text-foreground", "s-dialogo__titulo", className)}
    {...props}
  />
));

SheetTitle.displayName = "SheetTitle";

export const SheetDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-muted-foreground", "s-dialogo__desc", className)}
    {...props}
  />
));

SheetDescription.displayName = "SheetDescription";

export const SheetClose = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, onClick, ...props }, ref) => {
  const { setOpen } = useSheet();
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

SheetClose.displayName = "SheetClose";
