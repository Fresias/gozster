import * as React from "react";
import { cn } from "@/lib/utils";

export interface SwitchProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "role"> {
  /** Texto de la opción. Con rótulo, el `<input>` queda dentro de un `<label class="s-opcion-linea">`. */
  label?: React.ReactNode;
}

/**
 * K3 · Interruptor. Es un `<input type="checkbox" role="switch">` real: se envía en un
 * formulario como cualquier casilla y `ref` apunta al `<input>`.
 */
export const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, label, ...props }, ref) => {
    const control = (
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        className={cn("s-switch", className)}
        {...props}
      />
    );
    if (label === undefined || label === null) return control;
    return (
      <label className="s-opcion-linea">
        {control}
        {label}
      </label>
    );
  },
);

Switch.displayName = "Switch";
