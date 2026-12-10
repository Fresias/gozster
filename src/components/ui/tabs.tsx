import * as React from "react";
import { ViewTransition } from "react";
import { cn } from "@/lib/utils";
import { cambiarConDireccion, nombreVt, TIPO_SEGMENTADO } from "@/lib/transicion-pestana";

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
  /** GOZS-1376: nombre único del grupo para la tinta o la pastilla que viaja. */
  idVt: string;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

/**
 * Studio v3 (K8): `underline` para secciones (subrayado de tinta) y `segmented`
 * para vistas de un mismo contenido. Sin efecto fuera de `.theme-studio[data-v3]`.
 */
export type TabsListVariant = "underline" | "segmented";

const TabsListContext = React.createContext<TabsListVariant>("underline");

export function Tabs({
  value,
  defaultValue,
  onValueChange,
  className,
  children,
  ...props
}: {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  className?: string;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  const [internalValue, setInternalValue] = React.useState(defaultValue || "");
  const idVt = nombreVt(React.useId());
  const currentValue = value !== undefined ? value : internalValue;
  const handleValueChange = (val: string) => {
    if (value === undefined) setInternalValue(val);
    onValueChange?.(val);
  };

  return (
    <TabsContext.Provider value={{ value: currentValue, onValueChange: handleValueChange, idVt }}>
      <div className={cn("w-full", className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export function TabsList({
  className,
  children,
  variant = "underline",
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { variant?: TabsListVariant }) {
  return (
    <TabsListContext.Provider value={variant}>
      <div
        className={cn(
          "inline-flex h-11 items-center justify-center rounded-xl bg-secondary/60 p-1 text-muted-foreground",
          variant === "segmented" ? "s-seg" : "s-tabs",
          className
        )}
        role="tablist"
        {...props}
      >
        {children}
      </div>
    </TabsListContext.Provider>
  );
}

export function TabsTrigger({
  value,
  className,
  children,
  ...props
}: {
  value: string;
  className?: string;
  children: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = React.useContext(TabsContext);
  const variant = React.useContext(TabsListContext);
  const isSelected = ctx?.value === value;
  const segmentado = variant === "segmented";

  // GOZS-1376 (fila 13): el cambio va en una Transition con su dirección según el orden de las pestañas
  // en la lista (adelante a la derecha, atras a la izquierda).
  const elegir = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!ctx) return;
    // Sin DOM real (dobles de prueba) no hay orden: la dirección cae en `adelante`.
    const lista = e.currentTarget?.closest?.('[role="tablist"]');
    const orden = Array.from(lista?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []).map(
      (tab) => tab.dataset.value ?? "",
    );
    cambiarConDireccion(orden, ctx.value, value, () => ctx.onValueChange(value), segmentado ? TIPO_SEGMENTADO : undefined);
  };

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isSelected}
      data-value={value}
      onClick={elegir}
      className={cn(
        "inline-flex h-full flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1 text-sm font-semibold transition-all focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 touch-manipulation cursor-pointer",
        isSelected
          ? "bg-background text-foreground shadow-sm font-bold"
          : "text-muted-foreground hover:text-foreground",
        variant === "segmented" ? "s-seg__op" : "s-tab",
        className
      )}
      {...props}
    >
      {isSelected && ctx && (
        <ViewTransition name={`vt-pastilla-${ctx.idVt}`} share="s-vt-pastilla" default="none">
          <span className={segmentado ? "s-seg__pastilla" : "s-tab__tinta"} aria-hidden="true" />
        </ViewTransition>
      )}
      {segmentado ? (
        <span
          className="s-seg__etq inline-flex items-center gap-1.5"
          style={{ "--s-vt-etq": `vt-etq-${ctx?.idVt ?? ""}-${nombreVt(value)}` } as React.CSSProperties}
        >
          {children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}

export function TabsContent({
  value,
  className,
  children,
  ...props
}: {
  value: string;
  className?: string;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  const ctx = React.useContext(TabsContext);
  if (ctx?.value !== value) return null;

  // GOZS-1376: el panel que sale y el que entra se mueven por el eje X según la dirección del cambio.
  return (
    <ViewTransition enter="s-vt-pestana" exit="s-vt-pestana" default="none">
      <div
        role="tabpanel"
        className={cn("mt-2 ring-offset-background focus-visible:outline-none", "s-tab-panel", className)}
        {...props}
      >
        {children}
      </div>
    </ViewTransition>
  );
}
