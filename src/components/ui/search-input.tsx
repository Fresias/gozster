import * as React from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./icon-button";
import { Search, X } from "./icons-iniciales";

export type SearchInputSize = "sm" | "md" | "lg";

export interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  /** Alto del control: 32, 36 (por defecto) o 40 px. */
  size?: SearchInputSize;
  /** Tecla de atajo a la derecha (`s-kbd`). No se muestra mientras está el botón de limpiar. */
  shortcut?: React.ReactNode;
  /** Con `value` controlado y no vacío, muestra el botón de limpiar. */
  onClear?: () => void;
  clearLabel?: string;
  /** Atributo nativo `size` del `<input>` (ancho en caracteres). */
  htmlSize?: number;
  "data-testid"?: string;
}

const sizeClasses: Record<SearchInputSize, string | false> = {
  sm: "s-input--sm",
  md: false,
  lg: "s-input--lg",
};

/**
 * K3 · Búsqueda: `s-input-grupo` con lupa a la izquierda y tecla o botón de limpiar a la derecha.
 * `ref`, `data-testid` y los atributos nativos van al `<input>`; `className` va al grupo,
 * que es quien ocupa el lugar en la barra (por ejemplo `s-barra__busqueda`).
 */
export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      className,
      size = "md",
      shortcut,
      onClear,
      clearLabel = "Limpiar búsqueda",
      htmlSize,
      type = "text",
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const hasValue = typeof props.value === "string" && props.value.length > 0;
    const clearable = Boolean(onClear) && hasValue && !props.disabled && !props.readOnly;

    return (
      <div
        className={cn("s-input-grupo", className)}
        data-limpiable={clearable ? "true" : undefined}
      >
        <Search className="s-ic s-ic-16" />
        <input
          ref={ref}
          type={type}
          role="searchbox"
          enterKeyHint="search"
          size={htmlSize}
          data-testid={dataTestId}
          className={cn("s-input", sizeClasses[size])}
          {...props}
        />
        {clearable ? (
          <IconButton
            size="sm"
            aria-label={clearLabel}
            onClick={onClear}
            data-testid={dataTestId ? `${dataTestId}-limpiar` : undefined}
            className="s-input-grupo__limpiar"
          >
            <X className="s-ic s-ic-16" />
          </IconButton>
        ) : shortcut !== undefined && shortcut !== null ? (
          <span className="s-kbd" aria-hidden="true">
            {shortcut}
          </span>
        ) : null}
      </div>
    );
  },
);

SearchInput.displayName = "SearchInput";
