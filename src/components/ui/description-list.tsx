import * as React from "react";
import { cn } from "@/lib/utils";

export type DescriptionListVariant = "pairs" | "tiles";

export interface DescriptionListProps extends React.HTMLAttributes<HTMLDListElement> {
  /** `pairs`: rótulo y valor en dos columnas (K26). `tiles`: mosaico de celdas hundidas (K33). */
  variant?: DescriptionListVariant;
  /** Tope de columnas del mosaico; el corte real lo decide el ancho del contenedor. */
  columns?: 2 | 3 | 4;
}

export interface DescriptionItemProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  label: React.ReactNode;
  /** El valor: texto, cifra, ficha o botón. */
  children?: React.ReactNode;
  /** Cifra en Geist Mono tabular. */
  numeric?: boolean;
  /** Valor anterior (precio de lista): va tachado delante del valor. */
  previous?: React.ReactNode;
  /** Tacha el valor entero. */
  struck?: boolean;
  /** Texto para el lector de pantalla delante de lo tachado. */
  previousLabel?: string;
}

export interface DescriptionTotalProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  label: React.ReactNode;
  children?: React.ReactNode;
}

const columnClasses: Record<2 | 3 | 4, string> = {
  2: "",
  3: "s-mosaico--3",
  4: "s-mosaico--4",
};

/** K26 · Lista de datos (`<dl>`). Los hijos son `DescriptionItem` y, al final, `DescriptionTotal`. */
export const DescriptionList = React.forwardRef<HTMLDListElement, DescriptionListProps>(
  ({ variant = "pairs", columns = 2, className, ...props }, ref) => (
    <dl
      ref={ref}
      className={cn(
        variant === "tiles" ? "s-mosaico" : "s-datos",
        variant === "tiles" && columnClasses[columns],
        className,
      )}
      {...props}
    />
  ),
);

DescriptionList.displayName = "DescriptionList";

export const DescriptionItem = React.forwardRef<HTMLDivElement, DescriptionItemProps>(
  (
    { label, numeric = false, previous, struck = false, previousLabel = "Antes:", children, ...props },
    ref,
  ) => (
    <div ref={ref} {...props}>
      <dt>{label}</dt>
      <dd className={numeric ? "s-t-num" : undefined}>
        {previous != null && (
          <>
            <span className="s-sr">{previousLabel} </span>
            <s className="s-tachado">{previous}</s>{" "}
          </>
        )}
        {struck ? (
          <>
            <span className="s-sr">{previousLabel} </span>
            <s className="s-tachado">{children}</s>
          </>
        ) : (
          children
        )}
      </dd>
    </div>
  ),
);

DescriptionItem.displayName = "DescriptionItem";

/** Fila de total: ocupa las dos columnas, con rótulo fuerte y cifra `s-t-metric-sm`. */
export const DescriptionTotal = React.forwardRef<HTMLDivElement, DescriptionTotalProps>(
  ({ label, className, children, ...props }, ref) => (
    <div ref={ref} className={cn("s-datos__total", className)} {...props}>
      <dt>
        <span className="s-t-strong">{label}</span>
      </dt>
      <dd>
        <span className="s-t-metric-sm">{children}</span>
      </dd>
    </div>
  ),
);

DescriptionTotal.displayName = "DescriptionTotal";
