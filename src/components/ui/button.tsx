import * as React from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant =
  | "default"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "elevated"
  | "destructive-soft"
  | "link";

export type ButtonSize = "default" | "sm" | "lg" | "quick" | "touch" | "icon";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Studio v3 (K1, M12): guardando. Marca `aria-busy`, deshabilita y conserva el ancho. */
  loading?: boolean;
  /** Studio v3 (K1, M12): hecho. Marca `data-hecho` para el tilde que confirma. */
  done?: boolean;
  /**
   * Studio v3 (K1): falló. Marca `data-error` y toma el color de error; va siempre con ícono y texto.
   * No deshabilita: un clic reintenta. Mientras `loading` (el reintento en curso) la marca no se pone.
   */
  error?: boolean;
  /** Studio v3 (K1): ocupa el ancho disponible. */
  block?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  default: "bg-primary text-primary-foreground hover:brightness-105 active:scale-[0.98]",
  secondary: "border bg-background text-secondary-foreground hover:bg-secondary/80 active:scale-[0.98]",
  outline: "border bg-background text-foreground hover:bg-muted/60 active:scale-[0.98]",
  ghost: "bg-transparent text-foreground hover:bg-muted/60 active:scale-[0.98]",
  destructive: "bg-destructive text-destructive-foreground hover:brightness-110 active:scale-[0.98]",
  elevated: "border border-border bg-card text-foreground shadow-none hover:bg-muted/60 active:scale-[0.98]",
  "destructive-soft": "bg-danger-soft text-danger-soft-foreground hover:brightness-105 active:scale-[0.98]",
  link: "bg-transparent text-foreground underline underline-offset-4 hover:no-underline",
};

/**
 * Studio v3 (K0 h): el aspecto nuevo entra por clases `s-*`, que solo tienen
 * efecto dentro de `.theme-studio[data-v3]`. Fuera de Studio (athlete, ingreso,
 * página pública) estas clases no hacen nada y mandan las utilidades de arriba.
 */
const v3VariantClasses: Record<ButtonVariant, string> = {
  default: "s-btn--primario",
  secondary: "s-btn--secundario",
  outline: "s-btn--contorno",
  ghost: "s-btn--fantasma",
  destructive: "s-btn--peligro",
  elevated: "s-btn--contorno",
  "destructive-soft": "s-btn--peligro-suave",
  link: "s-btn--enlace",
};

const v3SizeClasses: Record<Exclude<ButtonSize, "icon">, string> = {
  default: "",
  sm: "s-btn--sm",
  lg: "s-btn--lg",
  quick: "s-btn--lg",
  touch: "s-btn--lg",
};

function v3Classes(variant: ButtonVariant, size: ButtonSize, block: boolean): string {
  if (size === "icon") {
    const contorno = variant === "outline" || variant === "secondary" || variant === "elevated";
    return cn("s-icon-btn", contorno && "s-icon-btn--contorno");
  }
  return cn("s-btn", v3VariantClasses[variant], v3SizeClasses[size], block && "s-btn--bloque");
}

const sizeClasses: Record<ButtonSize, string> = {
  default: "h-[var(--button-h)] px-3.5 text-sm",
  sm: "h-[var(--button-h-sm)] px-3 text-xs",
  lg: "h-[var(--button-h-lg)] px-5 text-sm",
  quick: "h-[var(--button-h-quick)] px-3 rounded-xl text-base font-bold",
  touch: "min-h-14 px-6 py-3.5 rounded-xl text-base font-bold tracking-wide",
  icon: "size-[var(--button-h)] p-0",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "default",
      size = "default",
      type = "button",
      loading = false,
      done = false,
      error = false,
      block = false,
      disabled,
      ...props
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        data-hecho={done || undefined}
        data-error={(error && !loading) || undefined}
        className={cn(
          "inline-flex items-center justify-center rounded-lg font-medium transition-all duration-150 select-none touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
          variantClasses[variant],
          sizeClasses[size],
          v3Classes(variant, size, block),
          className,
        )}
        {...props}
      />
    );
  },
);

Button.displayName = "Button";

