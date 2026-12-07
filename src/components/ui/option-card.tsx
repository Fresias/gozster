import * as React from "react";
import { cn } from "@/lib/utils";

export type OptionCardType = "radio" | "checkbox";

export interface OptionCardGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  /** `radio` emite `radiogroup`; `checkbox`, `group`. */
  type?: OptionCardType;
  /** Tope de columnas; el corte real lo decide el ancho del contenedor. */
  columns?: 1 | 2;
}

export interface OptionCardProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "title" | "children"> {
  type?: OptionCardType;
  title: React.ReactNode;
  description?: React.ReactNode;
  /**
   * Contenido propio que se despliega debajo de la tarjeta cuando está elegida.
   * Se muestra con `checked` (uso controlado).
   */
  children?: React.ReactNode;
}

const inputClasses: Record<OptionCardType, string> = {
  radio: "s-radio",
  checkbox: "s-check",
};

/** Grilla de tarjetas de opción (`s-opciones`). Necesita nombre accesible. */
export const OptionCardGroup = React.forwardRef<HTMLDivElement, OptionCardGroupProps>(
  ({ type = "radio", columns = 1, className, ...props }, ref) => (
    <div
      ref={ref}
      role={type === "radio" ? "radiogroup" : "group"}
      className={cn("s-opciones", columns === 2 && "s-opciones--2", className)}
      {...props}
    />
  ),
);

OptionCardGroup.displayName = "OptionCardGroup";

/**
 * K30 · Tarjeta de opción: un `<label>` con un `<input type="radio">` o `checkbox` real adentro.
 * `ref`, `data-testid` y los atributos nativos (`name`, `value`, `checked`, `onChange`…) van al `<input>`.
 */
export const OptionCard = React.forwardRef<HTMLInputElement, OptionCardProps>(
  ({ type = "radio", title, description, className, children, ...props }, ref) => (
    <>
      <label className={cn("s-opcion", className)}>
        <input ref={ref} type={type} className={inputClasses[type]} {...props} />
        <span className="s-opcion__txt">
          <span className="s-opcion__tit">{title}</span>
          {description != null && <span className="s-opcion__det">{description}</span>}
        </span>
      </label>
      {children != null && props.checked === true && <div className="s-opcion__mas">{children}</div>}
    </>
  ),
);

OptionCard.displayName = "OptionCard";
