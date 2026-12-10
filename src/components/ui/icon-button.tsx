import * as React from "react";
import { cn } from "@/lib/utils";

export type IconButtonVariant = "ghost" | "outline";
export type IconButtonSize = "sm" | "md" | "lg";
export type IconButtonShape = "square" | "round";

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** Nombre accesible. Obligatorio: el botón no tiene texto visible (K0 g). */
  "aria-label": string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  shape?: IconButtonShape;
}

const variantClasses: Record<IconButtonVariant, string | false> = {
  ghost: false,
  outline: "s-icon-btn--contorno",
};

const sizeClasses: Record<IconButtonSize, string | false> = {
  sm: "s-icon-btn--sm",
  md: false,
  lg: "s-icon-btn--lg",
};

/**
 * K2 · Botón de solo ícono. El ícono va como hijo con `s-ic s-ic-16` (`s-ic-20` en `lg`).
 * El estado presionado persistente se marca con `aria-pressed`.
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    { className, variant = "ghost", size = "md", shape = "square", type = "button", ...props },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "s-icon-btn",
          variantClasses[variant],
          sizeClasses[size],
          shape === "round" && "s-icon-btn--redondo",
          className,
        )}
        {...props}
      />
    );
  },
);

IconButton.displayName = "IconButton";
