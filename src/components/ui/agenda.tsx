import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Studio v3 · K52 agenda: piezas interactivas de la grilla y del calendario mensual.
 * El aspecto vive en `10-piezas.css` (`s-agenda__dia`, `s-agenda__hueco`, `s-mes__dia`) y solo
 * tiene efecto dentro de `.theme-studio[data-v3]`. Los estados van por atributo, no por clase:
 * hoy = `aria-current="date"`, seleccionado = `aria-pressed`, feriado = `data-feriado`,
 * fuera del mes = `data-fuera`. Las medidas de la grilla (56 / 72 / 36 px) no se tocan acá.
 */
interface AgendaEstadoDia {
  hoy?: boolean;
  seleccionado?: boolean;
  feriado?: boolean;
}

export type AgendaDiaProps = React.ButtonHTMLAttributes<HTMLButtonElement> & AgendaEstadoDia;

/** Encabezado de un día en la grilla semanal (K52). */
export const AgendaDia = React.forwardRef<HTMLButtonElement, AgendaDiaProps>(
  ({ className, hoy = false, seleccionado, feriado = false, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-current={hoy ? "date" : undefined}
      aria-pressed={seleccionado}
      data-feriado={feriado ? "true" : undefined}
      className={cn("s-agenda__dia", className)}
      {...props}
    />
  ),
);

AgendaDia.displayName = "AgendaDia";

export type AgendaMesDiaProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  AgendaEstadoDia & { fueraDelMes?: boolean };

/** Celda-botón del calendario mensual (K52, `s-mes__dia`). */
export const AgendaMesDia = React.forwardRef<HTMLButtonElement, AgendaMesDiaProps>(
  (
    { className, hoy = false, seleccionado, feriado = false, fueraDelMes = false, type = "button", ...props },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      aria-current={hoy ? "date" : undefined}
      aria-pressed={seleccionado}
      data-feriado={feriado ? "true" : undefined}
      data-fuera={fueraDelMes ? "true" : undefined}
      className={cn("s-mes__dia", className)}
      {...props}
    />
  ),
);

AgendaMesDia.displayName = "AgendaMesDia";

export type AgendaHuecoProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

/** Banda de un tramo sin clases que se expande al pulsarla (K52, `s-agenda__hueco`). */
export const AgendaHueco = React.forwardRef<HTMLButtonElement, AgendaHuecoProps>(
  ({ className, type = "button", ...props }, ref) => (
    <button ref={ref} type={type} className={cn("s-agenda__hueco", className)} {...props} />
  ),
);

AgendaHueco.displayName = "AgendaHueco";
