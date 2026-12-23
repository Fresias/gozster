import * as React from "react";
import { cn } from "@/lib/utils";
import { usePresencia } from "./use-presencia";

interface PopoverContextValue {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Envuelve disparador y contenido: un clic acá adentro no es «afuera». */
  raizRef: React.RefObject<HTMLDivElement | null>;
  disparadorRef: React.RefObject<HTMLButtonElement | null>;
}

const PopoverContext = React.createContext<PopoverContextValue | null>(null);

export function Popover({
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

  const raizRef = React.useRef<HTMLDivElement>(null);
  const disparadorRef = React.useRef<HTMLButtonElement>(null);

  const setOpen = React.useCallback(
    (action: React.SetStateAction<boolean>) => {
      const next = typeof action === "function" ? action(open) : action;
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, open, onOpenChange]
  );

  return (
    <PopoverContext.Provider value={{ open, setOpen, raizRef, disparadorRef }}>
      <div ref={raizRef} className="relative inline-block">{children}</div>
    </PopoverContext.Provider>
  );
}

export function PopoverTrigger({
  asChild,
  children,
  className,
  ...props
}: {
  asChild?: boolean;
  children: React.ReactNode;
  className?: string;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = React.useContext(PopoverContext);
  return (
    <button
      ref={ctx?.disparadorRef}
      type="button"
      aria-expanded={ctx?.open ?? false}
      onClick={() => ctx?.setOpen((prev) => !prev)}
      className={className}
      {...props}
    >
      {children}
    </button>
  );
}

export function PopoverContent({
  className,
  children,
  align = "center",
  forceMount = false,
  ...props
}: {
  className?: string;
  children: React.ReactNode;
  align?: "start" | "center" | "end";
  /** Studio v3 (K0 d): deja el contenido montado al cerrar. */
  forceMount?: boolean;
} & React.HTMLAttributes<HTMLDivElement>) {
  const ctx = React.useContext(PopoverContext);
  const popoverRef = React.useRef<HTMLDivElement>(null);
  /** Salida animada (M2): montado con `data-saliendo` lo que dure `--s-d-menu-sale`. */
  const presencia = usePresencia(ctx?.open ? true : null, "--s-d-menu-sale");
  const visible = presencia.item !== null;

  React.useEffect(() => {
    if (!ctx?.open) return;
    const handleClickOutside = (event: MouseEvent) => {
      // El disparador ya alterna solo: si cerrara también acá, su clic lo volvería a abrir.
      if (ctx.raizRef.current && !ctx.raizRef.current.contains(event.target as Node)) {
        ctx.setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      ctx.setOpen(false);
      ctx.disparadorRef.current?.focus();
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [ctx]);

  // Al abrir, el foco entra al primer control (o al panel, si no hay ninguno).
  const abierto = ctx?.open ?? false;
  React.useEffect(() => {
    const panel = popoverRef.current;
    if (!abierto || !panel || panel.contains(document.activeElement)) return;
    const primero = panel.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    (primero ?? panel).focus();
  }, [abierto]);

  if (!visible && !forceMount) return null;

  return (
    <div
      ref={popoverRef}
      tabIndex={-1}
      hidden={!visible || undefined}
      data-saliendo={presencia.saliendo || undefined}
      data-alinea={align}
      className={cn(
        "absolute z-50 rounded-xl bg-popover text-popover-foreground p-4 shadow-[0_8px_24px_rgb(0_0_0/.08)] border border-border text-sm",
        align === "start" ? "left-0" : align === "end" ? "right-0" : "left-1/2 -translate-x-1/2",
        "bottom-full mb-2 w-72 sm:w-80",
        "s-menu s-popover",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
