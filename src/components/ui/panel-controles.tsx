import * as React from "react";
import { IconButton, type IconButtonProps } from "@/components/ui/icon-button";
import { GripVertical, Maximize2, X } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/**
 * K45b · Controles de un panel que el usuario reordena, ensancha y quita (la ficha del alumno en Personalizar).
 *
 * Los tres son botones de ícono (K2) y van dentro del encabezado del panel, en el flujo: 32 px con mouse y 48 px
 * con el dedo sobre la caja del botón (no un `::before` que agranda el área), sin nada que sobresalga y pueda
 * recortarse. El nombre accesible es obligatorio y lo escribe quien los usa, con el nombre del panel.
 */
type ControlPanelProps = Omit<IconButtonProps, "variant" | "size" | "shape" | "children" | "aria-pressed">;

export interface PanelAsaProps extends ControlPanelProps {
  /**
   * El panel está levantado (se lo está por dejar en otro lugar). Sin definir, el asa no es un conmutador:
   * solo se arrastra y recibe las flechas.
   */
  levantado?: boolean;
}

/** Asa: de acá se arrastra el panel, y con el foco acá el teclado lo mueve (lo resuelve `onKeyDown`). */
export const PanelAsa = React.forwardRef<HTMLButtonElement, PanelAsaProps>(
  ({ levantado, className, ...props }, ref) => (
    <IconButton ref={ref} size="sm" aria-pressed={levantado} className={cn("s-isla-asa", className)} {...props}>
      <GripVertical className="s-ic s-ic-20" aria-hidden="true" />
    </IconButton>
  ),
);
PanelAsa.displayName = "PanelAsa";

export interface PanelAnchoProps extends ControlPanelProps {
  /** El panel ocupa todo el ancho (las dos columnas). */
  entero: boolean;
}

/**
 * Ancho del panel: un conmutador entre su columna y todo el ancho. Es un botón, no una esquina que se estira:
 * hay dos anchos, así que un clic, un toque o Enter alcanzan. Donde hay una sola columna se oculta (CSS).
 */
export const PanelAncho = React.forwardRef<HTMLButtonElement, PanelAnchoProps>(
  ({ entero, className, ...props }, ref) => (
    <IconButton ref={ref} size="sm" aria-pressed={entero} className={cn("s-isla-ancho", className)} {...props}>
      <Maximize2 className="s-ic s-ic-16" aria-hidden="true" />
    </IconButton>
  ),
);
PanelAncho.displayName = "PanelAncho";

/** Quitar el panel de la vista. No borra nada: quien lo usa ofrece cómo volver a ponerlo. */
export const PanelQuitar = React.forwardRef<HTMLButtonElement, ControlPanelProps>((props, ref) => (
  <IconButton ref={ref} size="sm" {...props}>
    <X className="s-ic s-ic-16" aria-hidden="true" />
  </IconButton>
));
PanelQuitar.displayName = "PanelQuitar";
