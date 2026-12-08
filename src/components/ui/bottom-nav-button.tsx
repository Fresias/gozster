import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * K59 · Destino de la barra inferior que abre algo en lugar de navegar («Mensajes», «Más»).
 * Los destinos que navegan son `Link` con la misma clase `s-abajo__item`. El ícono va dentro de
 * `s-abajo__pastilla`, que se llena de tinta con `aria-current="page"` (M7).
 */
export const BottomNavButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, type = "button", ...props }, ref) => (
  <button ref={ref} type={type} className={cn("s-abajo__item", className)} {...props} />
));

BottomNavButton.displayName = "BottomNavButton";
