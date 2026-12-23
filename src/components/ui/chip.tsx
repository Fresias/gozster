import * as React from "react";
import { cn } from "@/lib/utils";
import { Plus, X } from "./icons-iniciales";

export type ChipVariant =
  | "neutral"
  | "success"
  | "warning"
  | "error"
  | "ink"
  | "outline"
  | "key";

export interface ChipProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: ChipVariant;
  /** Punto de estado antes del texto. El color nunca va solo: siempre con texto. */
  dot?: boolean;
  /** Ícono antes del texto, con `s-ic`. */
  icon?: React.ReactNode;
}

const variantClasses: Record<ChipVariant, string | false> = {
  neutral: false,
  success: "s-chip--ok",
  warning: "s-chip--aviso",
  error: "s-chip--error",
  ink: "s-chip--tinta",
  outline: "s-chip--contorno",
  key: "s-chip--tecla",
};

/** K7 · Ficha: píldora de 24 px que nombra un estado o un atributo. No es interactiva. */
export const Chip = React.forwardRef<HTMLSpanElement, ChipProps>(
  ({ className, variant = "neutral", dot = false, icon, children, ...props }, ref) => {
    return (
      <span ref={ref} className={cn("s-chip", variantClasses[variant], className)} {...props}>
        {dot ? <i className="s-chip__punto" aria-hidden="true" /> : null}
        {icon}
        {children}
      </span>
    );
  },
);

Chip.displayName = "Chip";

export type ChipButtonVariant = "filter" | "add";
export type ChipButtonTone = "warning" | "error";

export interface ChipButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** `filter`: ficha de filtro o seleccionable. `add`: «Agregar…», con borde punteado y `Plus`. */
  variant?: ChipButtonVariant;
  /** Estado elegido (`aria-pressed`). Sin definir, la ficha es una acción y no un conmutador. */
  pressed?: boolean;
  /** Rol que toma la ficha cuando está elegida (Warmup, Dropset). */
  tone?: ChipButtonTone;
  /** Contador: queda como único `<span>` final (`s-chip__n`); el texto es nodo directo del botón. */
  count?: React.ReactNode;
  /** Ícono antes del texto, con `s-ic`. */
  icon?: React.ReactNode;
  /** Agrega `X` al final: al presionarla, la ficha se quita (lo resuelve `onClick`). */
  removable?: boolean;
}

const toneClasses: Record<ChipButtonTone, string> = {
  warning: "s-chip--aviso",
  error: "s-chip--error",
};

/** K7 · Ficha accionable: filtro con contador, seleccionable con rol, removible o «agregar». */
export const ChipButton = React.forwardRef<HTMLButtonElement, ChipButtonProps>(
  (
    {
      className,
      variant = "filter",
      pressed,
      tone,
      count,
      icon,
      removable = false,
      type = "button",
      children,
      ...props
    },
    ref,
  ) => {
    const hasCount = count !== undefined && count !== null;
    return (
      <button
        ref={ref}
        type={type}
        aria-pressed={pressed}
        className={cn(
          "s-chip s-chip--accion",
          variant === "add" && "s-chip--agregar",
          tone ? toneClasses[tone] : false,
          className,
        )}
        {...props}
      >
        {variant === "add" && !icon ? <Plus className="s-ic s-ic-16" /> : icon}
        {children}
        {removable ? <X className="s-ic s-ic-16" /> : null}
        {hasCount ? (
          <>
            {" "}
            <span className="s-chip__n">{count}</span>
          </>
        ) : null}
      </button>
    );
  },
);

ChipButton.displayName = "ChipButton";
