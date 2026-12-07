import * as React from "react";
import { cn } from "@/lib/utils";

export interface ActionBarProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Zona de mensaje, a la izquierda («Cambios sin guardar», o un aviso en línea de lo que falta). */
  message?: React.ReactNode;
  /** Las acciones: secundarias primero y una sola primaria al final. */
  children?: React.ReactNode;
}

/**
 * K48 · Barra de acciones pegada al pie de su contenedor. El mensaje se anuncia al cambiar.
 * Bajo 768 px la primaria ocupa el ancho: el CSS la reconoce por la clase `s-btn--primario`.
 */
export const ActionBar = React.forwardRef<HTMLDivElement, ActionBarProps>(
  ({ message, className, children, ...props }, ref) => (
    <div ref={ref} className={cn("s-acciones", className)} {...props}>
      <span className="s-acciones__msj" role="status" aria-live="polite">
        {message}
      </span>
      {children}
    </div>
  ),
);

ActionBar.displayName = "ActionBar";
