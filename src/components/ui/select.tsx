import * as React from "react";
import { cn } from "@/lib/utils";

export type SelectSize = "sm" | "md" | "lg";

export interface SelectOption {
  value: string;
  label: string | number;
  disabled?: boolean;
  /** Por defecto `<data-testid del select>-<value>`. */
  "data-testid"?: string;
}

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  /** Alto del control: 32, 36 (por defecto) o 40 px. */
  size?: SelectSize;
  /** Marca el error con `aria-invalid="true"`. */
  invalid?: boolean;
  /** Obligatorio todavía sin completar (`data-pendiente`). No es un error. */
  pending?: boolean;
  /** Atributo nativo `size` del `<select>` (filas visibles). */
  htmlSize?: number;
  /** Opciones como datos. También se pueden pasar `<option>` como hijos. */
  options?: ReadonlyArray<SelectOption | string>;
  /** Primera opción con valor vacío. */
  placeholder?: string;
  "data-testid"?: string;
}

const sizeClasses: Record<SelectSize, string | false> = {
  sm: "s-select--sm",
  md: false,
  lg: "s-select--lg",
};

/**
 * K3 · Lista desplegable. Es un `<select>` real: funciona sin JavaScript con `name` y
 * `defaultValue`, y las pruebas pueden usar `selectOption` y buscar `<option value>`.
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      className,
      size = "md",
      invalid,
      pending,
      htmlSize,
      options,
      placeholder,
      children,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    return (
      <select
        ref={ref}
        size={htmlSize}
        aria-invalid={invalid ? true : undefined}
        data-pendiente={pending ? "true" : undefined}
        data-testid={dataTestId}
        className={cn("s-select", sizeClasses[size], className)}
        {...props}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options?.map((item) => {
          const option: SelectOption =
            typeof item === "string" ? { value: item, label: item } : item;
          return (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              data-testid={
                option["data-testid"] ??
                (dataTestId ? `${dataTestId}-${option.value}` : undefined)
              }
            >
              {option.label}
            </option>
          );
        })}
        {children}
      </select>
    );
  },
);

Select.displayName = "Select";
