import * as React from "react";
import { cn } from "@/lib/utils";

export type InputSize = "sm" | "md" | "lg";
export type InputVariant = "default" | "numeric" | "title";

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  /** Alto del control: 32, 36 (por defecto) o 40 px. */
  size?: InputSize;
  /** `numeric`: cifra tabular alineada a la derecha. `title`: título editable (K47). */
  variant?: InputVariant;
  /** Marca el error con `aria-invalid="true"`. */
  invalid?: boolean;
  /** Obligatorio todavía sin completar (`data-pendiente`). No es un error. */
  pending?: boolean;
  /** Atributo nativo `size` del `<input>` (ancho en caracteres). */
  htmlSize?: number;
}

const sizeClasses: Record<InputSize, string | false> = {
  sm: "s-input--sm",
  md: false,
  lg: "s-input--lg",
};

const variantClasses: Record<InputVariant, string | false> = {
  default: false,
  numeric: "s-input--num",
  title: "s-input--titulo",
};

/** K3 · Campo de texto. Es un `<input>` real: `ref` y atributos nativos pasan tal cual. */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    { className, size = "md", variant = "default", invalid, pending, htmlSize, ...props },
    ref,
  ) => {
    return (
      <input
        ref={ref}
        size={htmlSize}
        aria-invalid={invalid ? true : undefined}
        data-pendiente={pending ? "true" : undefined}
        className={cn("s-input", sizeClasses[size], variantClasses[variant], className)}
        {...props}
      />
    );
  },
);

Input.displayName = "Input";
