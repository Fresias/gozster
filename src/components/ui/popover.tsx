import * as React from "react";
import { cn } from "@/lib/utils";
import { usePresencia } from "./use-presencia";

interface PopoverContextValue {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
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

  const setOpen = React.useCallback(
    (action: React.SetStateAction<boolean>) => {
      const next = typeof action === "function" ? action(open) : action;
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, open, onOpenChange]
  );

  return (
    <PopoverContext.Provider value={{ open, setOpen }}>
      <div className="relative inline-block">{children}</div>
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
      type="button"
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
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        ctx.setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [ctx]);

  if (!visible && !forceMount) return null;

  return (
    <div
      ref={popoverRef}
      hidden={!visible || undefined}
      data-saliendo={presencia.saliendo || undefined}
      data-alinea={align}
      className={cn(
        "absolute z-50 rounded-xl bg-popover text-popover-foreground p-4 shadow-[0_8px_24px_rgb(0_0_0/.08)] border border-border text-sm animate-in fade-in zoom-in-95 duration-100",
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
