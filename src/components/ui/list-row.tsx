import * as React from "react";
import { cn } from "@/lib/utils";
import { ChevronRight } from "./icons-iniciales";

export type ListRowSize = "compact" | "default" | "double";

export interface ListRowProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  /**
   * Elemento de la fila. Por defecto sale del uso: `a` con `href`, `button` con `onClick` y `div`
   * cuando solo actúa el botón final. Acepta un componente de enlace (`next/link`).
   */
  as?: React.ElementType;
  href?: string;
  target?: string;
  rel?: string;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  /** Ficha, avatar o cifra del principio. */
  leading?: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  /** Metadato a la derecha (fecha, monto). */
  meta?: React.ReactNode;
  /** Acción final. Solo cuando la fila es un `div`: no va un botón dentro de otro. */
  trailing?: React.ReactNode;
  /** Flecha final, para filas que llevan a otra pantalla. */
  chevron?: boolean;
  /** Altos de 40, 48 y 56 px. */
  size?: ListRowSize;
  selected?: boolean;
}

const sizeClasses: Record<ListRowSize, string> = {
  compact: "s-fila--compacta",
  default: "",
  double: "s-fila--doble",
};

/** K29 · Fila de lista, para listas que no son tablas. Las filas van seguidas: el separador sale entre hermanas. */
export const ListRow = React.forwardRef<HTMLElement, ListRowProps>(
  (
    {
      as,
      leading,
      title,
      detail,
      meta,
      trailing,
      chevron = false,
      size = "default",
      selected = false,
      className,
      type,
      ...props
    },
    ref,
  ) => {
    const Element: React.ElementType =
      as ?? (props.href !== undefined ? "a" : props.onClick ? "button" : "div");

    return (
      <Element
        ref={ref}
        type={Element === "button" ? (type ?? "button") : type}
        className={cn("s-fila", sizeClasses[size], className)}
        aria-current={selected ? "true" : undefined}
        {...props}
      >
        {leading}
        <span className="s-fila__txt">
          <span className="s-fila__tit">{title}</span>
          {detail != null && <span className="s-fila__det">{detail}</span>}
        </span>
        {meta != null && <span className="s-fila__meta">{meta}</span>}
        {trailing}
        {chevron && <ChevronRight className="s-ic s-ic-16" />}
      </Element>
    );
  },
);

ListRow.displayName = "ListRow";
