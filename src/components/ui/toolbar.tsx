import * as React from "react";
import { cn } from "@/lib/utils";
import { ChipButton } from "./chip";
import { IconButton } from "./icon-button";
import { X } from "./icons-iniciales";

export interface ToolbarProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Búsqueda (un `SearchInput`). Ocupa el primer lugar de la barra. */
  search?: React.ReactNode;
  /** Orden y acciones, alineados al final. */
  end?: React.ReactNode;
}

/**
 * K19 · Barra de una lista: búsqueda, fichas de filtro (como hijos, con `FilterBar` o
 * `ToolbarFilters`), orden y acciones. Si no entra, baja de línea.
 */
export const Toolbar = React.forwardRef<HTMLDivElement, ToolbarProps>(
  ({ className, search, end, children, ...props }, ref) => {
    const hasSearch = search !== undefined && search !== null;
    const hasEnd = end !== undefined && end !== null;
    return (
      <div ref={ref} className={cn("s-barra", className)} {...props}>
        {hasSearch ? <div className="s-barra__busqueda">{search}</div> : null}
        {children}
        {hasEnd ? <div className="s-barra__fin">{end}</div> : null}
      </div>
    );
  },
);

Toolbar.displayName = "Toolbar";

export type ToolbarFiltersProps = React.HTMLAttributes<HTMLDivElement>;

/** Grupo de fichas de filtro de la barra. Se desplaza de costado si no entra. */
export const ToolbarFilters = React.forwardRef<HTMLDivElement, ToolbarFiltersProps>(
  ({ className, "aria-label": ariaLabel = "Filtros", ...props }, ref) => {
    return (
      <div
        ref={ref}
        role="group"
        aria-label={ariaLabel}
        className={cn("s-barra__filtros", className)}
        {...props}
      />
    );
  },
);

ToolbarFilters.displayName = "ToolbarFilters";

export interface FilterBarOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  count?: React.ReactNode;
  disabled?: boolean;
  /** Por defecto `<data-testid de la barra>-<value>`. */
  "data-testid"?: string;
}

export interface FilterBarProps<T extends string = string> {
  options: ReadonlyArray<FilterBarOption<T>>;
  /** Filtro elegido, o lista de elegidos si se pueden combinar. */
  value: T | ReadonlyArray<T> | null;
  /** Recibe el valor de la ficha presionada; quien la usa decide si reemplaza o alterna. */
  onChange: (value: T) => void;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

/** K19 · Filtros como datos: una ficha de filtro (K7) por opción, con `aria-pressed`. */
export function FilterBar<T extends string = string>({
  options,
  value,
  onChange,
  className,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: FilterBarProps<T>) {
  const isSelected = (candidate: T) =>
    typeof value === "string" ? value === candidate : (value?.includes(candidate) ?? false);

  return (
    <ToolbarFilters aria-label={ariaLabel} className={className} data-testid={dataTestId}>
      {options.map((option) => (
        <ChipButton
          key={option.value}
          pressed={isSelected(option.value)}
          count={option.count}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
          data-value={option.value}
          data-testid={
            option["data-testid"] ?? (dataTestId ? `${dataTestId}-${option.value}` : undefined)
          }
        >
          {option.label}
        </ChipButton>
      ))}
    </ToolbarFilters>
  );
}

FilterBar.displayName = "FilterBar";

export interface BulkActionsBarProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** Cantidad de filas elegidas. Con 0 la barra no se dibuja. */
  count: number;
  /** Texto del contador. Por defecto «1 seleccionado» / «N seleccionados». */
  label?: React.ReactNode;
  /** Con `onClear` se dibuja el botón para quitar la selección. */
  onClear?: () => void;
  clearLabel?: string;
  /** Las acciones, como `Button` de tamaño `sm`. */
  children?: React.ReactNode;
}

/** K19 · Barra flotante de acciones masivas: entra desde abajo cuando hay selección. */
export const BulkActionsBar = React.forwardRef<HTMLDivElement, BulkActionsBarProps>(
  (
    {
      className,
      count,
      label,
      onClear,
      clearLabel = "Quitar selección",
      "aria-label": ariaLabel = "Acciones sobre la selección",
      children,
      ...props
    },
    ref,
  ) => {
    if (count <= 0) return null;
    return (
      <div
        ref={ref}
        role="group"
        aria-label={ariaLabel}
        className={cn("s-masiva", className)}
        {...props}
      >
        <span className="s-t-strong" aria-live="polite">
          {label ?? (count === 1 ? "1 seleccionado" : `${count} seleccionados`)}
        </span>
        {children}
        {onClear ? (
          <IconButton size="sm" shape="round" aria-label={clearLabel} onClick={onClear}>
            <X className="s-ic s-ic-16" />
          </IconButton>
        ) : null}
      </div>
    );
  },
);

BulkActionsBar.displayName = "BulkActionsBar";
