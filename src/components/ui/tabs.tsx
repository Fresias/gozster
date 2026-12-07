import * as React from "react";
import { cn } from "@/lib/utils";

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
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
  const currentValue = value !== undefined ? value : internalValue;
  const handleValueChange = (val: string) => {
    if (value === undefined) setInternalValue(val);
    onValueChange?.(val);
  };

  return (
    <TabsContext.Provider value={{ value: currentValue, onValueChange: handleValueChange }}>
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

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isSelected}
      onClick={() => ctx?.onValueChange(value)}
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
      {children}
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

  return (
    <div
      role="tabpanel"
      className={cn("mt-2 ring-offset-background focus-visible:outline-none", "s-tab-panel", className)}
      {...props}
    >
      {children}
    </div>
  );
}
