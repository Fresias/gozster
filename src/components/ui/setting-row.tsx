import * as React from "react";
import { cn } from "@/lib/utils";

export type SettingRowControl = "switch" | "checkbox";

export interface SettingRowProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "title" | "children"> {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Componente de ícono (de `./icons`); se dibuja a 20 px. */
  icon?: React.ComponentType<{ className?: string }>;
  /** Control nativo de la derecha. */
  control?: SettingRowControl;
  /**
   * Reemplaza al control propio por otro (por ejemplo `Switch`). En ese caso `ref` y los atributos
   * nativos no se aplican: van en el control que se pasa.
   */
  children?: React.ReactNode;
}

/**
 * K31 · Fila de ajuste: toda la fila es un `<label>`, con un `<input type="checkbox">` real a la derecha.
 * `ref`, `data-testid` y los atributos nativos (`name`, `checked`, `onChange`…) van al `<input>`.
 */
export const SettingRow = React.forwardRef<HTMLInputElement, SettingRowProps>(
  ({ title, description, icon: Icon, control = "switch", className, children, ...props }, ref) => {
    const uid = React.useId();
    const titleId = `${uid}-titulo`;
    const descriptionId = `${uid}-detalle`;

    return (
      <label className={cn("s-ajuste", className)}>
        {Icon && <Icon className="s-ic s-ic-20" />}
        <span className="s-ajuste__txt">
          <span id={titleId} className="s-ajuste__tit">
            {title}
          </span>
          {description != null && (
            <span id={descriptionId} className="s-ajuste__det">
              {description}
            </span>
          )}
        </span>
        {children ?? (
          <input
            ref={ref}
            type="checkbox"
            role={control === "switch" ? "switch" : undefined}
            className={control === "switch" ? "s-switch" : "s-check"}
            aria-labelledby={titleId}
            aria-describedby={description != null ? descriptionId : undefined}
            {...props}
          />
        )}
      </label>
    );
  },
);

SettingRow.displayName = "SettingRow";
