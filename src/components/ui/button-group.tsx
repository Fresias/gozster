import * as React from "react";
import { cn } from "@/lib/utils";

export type ButtonGroupProps = React.HTMLAttributes<HTMLDivElement>;

export type ButtonGroupItemProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

/**
 * K37 · Grupo de botones unido: contorno común en píldora con divisores («‹ Hoy ›»).
 * No hay opción elegida: para elegir entre vistas va `Segmented`.
 */
export const ButtonGroup = React.forwardRef<HTMLDivElement, ButtonGroupProps>(
  ({ className, ...props }, ref) => (
    <div ref={ref} role="group" className={cn("s-grupo-btn", className)} {...props} />
  ),
);

ButtonGroup.displayName = "ButtonGroup";

/** Cada parte es un `<button>` con su nombre accesible: si solo lleva ícono, necesita `aria-label`. */
export const ButtonGroupItem = React.forwardRef<HTMLButtonElement, ButtonGroupItemProps>(
  ({ type = "button", ...props }, ref) => <button ref={ref} type={type} {...props} />,
);

ButtonGroupItem.displayName = "ButtonGroupItem";
