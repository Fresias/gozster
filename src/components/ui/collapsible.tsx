"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { ChevronDown } from "./icons-iniciales";

export interface CollapsibleProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  /** Contenido del disparador. Un texto se dibuja como subtítulo (`s-t-bs`). */
  title: React.ReactNode;
  /** Estado controlado. */
  open?: boolean;
  /** Estado inicial sin controlar. Se respeta al dibujar en servidor. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  /** El disparador y el panel reciben `<data-testid>-disparador` y `<data-testid>-panel`. */
  "data-testid"?: string;
}

/**
 * K25 · Sección que se despliega. El contenido sigue montado al cerrar: queda con `inert`
 * para que no reciba foco, y el alto se anima con la grilla de `s-colapsa__panel`.
 */
export const Collapsible = React.forwardRef<HTMLDivElement, CollapsibleProps>(
  (
    {
      className,
      title,
      open: controlledOpen,
      defaultOpen = false,
      onOpenChange,
      disabled = false,
      children,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
    const isControlled = controlledOpen !== undefined;
    const open = isControlled ? controlledOpen : uncontrolledOpen;

    const baseId = React.useId();
    const triggerId = `${baseId}-disparador`;
    const panelId = `${baseId}-panel`;

    const toggle = () => {
      const next = !open;
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    };

    return (
      <div ref={ref} data-testid={dataTestId} className={cn("s-colapsa", className)} {...props}>
        <button
          type="button"
          id={triggerId}
          className="s-colapsa__btn"
          aria-expanded={open}
          aria-controls={panelId}
          disabled={disabled}
          onClick={toggle}
          data-testid={dataTestId ? `${dataTestId}-disparador` : undefined}
        >
          {typeof title === "string" ? <span className="s-t-bs">{title}</span> : title}
          <ChevronDown className="s-ic s-ic-20" />
        </button>
        <div
          id={panelId}
          role="group"
          aria-labelledby={triggerId}
          className="s-colapsa__panel"
          data-abierto={open ? "true" : "false"}
          inert={!open}
          data-testid={dataTestId ? `${dataTestId}-panel` : undefined}
        >
          <div>{children}</div>
        </div>
      </div>
    );
  },
);

Collapsible.displayName = "Collapsible";
